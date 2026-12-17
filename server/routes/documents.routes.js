/**
 * Trade Documents Engine Routes
 * Endpoint: /api/documents
 * รองรับการทำงาน QT (ใบเสนอราคา), BN (ใบวางบิล), INV (ใบแจ้งหนี้), RE (ใบเสร็จรับเงิน), CS (ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ), PO (ใบสั่งซื้อ)
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../config/db');
const { getNextDocNumber, peekNextDocNumber } = require('../models/sequences');
const { recordStatusLog, recordSystemAudit } = require('../services/audit.service');
const { assertPeriodOpen } = require('../services/accounting-period.service');
const { scheduleStockBroadcast } = require('../services/stock-broadcaster.service');
const { sendEmailDirect } = require('../services/email-queue.service');
const { escapeHtml } = require('../services/email.service');
const { pushLineMessage, getLineConfig } = require('../services/line.service');
const { getBangkokDateString, getBangkokDateOffset, getBangkokPeriodYm } = require('../utils/datetime');
const { requireRole } = require('../middleware/auth.middleware');
const { parsePagination, sendPaginated } = require('../utils/pagination');
const {
    getType,
    isTaxDocument,
    availableActions,
    publicRegistry
} = require('../document-types');
const {
    round2,
    normalizePaymentChannels,
    postChannelsToBank,
    reverseBankTransaction,
    recalculateDocumentPaymentState,
    getDocumentChain,
    safeJsonParse
} = require('../services/document-payment.service');

// ค้นหาสินค้าในตาราง products จาก product_id, ชื่อสินค้า, รหัส SKU หรือรูปแบบ "[SKU] ชื่อสินค้า" / "ชื่อสินค้า (SKU)"
async function findProductForLineItem(it, companyId = 1) {
    if (!it) return null;
    if (it.product_id) {
        const byId = await db.getAsync("SELECT * FROM products WHERE id = ? AND type = 'PRODUCT'", [it.product_id]);
        if (byId) return byId;
    }

    const explicitCode = String(it.product_code || it.code || '').trim();
    if (explicitCode) {
        const byCode = await db.getAsync(
            "SELECT * FROM products WHERE code = ? AND company_id = ? AND type = 'PRODUCT'",
            [explicitCode, companyId]
        );
        if (byCode) return byCode;
    }

    const rawName = String(it.item_name || it.name || '').trim();
    if (!rawName) return null;

    let product = await db.getAsync(
        "SELECT * FROM products WHERE company_id = ? AND (name = ? OR code = ?) AND type = 'PRODUCT'",
        [companyId, rawName, rawName]
    );
    if (product) return product;

    // รองรับรูปแบบ "[HMP-001] Soft Morning Bag" หรือ "[SNK-001] ชื่อสินค้า"
    const skuMatch = rawName.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (skuMatch) {
        const extractedCode = skuMatch[1].trim();
        const extractedName = skuMatch[2].trim();
        product = await db.getAsync(
            "SELECT * FROM products WHERE company_id = ? AND (code = ? OR name = ?) AND type = 'PRODUCT'",
            [companyId, extractedCode, extractedName]
        );
        if (product) return product;
    }

    // รองรับรูปแบบต่อท้าย "Soft Morning Bag (HMP-001)" หรือ "ชื่อสินค้า (PRD-001)"
    const trailingSkuMatch = rawName.match(/^(.*?)\s*\(([A-Za-z0-9_-]+)\)\s*$/);
    if (trailingSkuMatch) {
        const extractedName = trailingSkuMatch[1].trim();
        const extractedCode = trailingSkuMatch[2].trim();
        product = await db.getAsync(
            "SELECT * FROM products WHERE company_id = ? AND (code = ? OR name = ?) AND type = 'PRODUCT'",
            [companyId, extractedCode, extractedName]
        );
        if (product) return product;
    }

    // ค้นหาจากตาราง gift_sets หากชื่อตรงกับชุดกระเช้า หรือชื่อใน products มีรหัสต่อท้าย
    const giftSet = await db.getAsync("SELECT code FROM gift_sets WHERE name = ?", [rawName]);
    if (giftSet && giftSet.code) {
        product = await db.getAsync(
            "SELECT * FROM products WHERE company_id = ? AND code = ? AND type = 'PRODUCT'",
            [companyId, giftSet.code]
        );
        if (product) return product;
    }

    product = await db.getAsync(
        "SELECT * FROM products WHERE company_id = ? AND name LIKE ? AND type = 'PRODUCT'",
        [companyId, `${rawName} (%`]
    );
    return product || null;
}

function isDepositLineItem(it) {
    if (!it) return false;
    if (it.is_deposit) return true;
    const rawName = String(it.item_name || it.name || '');
    return /\((มัดจำ|แบ่งชำระ)\s*\d+(\.\d+)?%\)/.test(rawName);
}

async function deductStockForItems(items, docNumber, docType = 'TAX_INVOICE', remarks = null, createdBy = 'System', companyId = 1) {
    if (!Array.isArray(items)) return [];
    const affectedProductIds = [];
    for (const it of items) {
        if (isDepositLineItem(it)) continue;
        const rawQty = Number(it.quantity);
        const deductQty = Number.isFinite(rawQty) ? rawQty : 1;
        if (deductQty <= 0) continue;

        const found = await findProductForLineItem(it, companyId);
        if (found) {
            const product = await db.getAsync(`SELECT * FROM products WHERE id = ?${db.lockClause()}`, [found.id]) || found;
            const newQty = (Number(product.quantity_on_hand) || 0) - deductQty;
            await db.runAsync(`UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?`, [newQty, newQty, product.id]);
            await db.runAsync(`
                INSERT INTO stock_movements (
                    product_id, company_id, movement_type, change_qty, balance_after,
                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                ) VALUES (?, ?, 'OUT_SALE', ?, ?, ?, ?, ?, ?, ?)
            `, [
                product.id,
                companyId,
                -deductQty,
                newQty,
                product.cost_price || 0,
                docType,
                docNumber,
                remarks || `ตัดสต็อกสินค้าจากเอกสาร ${docNumber || ''}`,
                createdBy || 'System'
            ]);
            affectedProductIds.push(product.id);
        }
    }
    if (affectedProductIds.length > 0) {
        db.afterCommit(() => scheduleStockBroadcast(affectedProductIds, `doc_deduct:${docNumber || docType}`));
    }
    return affectedProductIds;
}

async function returnStockForItems(items, docNumber, docType = 'TAX_INVOICE', remarks = null, createdBy = 'System', companyId = 1) {
    if (!Array.isArray(items)) return [];
    const affectedProductIds = [];
    for (const it of items) {
        if (isDepositLineItem(it)) continue;
        const rawQty = Number(it.quantity);
        const returnQty = Number.isFinite(rawQty) ? rawQty : 1;
        if (returnQty <= 0) continue;

        const found = await findProductForLineItem(it, companyId);
        if (found) {
            const product = await db.getAsync(`SELECT * FROM products WHERE id = ?${db.lockClause()}`, [found.id]) || found;
            const newQty = (Number(product.quantity_on_hand) || 0) + returnQty;
            await db.runAsync(`UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?`, [newQty, newQty, product.id]);
            await db.runAsync(`
                INSERT INTO stock_movements (
                    product_id, company_id, movement_type, change_qty, balance_after,
                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                ) VALUES (?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?)
            `, [
                product.id,
                companyId,
                returnQty,
                newQty,
                product.cost_price || 0,
                docType,
                docNumber,
                remarks || `คืนสต็อกสินค้าจากเอกสาร ${docNumber || ''}`,
                createdBy || 'System'
            ]);
            affectedProductIds.push(product.id);
        }
    }
    if (affectedProductIds.length > 0) {
        db.afterCommit(() => scheduleStockBroadcast(affectedProductIds, `doc_return:${docNumber || docType}`));
    }
    return affectedProductIds;
}

// ดูเลขที่เอกสารถัดไปล่วงหน้า (Safe Preview - ไม่นับลำดับจริง)
router.get('/next-number/:type', async (req, res) => {
    try {
        const docType = req.params.type.toUpperCase();
        const nextNumber = await peekNextDocNumber(1, docType, req.query.date);
        res.json({ nextNumber });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงจำนวนเอกสารแจ้งเตือน / ค้างดำเนินการ (Pending / Waiting Approval Counts)
router.get('/pending-counts', async (req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT doc_type, status, COUNT(*) as cnt
            FROM documents
            GROUP BY doc_type, status
        `);

        const counts = {
            QUOTATION: 0,
            PURCHASE_ORDER: 0,
            BILLING_NOTE: 0,
            TAX_INVOICE: 0,
            RECEIPT: 0,
            CASH_SALE: 0,
            total_pending: 0
        };

        rows.forEach(r => {
            const dt = r.doc_type;
            const st = r.status;
            const cnt = Number(r.cnt) || 0;

            // 1. ใบเสนอราคา & ใบสั่งซื้อ: นับเฉพาะ "รออนุมัติ"
            if ((dt === 'QUOTATION' || dt === 'PURCHASE_ORDER') && ['WAITING', 'WAITING_APPROVAL'].includes(st)) {
                counts[dt] += cnt;
            }
            // 2. ใบวางบิล & ใบกำกับภาษี: นับเฉพาะ "รอรับเงิน/ค้างชำระ"
            else if ((dt === 'BILLING_NOTE' || dt === 'TAX_INVOICE') && ['ISSUED', 'PARTIAL_PAID'].includes(st)) {
                counts[dt] += cnt;
            }
        });

        counts.total_pending = counts.QUOTATION + counts.PURCHASE_ORDER + counts.BILLING_NOTE + counts.TAX_INVOICE;
        res.json(counts);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// สรุปสถิติ KPI และจำนวนเอกสารแต่ละแท็บสำหรับ Server-Side Pagination
router.get('/stats', async (req, res) => {
    try {
        const { type } = req.query;
        const typeMap = {
            'QT': 'QUOTATION',
            'BN': 'BILLING_NOTE',
            'INV': 'TAX_INVOICE',
            'RE': 'RECEIPT',
            'CS': 'CASH_SALE',
            'PO': 'PURCHASE_ORDER'
        };
        const resolvedType = type ? (typeMap[String(type).toUpperCase()] || String(type).toUpperCase()) : null;
        const today = getBangkokDateString();

        const waitingStatuses = resolvedType === 'QUOTATION' || resolvedType === 'PURCHASE_ORDER'
            ? "('WAITING', 'WAITING_APPROVAL')"
            : (['TAX_INVOICE', 'BILLING_NOTE'].includes(resolvedType)
                ? "('WAITING', 'ISSUED', 'PARTIAL_PAID')"
                : "('WAITING', 'WAITING_APPROVAL', 'ISSUED', 'PARTIAL_PAID')");

        const approvedStatuses = (resolvedType === 'QUOTATION' || resolvedType === 'PURCHASE_ORDER')
            ? "('APPROVED', 'COMPLETED')"
            : "('APPROVED')";

        const params = [today, today];
        let whereSql = 'WHERE 1=1';
        if (resolvedType) {
            whereSql += ' AND doc_type = ?';
            params.push(resolvedType);
        }

        const row = await db.getAsync(`
            SELECT
                COUNT(*) AS all_count,
                COALESCE(SUM(COALESCE(grand_total, 0)), 0) AS all_amount,
                COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS active_amount,
                SUM(CASE WHEN status = 'DRAFT' THEN 1 ELSE 0 END) AS draft_count,
                COALESCE(SUM(CASE WHEN status = 'DRAFT' THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS draft_amount,
                SUM(CASE WHEN status IN ${waitingStatuses} THEN 1 ELSE 0 END) AS waiting_count,
                COALESCE(SUM(CASE WHEN status IN ${waitingStatuses} THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS waiting_amount,
                SUM(CASE WHEN status IN ${approvedStatuses} THEN 1 ELSE 0 END) AS approved_count,
                COALESCE(SUM(CASE WHEN status IN ${approvedStatuses} THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS approved_amount,
                SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) AS approved_only_count,
                SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_count,
                COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') THEN COALESCE(vat_amount, 0) ELSE 0 END), 0) AS vat_total,
                SUM(CASE WHEN status IN ('ISSUED', 'PARTIAL_PAID') THEN 1 ELSE 0 END) AS issued_count,
                COALESCE(SUM(CASE WHEN status IN ('ISSUED', 'PARTIAL_PAID') THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS issued_amount,
                SUM(CASE WHEN status = 'PARTIAL_PAID' THEN 1 ELSE 0 END) AS partial_paid_count,
                SUM(CASE WHEN status IN ('PAID', 'COMPLETED') THEN 1 ELSE 0 END) AS paid_count,
                COALESCE(SUM(CASE WHEN status IN ('PAID', 'COMPLETED') THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS paid_amount,
                SUM(CASE WHEN status = 'OVERDUE' OR (status IN ('ISSUED', 'PARTIAL_PAID', 'WAITING') AND due_date IS NOT NULL AND due_date != '' AND SUBSTR(due_date, 1, 10) < ?) THEN 1 ELSE 0 END) AS overdue_count,
                COALESCE(SUM(CASE WHEN status = 'OVERDUE' OR (status IN ('ISSUED', 'PARTIAL_PAID', 'WAITING') AND due_date IS NOT NULL AND due_date != '' AND SUBSTR(due_date, 1, 10) < ?) THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS overdue_amount,
                SUM(CASE WHEN status IN ('CANCELLED', 'REJECTED') THEN 1 ELSE 0 END) AS cancelled_count,
                COALESCE(SUM(CASE WHEN status IN ('CANCELLED', 'REJECTED') THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS cancelled_amount,
                SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') AND (credit_terms LIKE '%โอน%' OR credit_terms = '' OR credit_terms IS NULL) THEN 1 ELSE 0 END) AS transfer_count,
                COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') AND (credit_terms LIKE '%โอน%' OR credit_terms = '' OR credit_terms IS NULL) THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS transfer_amount,
                SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') AND (credit_terms LIKE '%เงินสด%' OR credit_terms LIKE '%เช็ค%') THEN 1 ELSE 0 END) AS cheque_count,
                COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REJECTED') AND (credit_terms LIKE '%เงินสด%' OR credit_terms LIKE '%เช็ค%') THEN COALESCE(grand_total, 0) ELSE 0 END), 0) AS cheque_amount,
                COALESCE(SUM(CASE WHEN status IN ('ISSUED', 'PARTIAL_PAID', 'WAITING', 'OVERDUE') THEN
                    CASE WHEN (COALESCE(grand_total, 0) - COALESCE(paid_amount, 0)) > 0
                        THEN (COALESCE(grand_total, 0) - COALESCE(paid_amount, 0))
                        ELSE 0 END
                ELSE 0 END), 0) AS outstanding_amount
            FROM documents
            ${whereSql}
        `, params);

        const n = (v) => Number(v) || 0;
        res.json({
            type: resolvedType || 'ALL',
            counts: {
                all: n(row?.all_count),
                draft: n(row?.draft_count),
                waiting: n(row?.waiting_count),
                approved: n(row?.approved_count),
                approved_only: n(row?.approved_only_count),
                completed: n(row?.completed_count),
                issued: n(row?.issued_count),
                partial_paid: n(row?.partial_paid_count),
                paid: n(row?.paid_count),
                overdue: n(row?.overdue_count),
                cancelled: n(row?.cancelled_count),
                transfer: n(row?.transfer_count),
                cheque: n(row?.cheque_count)
            },
            amounts: {
                all: round2(n(row?.all_amount)),
                active: round2(n(row?.active_amount)),
                draft: round2(n(row?.draft_amount)),
                waiting: round2(n(row?.waiting_amount)),
                approved: round2(n(row?.approved_amount)),
                issued: round2(n(row?.issued_amount)),
                paid: round2(n(row?.paid_amount)),
                overdue: round2(n(row?.overdue_amount)),
                cancelled: round2(n(row?.cancelled_amount)),
                transfer: round2(n(row?.transfer_amount)),
                cheque: round2(n(row?.cheque_amount)),
                outstanding: round2(n(row?.outstanding_amount)),
                vat_total: round2(n(row?.vat_total))
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ส่งออกรายการเอกสารเป็น CSV / Excel (UTF-8 BOM)
router.get('/export/csv', async (req, res) => {
    try {
        const { type, status, search } = req.query;
        let query = 'SELECT * FROM documents d WHERE 1=1';
        const params = [];
        let resolvedType = null;

        if (type) {
            const typeMap = {
                'QT': 'QUOTATION',
                'BN': 'BILLING_NOTE',
                'INV': 'TAX_INVOICE',
                'RE': 'RECEIPT',
                'CS': 'CASH_SALE',
                'PO': 'PURCHASE_ORDER'
            };
            resolvedType = typeMap[type.toUpperCase()] || type.toUpperCase();
            query += ' AND d.doc_type = ?';
            params.push(resolvedType);
        }
        if (status && status !== 'ALL') {
            const st = status.toUpperCase();
            if (st === 'WAITING') {
                if (resolvedType === 'QUOTATION') {
                    query += " AND d.status IN ('WAITING', 'WAITING_APPROVAL')";
                } else if (['TAX_INVOICE', 'BILLING_NOTE'].includes(resolvedType)) {
                    query += " AND d.status IN ('WAITING', 'ISSUED', 'PARTIAL_PAID')";
                } else {
                    query += " AND d.status IN ('WAITING', 'WAITING_APPROVAL', 'ISSUED', 'PARTIAL_PAID')";
                }
            } else if (st === 'OVERDUE') {
                query += " AND (d.status = 'OVERDUE' OR (d.status IN ('ISSUED', 'PARTIAL_PAID', 'WAITING') AND d.due_date IS NOT NULL AND d.due_date != '' AND date(d.due_date) < date('now')))";
            } else if (resolvedType === 'RECEIPT' && st === 'TRANSFER') {
                query += " AND (d.credit_terms LIKE '%โอน%' OR d.credit_terms = '' OR d.credit_terms IS NULL)";
            } else if (resolvedType === 'RECEIPT' && st === 'CHEQUE') {
                query += " AND (d.credit_terms LIKE '%เงินสด%' OR d.credit_terms LIKE '%เช็ค%')";
            } else if (st === 'APPROVED') {
                query += " AND d.status IN ('APPROVED')";
            } else if (st === 'PAID') {
                query += " AND d.status IN ('PAID', 'COMPLETED')";
            } else if (st === 'CANCELLED') {
                query += " AND d.status IN ('CANCELLED', 'REJECTED')";
            } else {
                query += ' AND d.status = ?';
                params.push(st);
            }
        }
        if (search) {
            query += ' AND (d.doc_number LIKE ? OR d.customer_name LIKE ? OR d.ref_doc_number LIKE ?)';
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }

        query += ' ORDER BY d.id DESC';
        const docs = await db.allAsync(query, params);

        const statusMap = {
            DRAFT: 'ฉบับร่าง',
            WAITING: 'รออนุมัติ',
            WAITING_APPROVAL: 'รออนุมัติ',
            APPROVED: 'อนุมัติแล้ว',
            ISSUED: 'รอชำระ',
            PARTIAL_PAID: 'ชำระบางส่วน',
            PAID: 'ชำระแล้ว',
            COMPLETED: 'ดำเนินการครบ',
            REJECTED: 'ไม่อนุมัติ',
            CANCELLED: 'ยกเลิก'
        };

        const headers = [
            'ลำดับ',
            'เลขที่เอกสาร',
            'ประเภทเอกสาร',
            'วันที่ออกเอกสาร',
            'ใช้ได้ถึง/กำหนดชำระ',
            'รหัส/ชื่อลูกค้า',
            'เลขประจำตัวผู้เสียภาษี',
            'สาขา',
            'ชื่องาน/โครงการ',
            'พนักงานขาย',
            'ยอดรวมก่อนภาษี',
            'ส่วนลด',
            'ภาษีมูลค่าเพิ่ม',
            'ยอดสุทธิทั้งสิ้น',
            'ยอดชำระแล้ว',
            'ยอดคงค้าง',
            'สถานะ',
            'หมายเหตุ'
        ];

        let totalAmount = 0;
        const csvRows = [headers.map(h => `"${h}"`).join(',')];

        docs.forEach((d, idx) => {
            const grandTotal = d.grand_total || 0;
            totalAmount += grandTotal;
            const row = [
                idx + 1,
                d.doc_number || '(ฉบับร่าง)',
                d.doc_type,
                d.issue_date || '',
                d.valid_until || d.due_date || '',
                d.customer_name || '',
                d.customer_tax_id || '',
                d.customer_branch || 'สำนักงานใหญ่',
                d.project_name || '',
                d.salesperson || '',
                (d.subtotal || 0).toFixed(2),
                (d.discount_amount || 0).toFixed(2),
                (d.vat_amount || 0).toFixed(2),
                grandTotal.toFixed(2),
                (d.paid_amount || 0).toFixed(2),
                (d.balance_due || 0).toFixed(2),
                statusMap[d.status] || d.status,
                (d.remarks || '').replace(/[\r\n]+/g, ' ')
            ];
            csvRows.push(row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(','));
        });

        // แถวสรุปรวมทั้งสิ้น
        csvRows.push('');
        csvRows.push([
            '"รวมทั้งสิ้น"',
            `"${docs.length} รายการ"`,
            '""', '""', '""', '""', '""', '""', '""', '""', '""', '""', '""',
            `"${totalAmount.toFixed(2)}"`,
            '""', '""', '""', '""'
        ].join(','));

        const filename = `${type || 'Documents'}_Report_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.csv`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send('\uFEFF' + csvRows.join('\r\n'));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายการเอกสารทั้งหมด พร้อมตัวกรองประเภท สถานะ และคำค้นหา
router.get('/', async (req, res) => {
    try {
        const { type, status, search, doc_number } = req.query;
        let query = 'SELECT * FROM documents d WHERE 1=1';
        const params = [];
        let resolvedType = null;

        if (type) {
            const typeMap = {
                'QT': 'QUOTATION',
                'BN': 'BILLING_NOTE',
                'INV': 'TAX_INVOICE',
                'RE': 'RECEIPT',
                'CS': 'CASH_SALE',
                'PO': 'PURCHASE_ORDER'
            };
            resolvedType = typeMap[type.toUpperCase()] || type.toUpperCase();
            query += ' AND d.doc_type = ?';
            params.push(resolvedType);
        }

        if (doc_number) {
            query += ' AND d.doc_number = ?';
            params.push(String(doc_number).trim());
        }

        if (status && status !== 'ALL') {
            const st = status.toUpperCase();
            if (st === 'WAITING' || st === 'WAITING_APPROVAL') {
                if (resolvedType === 'QUOTATION' || resolvedType === 'PURCHASE_ORDER') {
                    query += " AND d.status IN ('WAITING', 'WAITING_APPROVAL')";
                } else if (['TAX_INVOICE', 'BILLING_NOTE'].includes(resolvedType)) {
                    query += " AND d.status IN ('WAITING', 'ISSUED', 'PARTIAL_PAID')";
                } else {
                    query += " AND d.status IN ('WAITING', 'WAITING_APPROVAL', 'ISSUED', 'PARTIAL_PAID')";
                }
            } else if (st === 'OVERDUE') {
                const today = getBangkokDateString();
                query += " AND (d.status = 'OVERDUE' OR (d.status IN ('ISSUED', 'PARTIAL_PAID', 'WAITING') AND d.due_date IS NOT NULL AND d.due_date != '' AND SUBSTR(d.due_date, 1, 10) < ?))";
                params.push(today);
            } else if ((resolvedType === 'RECEIPT' || resolvedType === 'CASH_SALE') && st === 'TRANSFER') {
                query += " AND d.status NOT IN ('CANCELLED', 'REJECTED') AND (d.credit_terms LIKE '%โอน%' OR d.credit_terms = '' OR d.credit_terms IS NULL)";
            } else if ((resolvedType === 'RECEIPT' || resolvedType === 'CASH_SALE') && st === 'CHEQUE') {
                query += " AND d.status NOT IN ('CANCELLED', 'REJECTED') AND (d.credit_terms LIKE '%เงินสด%' OR d.credit_terms LIKE '%เช็ค%')";
            } else if (st === 'APPROVED') {
                if (resolvedType === 'QUOTATION') {
                    query += " AND d.status IN ('APPROVED', 'COMPLETED')";
                } else {
                    query += " AND d.status IN ('APPROVED')";
                }
            } else if (st === 'PAID') {
                query += " AND d.status IN ('PAID', 'COMPLETED')";
            } else if (st === 'CANCELLED') {
                query += " AND d.status IN ('CANCELLED', 'REJECTED')";
            } else if (st === 'ISSUED') {
                query += " AND d.status IN ('ISSUED', 'PARTIAL_PAID')";
            } else {
                query += ' AND d.status = ?';
                params.push(st);
            }
        }

        if (search && String(search).trim()) {
            const term = `%${String(search).trim()}%`;
            query += ' AND (d.doc_number LIKE ? OR d.customer_name LIKE ? OR d.ref_doc_number LIKE ? OR d.project_name LIKE ?)';
            params.push(term, term, term, term);
        }

        const pg = parsePagination(req.query);
        const countSql = query.replace(/^SELECT\s+\*\s+FROM/i, 'SELECT COUNT(*) as total FROM');
        const countRow = await db.getAsync(countSql, params);
        const total = Number(countRow?.total) || 0;

        query += ' ORDER BY d.id DESC';
        const queryParams = [...params];
        if (pg.enabled) {
            query += ' LIMIT ? OFFSET ?';
            queryParams.push(pg.limit, pg.offset);
        }
        const docs = await db.allAsync(query, queryParams);

        // ดึงเอกสารที่เชื่อมโยงกัน (เฉพาะที่อ้างอิง doc_number ในหน้านี้หากเปิด pagination)
        const docNumbers = docs.map(d => d.doc_number).filter(Boolean);
        let allRelated = [];
        if (docNumbers.length > 0) {
            const ph = docNumbers.map(() => '?').join(',');
            allRelated = await db.allAsync(`
                SELECT id, doc_type, doc_number, ref_doc_number, grand_total, status
                FROM documents
                WHERE ref_doc_number IN (${ph})
            `, docNumbers);
        }
        const relatedMap = {};
        allRelated.forEach(r => {
            const key = String(r.ref_doc_number).trim();
            if (!relatedMap[key]) relatedMap[key] = [];
            relatedMap[key].push({
                id: r.id,
                doc_type: r.doc_type,
                doc_number: r.doc_number,
                grand_total: r.grand_total,
                status: r.status
            });
        });

        const enriched = docs.map(d => {
            const isTax = isTaxDocument(d);
            const isOverdue = d.due_date && ['ISSUED', 'PARTIAL_PAID', 'WAITING'].includes(d.status) && new Date(d.due_date) < new Date();
            const related = (d.doc_number && relatedMap[d.doc_number]) ? relatedMap[d.doc_number] : [];
            let docStatus = d.status;
            if (d.doc_type === 'QUOTATION' && related.length > 0 && ['APPROVED', 'COMPLETED'].includes(docStatus)) {
                docStatus = 'COMPLETED';
            }
            return {
                ...d,
                status: docStatus,
                is_tax_document: isTax,
                is_overdue: !!isOverdue,
                related_documents: related
            };
        });

        return sendPaginated(res, enriched, total, pg);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายละเอียดเอกสาร 1 ใบ พร้อมรายการสินค้า ลิงก์เชื่อมโยง การชำระเงิน และ Audit Logs
router.get('/:id', async (req, res) => {
    try {
        const idParam = req.params.id;
        const isNumeric = /^\d+$/.test(idParam);
        const doc = isNumeric
            ? await db.getAsync('SELECT * FROM documents WHERE id = ?', [idParam])
            : await db.getAsync('SELECT * FROM documents WHERE doc_number = ?', [idParam]);
        if (!doc) return res.status(404).json({ error: 'Document not found' });

        const items = await db.allAsync('SELECT * FROM document_items WHERE document_id = ? ORDER BY row_order ASC', [doc.id]);
        const links = await db.allAsync(`
            SELECT dl.*, 
                   s.doc_number as source_number, s.doc_type as source_type,
                   t.doc_number as target_number, t.doc_type as target_type
            FROM document_links dl
            LEFT JOIN documents s ON s.id = dl.source_doc_id
            LEFT JOIN documents t ON t.id = dl.target_doc_id
            WHERE dl.source_doc_id = ? OR dl.target_doc_id = ?
        `, [doc.id, doc.id]);

        const payments = await db.allAsync('SELECT * FROM document_payments WHERE document_id = ? ORDER BY paid_date DESC', [doc.id]);
        const statusLogs = await db.allAsync('SELECT * FROM document_status_logs WHERE document_id = ? ORDER BY id ASC', [doc.id]);

        let customerInfo = null;
        if (doc.customer_id) {
            customerInfo = await db.getAsync('SELECT * FROM customers WHERE id = ?', [doc.customer_id]);
        }

        const userRole = req.user?.role || 'SALES';
        const actions = availableActions(doc, { role: userRole });

        res.json({
            ...doc,
            customer_phone: doc.customer_phone || (customerInfo ? (customerInfo.phone || customerInfo.mobile_phone || customerInfo.office_phone) : '') || '',
            customer_contact: doc.customer_contact || (customerInfo ? customerInfo.contact_person : '') || '',
            credit_terms: doc.credit_terms || (customerInfo ? customerInfo.credit_terms : 'เครดิต 30 วัน') || 'เครดิต 30 วัน',
            is_tax_document: isTaxDocument(doc),
            items,
            links,
            payments: payments.map(p => ({ ...p, channels: safeJsonParse(p.channels_json, []), attachments: safeJsonParse(p.attachments_json, []) })),
            status_logs: statusLogs,
            available_actions: actions
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงสายโซ่เอกสารเชื่อมโยงทั้งหมด (Recursive Document Chain + History Timeline สำหรับ FlowAccount History Drawer)
router.get('/:id/chain', async (req, res) => {
    try {
        const idParam = req.params.id;
        const isNumeric = /^\d+$/.test(idParam);
        const doc = isNumeric
            ? await db.getAsync('SELECT id FROM documents WHERE id = ?', [idParam])
            : await db.getAsync('SELECT id FROM documents WHERE doc_number = ?', [idParam]);
        if (!doc) return res.status(404).json({ error: 'Document not found' });

        const chain = await getDocumentChain(doc.id);
        res.json(chain);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// สร้างเอกสารใหม่ พร้อมรายการสินค้าและหักสต็อกอัตโนมัติ (ถ้ากำหนด)
router.post('/', async (req, res) => {
    try {
        const {
            doc_type, doc_number, issue_date, due_date, ref_doc_number,
            customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
            customer_phone, customer_contact,
            salesperson, subtotal, discount_type, discount_value, discount_amount,
            vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
            status, remarks, terms, items, is_tax_invoice, valid_until, credit_days, credit_terms, project_name,
            source_doc_id,
            reason_code, reason_text, original_doc_total, adjustment_type, adjustment_amount,
            currency, warehouse_name, show_signature, per_line_settings_json, attachments_json
        } = req.body;

        if (!doc_type || !customer_name) {
            return res.status(400).json({ error: 'doc_type and customer_name are required' });
        }

        const upperType = doc_type.toUpperCase();
        const typeDef = getType(upperType);
        if (!typeDef) {
            return res.status(400).json({ error: `Invalid doc_type: ${doc_type}` });
        }
        const userRole = String(req.user?.role || 'SALES').toUpperCase();
        if (Array.isArray(typeDef.createRoles) && !typeDef.createRoles.includes(userRole)) {
            return res.status(403).json({
                error: `บทบาท ${userRole} ไม่มีสิทธิ์สร้างเอกสารประเภท ${typeDef.titleTh || upperType}`
            });
        }

        const cleanIssueDate = issue_date || getBangkokDateString();
        await assertPeriodOpen(cleanIssueDate, 'สร้างเอกสาร');
        let targetStatus = (status || 'DRAFT').toUpperCase();
        if (targetStatus === 'WAITING') {
            targetStatus = upperType === 'QUOTATION' ? 'WAITING_APPROVAL' : (['RECEIPT', 'CASH_SALE'].includes(upperType) ? 'PAID' : 'ISSUED');
        }

        // จัดการออกเลขที่เอกสารจริงถ้าไม่ใช่ร่าง
        let finalDocNumber = null;
        if (targetStatus !== 'DRAFT') {
            finalDocNumber = await getNextDocNumber(1, upperType, cleanIssueDate);
        }

        const calculatedBalance = targetStatus === 'PAID' ? 0 : (grand_total || 0);
        const calculatedPaid = targetStatus === 'PAID' ? (grand_total || 0) : 0;

        // บันทึก Header เอกสาร
        const docResult = await db.runAsync(`
            INSERT INTO documents (
                company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                customer_phone, customer_contact,
                salesperson, subtotal, discount_type, discount_value, discount_amount,
                vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
                status, remarks, terms, is_tax_invoice, valid_until, credit_days, credit_terms, project_name,
                paid_amount, balance_due,
                reason_code, reason_text, original_doc_total, adjustment_type, adjustment_amount,
                currency, warehouse_name, show_signature, per_line_settings_json, attachments_json,
                issued_at, approved_at
            ) VALUES (
                1, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?
            )
        `, [
            upperType, finalDocNumber, cleanIssueDate, due_date || null, ref_doc_number || null,
            customer_id || null, customer_name, customer_tax_id || '', customer_branch || '', customer_address || '',
            customer_phone || '', customer_contact || '',
            salesperson || '', subtotal || 0, discount_type || 'fixed', discount_value || 0, discount_amount || 0,
            vat_type || 'exclude', vat_amount || 0, wht_type || '0', wht_rate || 0, wht_amount || 0, grand_total || 0,
            targetStatus, remarks || '', terms || '', is_tax_invoice ? 1 : 0, valid_until || null,
            credit_days !== undefined && credit_days !== null && credit_days !== '' ? Number(credit_days) : 30,
            credit_terms || null, project_name || null,
            calculatedPaid, calculatedBalance,
            reason_code || null, reason_text || null, Number(original_doc_total) || 0,
            adjustment_type || null, Number(adjustment_amount) || 0,
            currency || 'THB', warehouse_name || 'คลังสินค้า',
            show_signature === undefined ? 1 : (show_signature ? 1 : 0),
            typeof per_line_settings_json === 'string' ? per_line_settings_json : (per_line_settings_json ? JSON.stringify(per_line_settings_json) : null),
            typeof attachments_json === 'string' ? attachments_json : (attachments_json ? JSON.stringify(attachments_json) : null),
            ['ISSUED', 'PAID'].includes(targetStatus) ? new Date().toISOString() : null,
            targetStatus === 'APPROVED' ? new Date().toISOString() : null
        ]);

        const documentId = docResult.lastID;

        // บันทึก Line Items
        if (Array.isArray(items) && items.length > 0) {
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const matchedProd = await findProductForLineItem(it, 1);
                const resolvedProdId = it.product_id || (matchedProd ? matchedProd.id : null);
                it.product_id = resolvedProdId;
                await db.runAsync(`
                    INSERT INTO document_items (document_id, row_order, product_id, source_item_id, item_name, description, quantity, unit, unit_price, discount, vat_rate, total_amount)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    documentId, i + 1, resolvedProdId, it.source_item_id || null,
                    it.item_name || 'สินค้า/บริการ', it.description || '',
                    it.quantity !== undefined && it.quantity !== null && it.quantity !== '' ? Number(it.quantity) : 1,
                    it.unit || 'ชิ้น', it.unit_price || 0, it.discount || 0,
                    it.vat_rate !== undefined && it.vat_rate !== null && it.vat_rate !== '' ? Number(it.vat_rate) : 7,
                    it.total_amount || 0
                ]);
            }
        }

        // ตัดสต็อกสินค้าอัตโนมัติเฉพาะประเภท TAX_INVOICE หรือ CASH_SALE
        if (typeDef.deductsStock && ['ISSUED', 'PAID', 'PARTIAL_PAID', 'OVERDUE'].includes(targetStatus) && Array.isArray(items)) {
            await deductStockForItems(
                items,
                finalDocNumber || `DOC-${documentId}`,
                upperType,
                `ตัดสต็อกอัตโนมัติจากการออก ${typeDef.titleTh} ${finalDocNumber ? 'เลขที่ ' + finalDocNumber : ''}`,
                salesperson || 'พนักงานขาย',
                1
            );
        }

        // เชื่อมโยง Link ถ้าแปลงหรืออ้างอิงมาจากเอกสารต้นทาง (Auto-resolve source_doc_id if ref_doc_number is present)
        let resolvedSourceId = source_doc_id ? Number(source_doc_id) : null;
        if (!resolvedSourceId && ref_doc_number) {
            const srcDoc = await db.getAsync('SELECT id, doc_type, status FROM documents WHERE doc_number = ?', [String(ref_doc_number).trim()]);
            if (srcDoc) {
                resolvedSourceId = srcDoc.id;
            }
        }

        if (resolvedSourceId) {
            await db.runAsync(`
                INSERT INTO document_links (source_doc_id, target_doc_id, link_type, amount)
                VALUES (?, ?, 'CONVERT', ?)
                ON CONFLICT(source_doc_id, target_doc_id) DO NOTHING
            `, [resolvedSourceId, documentId, grand_total || 0]);

            // บันทึก Status Log ย้อนกลับไปยังเอกสารต้นทางว่ามีการสร้างเอกสารต่อเนื่อง
            await recordStatusLog(
                resolvedSourceId,
                'LINKED_DOWNSTREAM',
                null,
                null,
                null,
                `สร้างเอกสารต่อเนื่อง: ${typeDef.titleTh} เลขที่ ${finalDocNumber || `(ID ${documentId})`}`
            );
        }

        // ถ้าอ้างอิงใบเสนอราคา ให้ปรับสถานะใบเสนอราคาเป็น COMPLETED อัตโนมัติ
        // และถ้าเป็นการออกใบเสร็จรับเงิน (RECEIPT) ที่อ้างอิง TAX_INVOICE หรือ BILLING_NOTE ให้อัปเดตยอดรับชำระของเอกสารต้นทางด้วย
        if (ref_doc_number) {
            const cleanRef = String(ref_doc_number).trim();
            await db.runAsync(`
                UPDATE documents SET status = 'COMPLETED', updated_at = CURRENT_TIMESTAMP WHERE doc_number = ? AND doc_type = 'QUOTATION'
            `, [cleanRef]);

            if (upperType === 'RECEIPT' && targetStatus !== 'DRAFT') {
                const refDoc = await db.getAsync(
                    'SELECT * FROM documents WHERE doc_number = ?',
                    [cleanRef]
                );
                if (
                    refDoc &&
                    ['TAX_INVOICE', 'BILLING_NOTE'].includes(refDoc.doc_type) &&
                    ['ISSUED', 'WAITING', 'PARTIAL_PAID', 'OVERDUE'].includes(refDoc.status)
                ) {
                    const payAmt = Number(grand_total) || 0;
                    const prevPaid = Number(refDoc.paid_amount) || 0;
                    const newAmountPaid = prevPaid + payAmt;
                    const refGrandTotal = Number(refDoc.grand_total) || 0;
                    const newBalanceDue = Math.max(0, refGrandTotal - newAmountPaid);
                    const newRefStatus = newBalanceDue <= 0.01 ? 'PAID' : 'PARTIAL_PAID';

                    await db.runAsync(`
                        UPDATE documents
                        SET paid_amount = ?, balance_due = ?, status = ?,
                            paid_at = CASE WHEN ? = 'PAID' THEN CURRENT_TIMESTAMP ELSE paid_at END,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `, [newAmountPaid, newBalanceDue, newRefStatus, newRefStatus, refDoc.id]);

                    const rawPayMethod = String(credit_terms || '').includes('เงินสด')
                        ? 'CASH'
                        : (String(credit_terms || '').includes('เช็ค') ? 'CHEQUE' : 'TRANSFER');

                    await db.runAsync(`
                        INSERT INTO document_payments (
                            document_id, paid_date, method, bank_name, ref_no, amount, wht_amount, notes
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    `, [
                        refDoc.id,
                        cleanIssueDate,
                        rawPayMethod,
                        null,
                        finalDocNumber || null,
                        payAmt,
                        Number(wht_amount) || 0,
                        `รับชำระเงินตามใบเสร็จรับเงิน ${finalDocNumber || ''}`
                    ]);

                    await recordStatusLog(
                        refDoc.id,
                        'PAYMENT_RECEIVED',
                        refDoc.status,
                        newRefStatus,
                        null,
                        `รับชำระผ่านใบเสร็จรับเงิน ${finalDocNumber || ''} จำนวน ฿${payAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
                    );
                }
            }
        }

        // บันทึก Status Log
        await recordStatusLog(documentId, 'CREATE', null, targetStatus, null, remarks || 'สร้างเอกสารใหม่');

        const createdDoc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [documentId]);
        const createdItems = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [documentId]);
        res.status(201).json({ ...createdDoc, items: createdItems, is_tax_document: isTaxDocument(createdDoc) });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// แก้ไขข้อมูลเอกสาร (อนุญาตเอกสารที่ไม่ได้อยู่ในสถานะ CANCELLED)
router.put('/:id', async (req, res) => {
    try {
        const doc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [req.params.id]);
        if (!doc) return res.status(404).json({ error: 'Document not found' });

        if (doc.status === 'CANCELLED') {
            return res.status(400).json({ error: `ไม่สามารถแก้ไขเอกสารที่อยู่ในสถานะ "CANCELLED" (ยกเลิก) ได้` });
        }

        await assertPeriodOpen(doc.issue_date, 'แก้ไขเอกสาร');
        if (req.body.issue_date && req.body.issue_date !== doc.issue_date) {
            await assertPeriodOpen(req.body.issue_date, 'ย้ายวันที่เอกสารไปยังงวดที่ปิดแล้ว');
        }

        const {
            status,
            issue_date, due_date, ref_doc_number,
            customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
            customer_phone, customer_contact,
            salesperson, subtotal, discount_type, discount_value, discount_amount,
            vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
            remarks, terms, items, is_tax_invoice, valid_until, credit_days, credit_terms, project_name,
            reason_code, reason_text, original_doc_total, adjustment_type, adjustment_amount,
            currency, warehouse_name, show_signature, per_line_settings_json, attachments_json
        } = req.body;

        let targetStatus = status ? status.toUpperCase() : doc.status;
        if (targetStatus === 'WAITING') {
            const docType = (doc.doc_type || '').toUpperCase();
            if (docType === 'QUOTATION') targetStatus = 'WAITING_APPROVAL';
            else if (['RECEIPT', 'CASH_SALE'].includes(docType)) targetStatus = 'PAID';
            else targetStatus = 'ISSUED';
        }

        let finalDocNumber = doc.doc_number;
        if (!finalDocNumber && targetStatus !== 'DRAFT') {
            finalDocNumber = await getNextDocNumber(1, doc.doc_type, issue_date || doc.issue_date);
        }

        const effGrandTotal = grand_total !== undefined ? parseFloat(grand_total) || 0 : (doc.grand_total || 0);
        let effPaidAmount = doc.paid_amount || 0;
        let effBalanceDue = doc.balance_due || 0;

        if (targetStatus === 'PAID') {
            effPaidAmount = effGrandTotal;
            effBalanceDue = 0;
        } else if (targetStatus === 'DRAFT') {
            effPaidAmount = 0;
            effBalanceDue = effGrandTotal;
        } else if (targetStatus === 'ISSUED') {
            effPaidAmount = parseFloat(doc.paid_amount || 0);
            effBalanceDue = Math.max(0, effGrandTotal - effPaidAmount);
        } else {
            effPaidAmount = parseFloat(doc.paid_amount || 0);
            effBalanceDue = Math.max(0, effGrandTotal - effPaidAmount);
        }

        const nowIso = new Date().toISOString();
        let issuedAt = doc.issued_at;
        let approvedAt = doc.approved_at;

        if (doc.status === 'DRAFT' && ['ISSUED', 'PAID'].includes(targetStatus) && !issuedAt) {
            issuedAt = nowIso;
        }
        if (targetStatus === 'APPROVED' && !approvedAt) {
            approvedAt = nowIso;
        }

        await db.runAsync(`
            UPDATE documents SET
                doc_number = COALESCE(?, doc_number),
                status = COALESCE(?, status),
                issue_date = COALESCE(?, issue_date),
                due_date = ?,
                ref_doc_number = ?,
                customer_id = ?,
                customer_name = COALESCE(?, customer_name),
                customer_tax_id = ?,
                customer_branch = ?,
                customer_address = ?,
                customer_phone = ?,
                customer_contact = ?,
                salesperson = ?,
                subtotal = ?,
                discount_type = ?,
                discount_value = ?,
                discount_amount = ?,
                vat_type = ?,
                vat_amount = ?,
                wht_type = ?,
                wht_rate = ?,
                wht_amount = ?,
                grand_total = ?,
                paid_amount = ?,
                balance_due = ?,
                issued_at = ?,
                approved_at = ?,
                remarks = ?,
                terms = ?,
                is_tax_invoice = ?,
                valid_until = ?,
                credit_days = ?,
                credit_terms = ?,
                project_name = ?,
                reason_code = COALESCE(?, reason_code),
                reason_text = COALESCE(?, reason_text),
                original_doc_total = COALESCE(?, original_doc_total),
                adjustment_type = COALESCE(?, adjustment_type),
                adjustment_amount = COALESCE(?, adjustment_amount),
                currency = COALESCE(?, currency),
                warehouse_name = COALESCE(?, warehouse_name),
                show_signature = COALESCE(?, show_signature),
                per_line_settings_json = COALESCE(?, per_line_settings_json),
                attachments_json = COALESCE(?, attachments_json),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [
            finalDocNumber, targetStatus,
            issue_date, due_date || null, ref_doc_number || null,
            customer_id || null, customer_name, customer_tax_id || '', customer_branch || '', customer_address || '',
            customer_phone !== undefined ? customer_phone : (doc.customer_phone || ''),
            customer_contact !== undefined ? customer_contact : (doc.customer_contact || ''),
            salesperson || '', subtotal || 0, discount_type || 'fixed', discount_value || 0, discount_amount || 0,
            vat_type || 'exclude', vat_amount || 0, wht_type || '0', wht_rate || 0, wht_amount || 0, effGrandTotal,
            effPaidAmount, effBalanceDue,
            issuedAt, approvedAt,
            remarks || '', terms || '', is_tax_invoice ? 1 : 0, valid_until || null,
            credit_days !== undefined && credit_days !== null && credit_days !== '' ? Number(credit_days) : 30,
            credit_terms !== undefined ? credit_terms : doc.credit_terms, project_name || null,
            reason_code !== undefined ? reason_code : null,
            reason_text !== undefined ? reason_text : null,
            original_doc_total !== undefined ? (Number(original_doc_total) || 0) : null,
            adjustment_type !== undefined ? adjustment_type : null,
            adjustment_amount !== undefined ? (Number(adjustment_amount) || 0) : null,
            currency !== undefined ? currency : null,
            warehouse_name !== undefined ? warehouse_name : null,
            show_signature !== undefined ? (show_signature ? 1 : 0) : null,
            per_line_settings_json !== undefined ? (typeof per_line_settings_json === 'string' ? per_line_settings_json : JSON.stringify(per_line_settings_json)) : null,
            attachments_json !== undefined ? (typeof attachments_json === 'string' ? attachments_json : JSON.stringify(attachments_json)) : null,
            doc.id
        ]);

        const typeDef = getType(doc.doc_type);
        const isStockDoc = Boolean((typeDef && typeDef.deductsStock) || ['TAX_INVOICE', 'CASH_SALE'].includes(doc.doc_type));
        const activeStockStatuses = ['ISSUED', 'PAID', 'PARTIAL_PAID', 'OVERDUE'];
        const wasStockDeducted = isStockDoc && activeStockStatuses.includes(doc.status);
        const willStockBeDeducted = isStockDoc && activeStockStatuses.includes(targetStatus);
        const oldItems = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [doc.id]);

        // หากเอกสารเดิมตัดสต็อกไปแล้ว และมีการแก้ไขรายการสินค้า หรือเปลี่ยนกลับเป็น DRAFT/CANCELLED ให้คืนสต็อกเดิมก่อน
        if (wasStockDeducted && (Array.isArray(items) || !willStockBeDeducted)) {
            await returnStockForItems(
                oldItems,
                finalDocNumber || doc.doc_number || `DOC-${doc.id}`,
                doc.doc_type,
                `คืนสต็อกรายการเดิมจากการแก้ไขเอกสาร (${doc.status} -> ${targetStatus})`,
                salesperson || 'System',
                doc.company_id || 1
            );
        }

        // อัปเดตรายการสินค้า
        if (Array.isArray(items)) {
            await db.runAsync('DELETE FROM document_items WHERE document_id = ?', [doc.id]);
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const matchedProd = await findProductForLineItem(it, doc.company_id || 1);
                const resolvedProdId = it.product_id || (matchedProd ? matchedProd.id : null);
                it.product_id = resolvedProdId;
                await db.runAsync(`
                    INSERT INTO document_items (document_id, row_order, product_id, source_item_id, item_name, description, quantity, unit, unit_price, discount, vat_rate, total_amount)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    doc.id, i + 1, resolvedProdId, it.source_item_id || null,
                    it.item_name || 'สินค้า/บริการ', it.description || '',
                    it.quantity !== undefined && it.quantity !== null && it.quantity !== '' ? Number(it.quantity) : 1,
                    it.unit || 'ชิ้น', it.unit_price || 0, it.discount || 0,
                    it.vat_rate !== undefined && it.vat_rate !== null && it.vat_rate !== '' ? Number(it.vat_rate) : 7,
                    it.total_amount || 0
                ]);
            }
        }

        // ตัดสต็อกสินค้าสำหรับรายการใหม่หากสถานะปลายทางต้องตัดสต็อก
        if (willStockBeDeducted && (!wasStockDeducted || Array.isArray(items))) {
            const currentItems = Array.isArray(items) ? items : oldItems;
            await deductStockForItems(
                currentItems,
                finalDocNumber || doc.doc_number || `DOC-${doc.id}`,
                doc.doc_type,
                `ตัดสต็อกจากการบันทึกเอกสาร (${targetStatus})`,
                salesperson || 'System',
                doc.company_id || 1
            );
        }

        await recordStatusLog(doc.id, 'UPDATE', doc.status, targetStatus, null, 'แก้ไขข้อมูลเอกสาร');

        const updated = await db.getAsync('SELECT * FROM documents WHERE id = ?', [doc.id]);
        const updatedItems = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [doc.id]);
        res.json({ ...updated, items: updatedItems });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ดำเนินการตาม Workflow Action (submit, return, approve, reject, issue, cancel, complete — Atomic Transaction + RBAC)
router.post('/:id/actions/:action', async (req, res) => {
    try {
        const actionKey = String(req.params.action || '').toLowerCase();
        const userRole = String(req.user?.role || 'SALES').toUpperCase();
        const actorId = req.user?.id || null;
        const actorName = req.user?.name || req.user?.username || 'System';
        const reason = req.body?.reason ? String(req.body.reason).trim() : null;

        const result = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!doc) {
                const err = new Error('Document not found');
                err.statusCode = 404;
                throw err;
            }

            await assertPeriodOpen(doc.issue_date, `ดำเนินการ (${actionKey}) กับเอกสาร`);

            const typeDef = getType(doc.doc_type);
            if (!typeDef) {
                const err = new Error(`Unknown document type ${doc.doc_type}`);
                err.statusCode = 400;
                throw err;
            }

            const actDef = typeDef.actions?.[actionKey];
            if (!actDef) {
                const err = new Error(`Action "${actionKey}" is not supported for ${doc.doc_type}`);
                err.statusCode = 400;
                throw err;
            }

            if (Array.isArray(actDef.roles) && !actDef.roles.includes(userRole)) {
                const err = new Error(`บทบาท ${userRole} ไม่มีสิทธิ์ดำเนินการ "${actDef.label}" (ต้องการสิทธิ์: ${actDef.roles.join(', ')})`);
                err.statusCode = 403;
                throw err;
            }

            if (!actDef.from.includes(doc.status)) {
                const err = new Error(`ไม่สามารถทำรายการ "${actDef.label}" ได้ เนื่องจากเอกสารอยู่ในสถานะ "${doc.status}" (ต้องอยู่ในสถานะ: ${actDef.from.join(', ')})`);
                err.statusCode = 400;
                throw err;
            }

            if (actDef.requireReason && !reason) {
                const err = new Error(`กรุณาระบุเหตุผลในการทำรายการ "${actDef.label}"`);
                err.statusCode = 400;
                throw err;
            }

            // ป้องกันการยกเลิกเอกสารที่ผูกกับออเดอร์ออนไลน์โดยตรง
            if (actionKey === 'cancel') {
                const linkedChannelOrder = await db.getAsync(
                    'SELECT id, order_number, status FROM channel_orders WHERE linked_document_id = ? LIMIT 1',
                    [doc.id]
                );
                if (linkedChannelOrder && !['CANCELLED', 'EXPIRED'].includes(linkedChannelOrder.status)) {
                    const err = new Error(`เอกสารนี้สร้างจากออเดอร์ออนไลน์ ${linkedChannelOrder.order_number} กรุณายกเลิกจากหน้า "ออเดอร์ออนไลน์" เพื่อให้ระบบคืนสต็อก (สำเร็จรูป/BOM) และกลับยอดบัญชีธนาคารอย่างถูกต้องครบถ้วน`);
                    err.statusCode = 400;
                    throw err;
                }
            }

            // ออกเลขที่เอกสารจริงถ้าออกจาก DRAFT
            let docNumber = doc.doc_number;
            if (actDef.assignNumber && !docNumber) {
                docNumber = await getNextDocNumber(1, doc.doc_type, doc.issue_date);
                await db.runAsync('UPDATE documents SET doc_number = ? WHERE id = ?', [docNumber, doc.id]);
            }

            const nextStatus = actDef.to;
            const items = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [doc.id]);

            // จัดการสต็อกสินค้าตาม Action Rule
            if (actDef.stock === 'OUT' && typeDef.deductsStock && ['DRAFT', 'CANCELLED', 'REJECTED'].includes(doc.status)) {
                await deductStockForItems(
                    items,
                    docNumber,
                    doc.doc_type,
                    `ตัดสต็อกจากการดำเนินการ ${actDef.label}`,
                    actorName,
                    doc.company_id || 1
                );
            } else if (actDef.stock === 'RETURN' && typeDef.deductsStock && ['ISSUED', 'PARTIAL_PAID', 'PAID', 'OVERDUE', 'APPROVED', 'COMPLETED'].includes(doc.status)) {
                const remarkMsg = actionKey === 'reopen'
                    ? `คืนสต็อกจากการนำเอกสารกลับมาแก้ไข (${doc.status} -> ${nextStatus})`
                    : `คืนสต็อกจากการยกเลิกเอกสาร (${reason || 'ไม่ระบุเหตุผล'})`;
                await returnStockForItems(
                    items,
                    docNumber,
                    doc.doc_type,
                    remarkMsg,
                    actorName,
                    doc.company_id || 1
                );
            } else if (actDef.stock === 'IN') {
                // รับสินค้าเข้าสต็อกจากใบสั่งซื้อ (Purchase Order)
                const receivedSkus = [];
                for (const it of items) {
                    const rawQty = Number(it.quantity);
                    const receiveQty = Number.isFinite(rawQty) ? rawQty : 1;
                    if (receiveQty <= 0) continue;

                    const foundProd = await findProductForLineItem(it, doc.company_id || 1);
                    if (foundProd) {
                        const product = await db.getAsync(`SELECT * FROM products WHERE id = ?${db.lockClause()}`, [foundProd.id]);
                        if (!product) continue;
                        const newQty = (Number(product.quantity_on_hand) || 0) + receiveQty;
                        await db.runAsync(`UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?`, [newQty, newQty, product.id]);
                        await db.runAsync(`
                            INSERT INTO stock_movements (
                                product_id, company_id, movement_type, change_qty, balance_after,
                                unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                            ) VALUES (?, 1, 'IN_PURCHASE', ?, ?, ?, ?, ?, ?, ?)
                        `, [
                            product.id, receiveQty, newQty, it.unit_price || product.cost_price || 0,
                            doc.doc_type, docNumber, `รับสินค้าเข้าสต็อกตามใบสั่งซื้อ`, actorName
                        ]);
                        if (product.code) receivedSkus.push(product.code);
                    }
                }
                if (receivedSkus.length > 0) {
                    db.afterCommit(() => scheduleStockBroadcast(receivedSkus, `po_receive:${docNumber}`));
                }

                // สร้างรายการบันทึกค่าใช้จ่ายอัตโนมัติจากใบสั่งซื้อ (ใช้ Bangkok date + document_sequences + balance_due)
                const expExists = await db.getAsync('SELECT id FROM expenses WHERE ref_doc_number = ?', [docNumber]);
                if (!expExists) {
                    const todayBkk = getBangkokDateString();
                    const yearMonth = getBangkokPeriodYm(todayBkk);
                    const prefix = `EXP-${yearMonth}-`;
                    const maxRow = await db.getAsync(
                        `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) as max_num FROM expenses WHERE doc_number LIKE ?`,
                        [prefix.length + 1, `${prefix}%`]
                    );
                    const existingMax = Number(maxRow && maxRow.max_num) || 0;
                    await db.runAsync(`
                        INSERT INTO document_sequences (company_id, doc_type, period, last_no)
                        VALUES (?, 'EXPENSE', ?, ?)
                        ON CONFLICT(company_id, doc_type, period)
                        DO UPDATE SET last_no = MAX(last_no + 1, excluded.last_no), updated_at = CURRENT_TIMESTAMP
                    `, [doc.company_id || 1, yearMonth, existingMax + 1]);
                    const seqRow = await db.getAsync(
                        `SELECT last_no FROM document_sequences WHERE company_id = ? AND doc_type = 'EXPENSE' AND period = ?`,
                        [doc.company_id || 1, yearMonth]
                    );
                    const nextSeq = String(seqRow ? seqRow.last_no : existingMax + 1).padStart(3, '0');
                    const expDocNumber = `${prefix}${nextSeq}`;
                    const expGrand = round2(doc.grand_total || 0);

                    const expRes = await db.runAsync(`
                        INSERT INTO expenses (
                            company_id, doc_number, transaction_date, due_date, ref_doc_number, ref_po_number,
                            vendor_name, vendor_tax_id, vendor_branch, vendor_address, category,
                            payment_status, payment_method, paid_amount, balance_due, subtotal, vat_type, vat_rate, vat_amount,
                            wht_type, wht_rate, wht_amount, net_total, remarks
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ต้นทุนสินค้าและบริการ', 'UNPAID', 'โอนเงิน', 0, ?, ?, ?, 7, ?, ?, ?, ?, ?, ?)
                    `, [
                        doc.company_id || 1, expDocNumber, todayBkk, doc.due_date, docNumber, docNumber,
                        doc.customer_name || 'ผู้จำหน่าย', doc.customer_tax_id, doc.customer_branch, doc.customer_address,
                        expGrand, doc.subtotal || 0, doc.vat_type || 'exclude', doc.vat_amount || 0,
                        doc.wht_type || '0', doc.wht_rate || 0, doc.wht_amount || 0, expGrand,
                        `บันทึกค่าใช้จ่ายจากการตรวจรับของตามใบสั่งซื้อ ${docNumber}`
                    ]);

                    const expId = expRes.lastID;
                    for (let i = 0; i < items.length; i++) {
                        const it = items[i];
                        const desc = it.description ? `${it.item_name || ''} - ${it.description}` : (it.item_name || 'สินค้าตามใบสั่งซื้อ');
                        await db.runAsync(`
                            INSERT INTO expense_items (
                                expense_id, row_order, description, category, amount, vat_rate, wht_rate, total_amount
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        `, [
                            expId, i + 1, desc, 'ต้นทุนสินค้าและบริการ',
                            it.total_amount || ((it.quantity || 1) * (it.unit_price || 0)),
                            it.vat_rate !== undefined ? it.vat_rate : 7,
                            0,
                            it.total_amount || ((it.quantity || 1) * (it.unit_price || 0))
                        ]);
                    }
                }
            } else if (doc.doc_type === 'PURCHASE_ORDER' && actionKey === 'cancel' && ['RECEIVED', 'COMPLETED'].includes(doc.status)) {
                await deductStockForItems(
                    items,
                    docNumber,
                    doc.doc_type,
                    `หักสต็อกคืนจากการยกเลิกใบสั่งซื้อที่ตรวจรับแล้ว (${reason || 'ไม่ระบุเหตุผล'})`,
                    actorName,
                    doc.company_id || 1
                );
            }

            // อัปเดตสถานะและ Timestamp
            let updateSql = 'UPDATE documents SET status = ?, updated_at = CURRENT_TIMESTAMP';
            const updateParams = [nextStatus];

            if (actionKey === 'approve') {
                updateSql += ', approved_at = CURRENT_TIMESTAMP, approved_by = ?';
                updateParams.push(actorId);
            } else if (actionKey === 'issue') {
                updateSql += ', issued_at = CURRENT_TIMESTAMP';
            } else if (actionKey === 'cancel') {
                updateSql += ', cancelled_at = CURRENT_TIMESTAMP, cancel_reason = ?';
                updateParams.push(reason);
            }

            if (nextStatus === 'PAID') {
                updateSql += ', paid_amount = grand_total, balance_due = 0, issued_at = COALESCE(issued_at, CURRENT_TIMESTAMP), paid_at = CURRENT_TIMESTAMP';
            } else if (nextStatus === 'ISSUED' || nextStatus === 'DRAFT') {
                updateSql += ', paid_amount = 0, balance_due = grand_total';
            }

            updateSql += ' WHERE id = ?';
            updateParams.push(doc.id);

            await db.runAsync(updateSql, updateParams);
            await recordStatusLog(doc.id, actionKey.toUpperCase(), doc.status, nextStatus, actorId, reason);

            const updatedDoc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [doc.id]);
            return { doc, actDef, nextStatus, updatedDoc };
        });

        if (actionKey === 'cancel') {
            await recordSystemAudit({
                req,
                action: 'CANCEL',
                entityType: 'DOCUMENT',
                entityId: result.doc.id,
                entityRef: result.doc.doc_number || `DOC-${result.doc.id}`,
                summary: `ยกเลิกเอกสาร ${result.doc.doc_type} (${result.doc.doc_number || result.doc.id})${reason ? ` เหตุผล: ${reason}` : ''}`,
                details: { from_status: result.doc.status, to_status: result.nextStatus, reason }
            });
        }

        res.json({
            message: `ดำเนินการ "${result.actDef.label}" เรียบร้อยแล้ว`,
            document: result.updatedDoc,
            available_actions: availableActions(result.updatedDoc, { role: userRole })
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// บันทึกรับชำระเงิน / คืนเงิน (Atomic Transaction + Row Lock + Bank Sync + Auto Receipt)
router.post('/:id/payments', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const {
            paid_date = getBangkokDateString(),
            wht_rate = 0,
            wht_amount = 0,
            adjustment_type = null,
            adjustment_amount = 0,
            under_over_amount = 0,
            under_over_reason = null,
            slip_url = null,
            attachments = null,
            notes = null,
            auto_create_receipt = false
        } = req.body;

        const norm = normalizePaymentChannels(req.body);
        const payAmount = norm.totalChannelAmount;
        const whtAmt = round2(wht_amount);
        const adjAmt = round2(adjustment_amount);
        if (!(payAmount > 0) && !(whtAmt > 0)) {
            return res.status(400).json({ error: 'กรุณาระบุจำนวนเงินที่ถูกต้อง' });
        }

        const actorId = req.user?.id || req.body.user_id || null;
        const actorName = req.user?.name || req.user?.username || 'Admin';

        await assertPeriodOpen(paid_date, 'บันทึกรับชำระเงิน');

        const result = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!doc) {
                const err = new Error('ไม่พบเอกสาร');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(doc.issue_date, 'บันทึกรับชำระเงินของเอกสาร');
            if (doc.status === 'CANCELLED') {
                const err = new Error(`ไม่สามารถบันทึกรับชำระสำหรับเอกสารสถานะ ${doc.status} ได้`);
                err.statusCode = 400;
                throw err;
            }

            let docNumber = doc.doc_number;
            if (!docNumber) {
                docNumber = await getNextDocNumber(1, doc.doc_type, doc.issue_date || paid_date);
                await db.runAsync('UPDATE documents SET doc_number = ?, issued_at = COALESCE(issued_at, CURRENT_TIMESTAMP) WHERE id = ?', [docNumber, doc.id]);
            }

            const direction = doc.doc_type === 'CREDIT_NOTE' ? 'EXPENSE' : 'INCOME';
            const txIds = await postChannelsToBank({
                channels: norm.channels,
                date: paid_date,
                direction,
                refDocType: doc.doc_type,
                refDocId: doc.id,
                refNumber: docNumber,
                partyName: doc.customer_name,
                description: direction === 'EXPENSE' ? `คืนเงินใบลดหนี้ ${docNumber}` : `รับชำระเอกสาร ${docNumber}`,
                slipUrl: slip_url || (Array.isArray(attachments) && attachments[0] ? (attachments[0].url || attachments[0]) : ''),
                createdBy: actorName
            });

            const attachmentsJson = attachments
                ? (typeof attachments === 'string' ? attachments : JSON.stringify(attachments))
                : null;

            const payRes = await db.runAsync(`
                INSERT INTO document_payments (
                    document_id, paid_date, method, bank_account_id, bank_tx_id, bank_name, ref_no,
                    amount, fee_amount, wht_rate, wht_amount,
                    adjustment_type, adjustment_amount, under_over_amount, under_over_reason,
                    channels_json, slip_url, attachments_json, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                doc.id, paid_date, norm.primaryMethod, norm.primaryAccountId, txIds[0] || null,
                norm.primaryBankName || null, norm.primaryRefNo || null,
                payAmount, norm.totalFee, round2(wht_rate), whtAmt,
                adjustment_type || null, adjAmt, round2(under_over_amount), under_over_reason || null,
                JSON.stringify(norm.channels), slip_url || null, attachmentsJson, notes || null
            ]);

            const updatedDoc = await recalculateDocumentPaymentState(doc.id);

            await recordStatusLog(
                doc.id,
                direction === 'EXPENSE' ? 'REFUND_RECORDED' : 'PAYMENT_RECEIVED',
                doc.status,
                updatedDoc.status,
                actorId,
                `${direction === 'EXPENSE' ? 'บันทึกคืนเงิน' : 'บันทึกรับชำระ'} ฿${payAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} (${norm.displayLabel})${whtAmt > 0 ? ` · หัก ณ ที่จ่าย ฿${whtAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}` : ''} (คงค้าง ฿${Number(updatedDoc.balance_due || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })})`
            );

            let createdReceipt = null;
            if (auto_create_receipt && ['TAX_INVOICE', 'BILLING_NOTE', 'DEBIT_NOTE'].includes(doc.doc_type)) {
                const reNumber = await getNextDocNumber(1, 'RECEIPT', paid_date);
                const grandTotal = round2(doc.grand_total || 0);
                const settledThisTime = round2(payAmount + whtAmt);
                const ratio = grandTotal > 0 ? Math.min(1, settledThisTime / grandTotal) : 1;
                const reVatType = doc.vat_type || 'exclude';
                const reVatAmount = round2((parseFloat(doc.vat_amount) || 0) * ratio);
                const reSubtotal = reVatType === 'exclude' ? round2(settledThisTime - reVatAmount) : settledThisTime;

                const reRes = await db.runAsync(`
                    INSERT INTO documents (
                        company_id, doc_type, doc_number, issue_date, ref_doc_number,
                        customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                        customer_phone, customer_contact,
                        salesperson, subtotal, discount_amount, vat_type, vat_amount,
                        wht_type, wht_rate, wht_amount, grand_total, paid_amount, balance_due,
                        status, credit_terms, remarks, is_tax_invoice, issued_at, paid_at
                    ) VALUES (?, 'RECEIPT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PAID', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `, [
                    doc.company_id || 1, reNumber, paid_date, docNumber,
                    doc.customer_id, doc.customer_name, doc.customer_tax_id, doc.customer_branch, doc.customer_address,
                    doc.customer_phone || '', doc.customer_contact || '',
                    doc.salesperson, reSubtotal, 0, reVatType, reVatAmount,
                    whtAmt > 0 ? String(wht_rate || 3) : (doc.wht_type || '0'),
                    whtAmt > 0 ? round2(wht_rate) : (doc.wht_rate || 0),
                    whtAmt, settledThisTime, settledThisTime,
                    norm.displayLabel,
                    `ออกใบเสร็จรับเงินจากการชำระเอกสาร ${docNumber}`,
                    doc.doc_type === 'BILLING_NOTE' ? 1 : 0
                ]);

                const newReceiptId = reRes.lastID;
                await db.runAsync(`
                    INSERT INTO document_items (
                        document_id, row_order, item_name, description, quantity, unit, unit_price, total_amount
                    ) VALUES (?, 1, ?, ?, 1, 'งวด', ?, ?)
                `, [newReceiptId, `รับชำระตามเอกสาร ${docNumber}`, `ช่องทาง: ${norm.displayLabel}${norm.primaryRefNo ? ` (อ้างอิง: ${norm.primaryRefNo})` : ''}`, reSubtotal, reSubtotal]);

                await db.runAsync(`
                    INSERT INTO document_links (source_doc_id, target_doc_id, link_type, amount)
                    VALUES (?, ?, 'PAYMENT', ?)
                    ON CONFLICT(source_doc_id, target_doc_id) DO NOTHING
                `, [doc.id, newReceiptId, settledThisTime]);

                await recordStatusLog(newReceiptId, 'CREATED_FROM_PAYMENT', null, 'PAID', actorId, `สร้างใบเสร็จอัตโนมัติจากการรับชำระ ${docNumber}`);
                createdReceipt = await db.getAsync('SELECT * FROM documents WHERE id = ?', [newReceiptId]);
            }

            return { direction, payment_id: payRes.lastID, bank_tx_ids: txIds, document: updatedDoc, receipt: createdReceipt };
        });

        res.status(201).json({
            message: `${result.direction === 'EXPENSE' ? 'บันทึกคืนเงิน' : 'บันทึกรับชำระเงิน'}จำนวน ฿${payAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} เรียบร้อย`,
            payment_id: result.payment_id,
            bank_tx_ids: result.bank_tx_ids,
            document: result.document,
            receipt: result.receipt
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ลบรายการรับชำระเงิน (Atomic Transaction — คืนยอดบัญชีธนาคารและปรับสถานะเอกสารกลับอัตโนมัติ)
router.delete('/:id/payments/:paymentId', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const actorId = req.user?.id || null;
        const updatedDoc = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT id, doc_number, issue_date FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            const payment = await db.getAsync(
                `SELECT * FROM document_payments WHERE id = ? AND document_id = ?${db.lockClause()}`,
                [req.params.paymentId, req.params.id]
            );
            if (!payment) {
                const err = new Error('ไม่พบรายการรับชำระเงินนี้');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(payment.paid_date, 'ลบรายการรับชำระเงิน');
            if (doc) await assertPeriodOpen(doc.issue_date, 'ลบรายการรับชำระเงินของเอกสาร');

            const channels = safeJsonParse(payment.channels_json, []);
            const reversedIds = new Set();
            for (const ch of channels) {
                if (ch && ch.bank_tx_id && !reversedIds.has(ch.bank_tx_id)) {
                    await reverseBankTransaction(ch.bank_tx_id);
                    reversedIds.add(ch.bank_tx_id);
                }
            }
            if (payment.bank_tx_id && !reversedIds.has(payment.bank_tx_id)) {
                await reverseBankTransaction(payment.bank_tx_id);
            }

            await db.runAsync('DELETE FROM document_payments WHERE id = ?', [payment.id]);
            const nextDoc = await recalculateDocumentPaymentState(req.params.id);
            await recordStatusLog(req.params.id, 'PAYMENT_DELETED', null, nextDoc?.status, actorId, `ลบรายการรับชำระ #${payment.id} (฿${Number(payment.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })})`);
            await recordSystemAudit({
                req,
                action: 'PAYMENT_DELETED',
                entityType: 'DOCUMENT',
                entityId: req.params.id,
                entityRef: nextDoc?.doc_number || `DOC-${req.params.id}`,
                summary: `ลบรายการรับชำระ #${payment.id} ยอด ฿${Number(payment.amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}`,
                details: { payment_id: payment.id, amount: payment.amount }
            });
            return nextDoc;
        });

        res.json({ message: 'ลบรายการรับชำระเงินและปรับยอดคงค้างเรียบร้อยแล้ว', document: updatedDoc });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// รวมเอกสารหลายใบเป็น ใบวางบิลรวม (Combined Billing Note) หรือ ใบเสร็จรับเงินรวม (Combined Receipt)
router.post('/combine', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const {
            target_type = 'BILLING_NOTE', // 'BILLING_NOTE' | 'RECEIPT'
            source_ids = [],
            issue_date = getBangkokDateString(),
            due_date = null,
            remarks = '',
            record_payment = false,
            payment = null
        } = req.body;

        const upperTarget = String(target_type).toUpperCase();
        if (!['BILLING_NOTE', 'RECEIPT'].includes(upperTarget)) {
            return res.status(400).json({ error: 'target_type ต้องเป็น BILLING_NOTE หรือ RECEIPT เท่านั้น' });
        }
        if (!Array.isArray(source_ids) || source_ids.length === 0) {
            return res.status(400).json({ error: 'กรุณาเลือกเอกสารอย่างน้อย 1 รายการ' });
        }

        await assertPeriodOpen(issue_date, `สร้าง${upperTarget === 'BILLING_NOTE' ? 'ใบวางบิลรวม' : 'ใบเสร็จรับเงินรวม'}`);
        if (upperTarget === 'RECEIPT' && record_payment && payment?.paid_date) {
            await assertPeriodOpen(payment.paid_date, 'รับชำระใบเสร็จรับเงินรวม');
        }

        const actorId = req.user?.id || null;
        const actorName = req.user?.name || req.user?.username || 'Admin';

        const result = await db.withTransaction(async () => {
            const placeholders = source_ids.map(() => '?').join(',');
            const sourceDocs = await db.allAsync(`SELECT * FROM documents WHERE id IN (${placeholders}) ORDER BY issue_date ASC, id ASC${db.lockClause()}`, source_ids);
            if (sourceDocs.length === 0) {
                const err = new Error('ไม่พบเอกสารต้นทางที่เลือก');
                err.statusCode = 404;
                throw err;
            }
            const invalidDoc = sourceDocs.find(d => ['PAID', 'CANCELLED', 'DRAFT', 'REJECTED'].includes(String(d.status || '').toUpperCase()));
            if (invalidDoc) {
                const err = new Error(`เอกสาร ${invalidDoc.doc_number || ('#' + invalidDoc.id)} อยู่ในสถานะ ${invalidDoc.status} ไม่สามารถนำมารวมเอกสารซ้ำได้`);
                err.statusCode = 400;
                throw err;
            }

            const first = sourceDocs[0];
            const totalSubtotal = round2(sourceDocs.reduce((s, d) => s + (Number(d.subtotal) || 0), 0));
            const totalDiscount = round2(sourceDocs.reduce((s, d) => s + (Number(d.discount_amount) || 0), 0));
            const totalVat = round2(sourceDocs.reduce((s, d) => s + (Number(d.vat_amount) || 0), 0));
            const totalWht = round2(sourceDocs.reduce((s, d) => s + (Number(d.wht_amount) || 0), 0));
            const totalGrand = round2(sourceDocs.reduce((s, d) => {
                const bal = Number(d.balance_due);
                return s + (bal > 0 ? bal : Number(d.grand_total) || 0);
            }, 0));

            const docNumber = await getNextDocNumber(1, upperTarget, issue_date);
            const effDue = due_date || getBangkokDateOffset(Number(first.credit_days) || 30, new Date(`${issue_date}T00:00:00+07:00`));

            const initStatus = upperTarget === 'RECEIPT' && record_payment ? 'PAID' : 'ISSUED';
            const refSummary = sourceDocs.map(d => d.doc_number).filter(Boolean).join(', ');
            const defaultRemarks = upperTarget === 'BILLING_NOTE'
                ? `ใบวางบิลรวมจากเอกสาร: ${refSummary}`
                : `ใบเสร็จรับเงินรวมจากเอกสาร: ${refSummary}`;

            const ins = await db.runAsync(`
                INSERT INTO documents (
                    company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                    customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                    customer_phone, customer_contact, salesperson,
                    subtotal, discount_type, discount_value, discount_amount,
                    vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
                    status, remarks, credit_days, credit_terms, project_name,
                    paid_amount, balance_due, issued_at, paid_at
                ) VALUES (
                    1, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, ?,
                    ?, 'fixed', ?, ?,
                    ?, ?, '0', 0, ?, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, CURRENT_TIMESTAMP, ?
                )
            `, [
                upperTarget, docNumber, issue_date, effDue, refSummary,
                first.customer_id, first.customer_name, first.customer_tax_id || '', first.customer_branch || '', first.customer_address || '',
                first.customer_phone || '', first.customer_contact || '', first.salesperson || '',
                totalSubtotal, totalDiscount, totalDiscount,
                first.vat_type || 'exclude', totalVat, totalWht, totalGrand,
                initStatus, remarks || defaultRemarks, Number(first.credit_days) || 30, first.credit_terms || 'เครดิต 30 วัน', first.project_name || null,
                initStatus === 'PAID' ? totalGrand : 0, initStatus === 'PAID' ? 0 : totalGrand,
                initStatus === 'PAID' ? new Date().toISOString() : null
            ]);

            const newDocId = ins.lastID;
            for (let i = 0; i < sourceDocs.length; i++) {
                const sd = sourceDocs[i];
                const amt = (Number(sd.balance_due) > 0) ? round2(sd.balance_due) : round2(sd.grand_total);
                await db.runAsync(`
                    INSERT INTO document_items (document_id, row_order, item_name, description, quantity, unit, unit_price, total_amount)
                    VALUES (?, ?, ?, ?, 1, 'ฉบับ', ?, ?)
                `, [
                    newDocId, i + 1,
                    `เอกสารเลขที่ ${sd.doc_number || ('#' + sd.id)}`,
                    `วันที่ ${sd.issue_date || '-'}${sd.due_date ? ` · ครบกำหนด ${sd.due_date}` : ''}${sd.project_name ? ` · ${sd.project_name}` : ''}`,
                    amt, amt
                ]);

                await db.runAsync(`
                    INSERT INTO document_links (source_doc_id, target_doc_id, link_type, amount)
                    VALUES (?, ?, 'GROUP', ?)
                    ON CONFLICT(source_doc_id, target_doc_id) DO NOTHING
                `, [sd.id, newDocId, amt]);

                await recordStatusLog(sd.id, upperTarget === 'BILLING_NOTE' ? 'GROUPED_TO_BN' : 'GROUPED_TO_RE', sd.status, sd.status, actorId, `รวมเข้าเอกสาร ${docNumber}`);

                if (upperTarget === 'RECEIPT' && record_payment) {
                    await db.runAsync(`
                        UPDATE documents SET status = 'PAID', paid_amount = grand_total, balance_due = 0, paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `, [sd.id]);
                }
            }

            if (upperTarget === 'RECEIPT' && record_payment && payment) {
                const norm = normalizePaymentChannels({ ...payment, amount: payment.amount || totalGrand });
                const txIds = await postChannelsToBank({
                    channels: norm.channels,
                    date: payment.paid_date || issue_date,
                    direction: 'INCOME',
                    refDocType: 'RECEIPT',
                    refDocId: newDocId,
                    refNumber: docNumber,
                    partyName: first.customer_name,
                    description: `รับชำระใบเสร็จรวม ${docNumber} (${refSummary})`,
                    slipUrl: payment.slip_url || '',
                    createdBy: actorName
                });
                await db.runAsync(`
                    INSERT INTO document_payments (
                        document_id, paid_date, method, bank_account_id, bank_tx_id, bank_name, ref_no,
                        amount, fee_amount, wht_rate, wht_amount, channels_json, slip_url, notes
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    newDocId, payment.paid_date || issue_date, norm.primaryMethod, norm.primaryAccountId, txIds[0] || null,
                    norm.primaryBankName || null, norm.primaryRefNo || null, norm.totalChannelAmount, norm.totalFee,
                    round2(payment.wht_rate || 0), round2(payment.wht_amount || 0), JSON.stringify(norm.channels),
                    payment.slip_url || null, payment.notes || null
                ]);
            }

            await recordStatusLog(newDocId, 'COMBINE_CREATED', null, initStatus, actorId, `สร้าง${upperTarget === 'BILLING_NOTE' ? 'ใบวางบิลรวม' : 'ใบเสร็จรับเงินรวม'}จาก ${sourceDocs.length} เอกสาร (${refSummary})`);
            const created = await db.getAsync('SELECT * FROM documents WHERE id = ?', [newDocId]);
            return { docNumber, created };
        });

        res.status(201).json({
            message: `สร้าง${upperTarget === 'BILLING_NOTE' ? 'ใบวางบิลรวม' : 'ใบเสร็จรับเงินรวม'} ${result.docNumber} สำเร็จ`,
            document: result.created
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// รีเซ็ตสถานะเอกสารแบบ FlowAccount (Atomic Transaction + Bank Reversal + Stock Sync + Period Lock)
router.post('/:id/reset', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const actorId = req.user?.id || null;
        const actorName = req.user?.name || req.user?.username || 'Admin';

        const updated = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!doc) {
                const err = new Error('ไม่พบเอกสาร');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(doc.issue_date, 'รีเซ็ตสถานะเอกสาร');

            const targetStatus = doc.doc_type === 'QUOTATION' ? 'WAITING_APPROVAL' : 'ISSUED';

            // กลับยอดธนาคารและลบรายการรับชำระเดิมทั้งหมดเมื่อรีเซ็ตกลับเป็น ISSUED
            if (targetStatus === 'ISSUED') {
                const existingPays = await db.allAsync('SELECT * FROM document_payments WHERE document_id = ?', [doc.id]);
                const reversedIds = new Set();
                for (const p of existingPays) {
                    await assertPeriodOpen(p.paid_date, 'รีเซ็ตสถานะเอกสาร');
                    const channels = safeJsonParse(p.channels_json, []);
                    for (const ch of channels) {
                        if (ch && ch.bank_tx_id && !reversedIds.has(ch.bank_tx_id)) {
                            await reverseBankTransaction(ch.bank_tx_id);
                            reversedIds.add(ch.bank_tx_id);
                        }
                    }
                    if (p.bank_tx_id && !reversedIds.has(p.bank_tx_id)) {
                        await reverseBankTransaction(p.bank_tx_id);
                        reversedIds.add(p.bank_tx_id);
                    }
                }
                if (existingPays.length > 0) {
                    await db.runAsync('DELETE FROM document_payments WHERE document_id = ?', [doc.id]);
                }

                // หากเอกสารตัดสต็อกเคยถูกยกเลิกแล้วรีเซ็ตกลับมาเป็น ISSUED ต้องตัดสต็อกใหม่
                const typeDef = getType(doc.doc_type);
                if (typeDef && typeDef.deductsStock && ['DRAFT', 'CANCELLED', 'REJECTED'].includes(doc.status)) {
                    const items = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [doc.id]);
                    await deductStockForItems(
                        items,
                        doc.doc_number || `DOC-${doc.id}`,
                        doc.doc_type,
                        `ตัดสต็อกจากการรีเซ็ตเอกสารกลับเป็น ${targetStatus}`,
                        actorName,
                        doc.company_id || 1
                    );
                }
            }

            await db.runAsync(`
                UPDATE documents
                SET status = ?, paid_amount = CASE WHEN ? = 'ISSUED' THEN 0 ELSE paid_amount END,
                    balance_due = CASE WHEN ? = 'ISSUED' THEN grand_total ELSE balance_due END,
                    paid_at = NULL, cancelled_at = NULL, cancel_reason = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [targetStatus, targetStatus, targetStatus, doc.id]);

            await recordStatusLog(doc.id, 'RESET', doc.status, targetStatus, actorId, req.body?.reason || 'รีเซ็ตสถานะเอกสาร');
            return db.getAsync('SELECT * FROM documents WHERE id = ?', [doc.id]);
        });

        res.json({ message: `รีเซ็ตเอกสาร ${updated.doc_number || ''} เรียบร้อยแล้ว`, document: updated });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// แปลงเอกสาร (เช่น QT -> BN, QT -> INV, INV -> BN, INV/BN -> RE)
router.post('/convert', async (req, res) => {
    try {
        const { source_id, target_type } = req.body;
        if (!source_id || !target_type) {
            return res.status(400).json({ error: 'source_id and target_type are required' });
        }

        const source = await db.getAsync('SELECT * FROM documents WHERE id = ?', [source_id]);
        if (!source) return res.status(404).json({ error: 'Source document not found' });

        const targetTypeDef = getType(target_type);
        if (!targetTypeDef) return res.status(400).json({ error: `Invalid target document type: ${target_type}` });

        const userRole = String(req.user?.role || 'SALES').toUpperCase();
        if (Array.isArray(targetTypeDef.createRoles) && !targetTypeDef.createRoles.includes(userRole)) {
            return res.status(403).json({
                error: `บทบาท ${userRole} ไม่มีสิทธิ์สร้างเอกสารประเภท ${targetTypeDef.titleTh || target_type}`
            });
        }

        const items = await db.allAsync('SELECT * FROM document_items WHERE document_id = ? ORDER BY row_order ASC', [source.id]);

        const effDays = (source.credit_days !== undefined && source.credit_days !== null && source.credit_days !== '') ? Number(source.credit_days) : 30;
        const issueStr = getBangkokDateString();
        const dueStr = getBangkokDateOffset(effDays);
        await assertPeriodOpen(issueStr, `แปลงเอกสารเป็น ${targetTypeDef.titleTh}`);

        const insertResult = await db.runAsync(`
            INSERT INTO documents (
                company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                customer_phone, customer_contact,
                salesperson, subtotal, discount_type, discount_value, discount_amount,
                vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
                status, remarks, terms, is_tax_invoice, valid_until, credit_days, credit_terms, project_name,
                paid_amount, balance_due
            ) VALUES (
                1, ?, NULL, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                'DRAFT', ?, ?, ?, NULL, ?, ?, ?,
                0, ?
            )
        `, [
            target_type.toUpperCase(), issueStr, dueStr, source.doc_number || null,
            source.customer_id, source.customer_name, source.customer_tax_id, source.customer_branch, source.customer_address,
            source.customer_phone || '', source.customer_contact || '',
            source.salesperson, source.subtotal, source.discount_type, source.discount_value, source.discount_amount,
            source.vat_type, source.vat_amount, source.wht_type, source.wht_rate, source.wht_amount, source.grand_total,
            `สร้างต่อเนื่องจากเอกสาร ${source.doc_number || ''}`, source.terms,
            target_type.toUpperCase() === 'RECEIPT' ? 0 : (targetTypeDef.isTaxDocument ? 1 : 0),
            effDays, source.credit_terms || (effDays === 0 ? 'เงินสด' : `เครดิต ${effDays} วัน`), source.project_name,
            source.grand_total
        ]);

        const newDocId = insertResult.lastID;

        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            await db.runAsync(`
                INSERT INTO document_items (document_id, row_order, product_id, source_item_id, item_name, description, quantity, unit, unit_price, discount, vat_rate, total_amount)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                newDocId, i + 1, it.product_id, it.id,
                it.item_name, it.description, it.quantity, it.unit, it.unit_price, it.discount,
                it.vat_rate !== undefined && it.vat_rate !== null && it.vat_rate !== '' ? Number(it.vat_rate) : 7,
                it.total_amount
            ]);
        }

        await db.runAsync(`
            INSERT INTO document_links (source_doc_id, target_doc_id, link_type, amount)
            VALUES (?, ?, 'CONVERT', ?)
            ON CONFLICT(source_doc_id, target_doc_id) DO NOTHING
        `, [source.id, newDocId, source.grand_total]);

        await recordStatusLog(newDocId, 'CONVERT_FROM', null, 'DRAFT', null, `แปลงมาจาก ${source.doc_number || ('ID ' + source.id)}`);

        const createdDoc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [newDocId]);
        const createdItems = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [newDocId]);

        res.status(201).json({
            message: `สร้างเอกสาร ${targetTypeDef.titleTh} จาก ${source.doc_number || 'ต้นทาง'} สำเร็จ`,
            document: { ...createdDoc, items: createdItems, is_tax_document: isTaxDocument(createdDoc) }
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// อัปเดตสถานะเอกสาร (Atomic Transaction + Stock Sync + Real Actor + RBAC)
router.patch('/:id/status', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const { status } = req.body;
        if (!status) return res.status(400).json({ error: 'Status is required' });

        const actorId = req.user?.id || null;
        const actorName = req.user?.name || req.user?.username || 'System';

        const updated = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!doc) {
                const err = new Error('Document not found');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(doc.issue_date, 'เปลี่ยนสถานะเอกสาร');

            let targetStatus = status.toUpperCase();
            const docType = (doc.doc_type || '').toUpperCase();
            if (targetStatus === 'WAITING') {
                if (docType === 'QUOTATION') targetStatus = 'WAITING_APPROVAL';
                else if (['RECEIPT', 'CASH_SALE'].includes(docType)) targetStatus = 'PAID';
                else targetStatus = 'ISSUED';
            }

            let docNumber = doc.doc_number;
            if (!docNumber && targetStatus !== 'DRAFT') {
                docNumber = await getNextDocNumber(1, doc.doc_type, doc.issue_date);
                await db.runAsync('UPDATE documents SET doc_number = ? WHERE id = ?', [docNumber, doc.id]);
            }

            // จัดการตัด/คืนสต็อกเมื่อเปลี่ยนสถานะของ TAX_INVOICE หรือ CASH_SALE
            const typeDef = getType(doc.doc_type);
            const isStockDoc = Boolean((typeDef && typeDef.deductsStock) || ['TAX_INVOICE', 'CASH_SALE'].includes(docType));
            if (isStockDoc && doc.status !== targetStatus) {
                const inactiveStatuses = ['DRAFT', 'CANCELLED', 'REJECTED'];
                const activeStatuses = ['ISSUED', 'PARTIAL_PAID', 'PAID', 'OVERDUE', 'APPROVED', 'COMPLETED'];
                const items = await db.allAsync('SELECT * FROM document_items WHERE document_id = ?', [doc.id]);

                if (inactiveStatuses.includes(doc.status) && activeStatuses.includes(targetStatus)) {
                    await deductStockForItems(
                        items,
                        docNumber || `DOC-${doc.id}`,
                        doc.doc_type,
                        `ตัดสต็อกจากปรับสถานะเป็น ${targetStatus}`,
                        actorName,
                        doc.company_id || 1
                    );
                } else if (activeStatuses.includes(doc.status) && inactiveStatuses.includes(targetStatus)) {
                    await returnStockForItems(
                        items,
                        docNumber || `DOC-${doc.id}`,
                        doc.doc_type,
                        `คืนสต็อกจากปรับสถานะเป็น ${targetStatus}`,
                        actorName,
                        doc.company_id || 1
                    );
                }
            }

            let updateSql = 'UPDATE documents SET status = ?, updated_at = CURRENT_TIMESTAMP';
            const updateParams = [targetStatus];

            if (targetStatus === 'PAID') {
                updateSql += ', paid_amount = grand_total, balance_due = 0';
            } else if (targetStatus === 'ISSUED' || targetStatus === 'DRAFT') {
                updateSql += ', paid_amount = 0, balance_due = grand_total';
            }
            updateSql += ' WHERE id = ?';
            updateParams.push(req.params.id);

            await db.runAsync(updateSql, updateParams);
            await recordStatusLog(doc.id, 'STATUS_UPDATE', doc.status, targetStatus, actorId, 'ปรับปรุงสถานะ');

            return db.getAsync('SELECT * FROM documents WHERE id = ?', [req.params.id]);
        });

        res.json(updated);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ลบเอกสาร (Atomic Transaction + RBAC + Bank Reversal — อนุญาตเฉพาะสถานะร่างหรือยกเลิกแล้ว)
router.delete('/:id', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!doc) {
                const err = new Error('Document not found');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(doc.issue_date, 'ลบเอกสาร');

            if (!['DRAFT', 'CANCELLED'].includes(doc.status) && doc.doc_number) {
                const err = new Error(
                    `ไม่อนุญาตให้ลบเอกสารที่ออกเลขที่แล้ว (${doc.doc_number}) เนื่องจากเป็นไปตามมาตรฐานการควบคุมเอกสารการค้าและภาษี กรุณาใช้คำสั่ง "ยกเลิก (Cancel)" เอกสารแทน`
                );
                err.statusCode = 400;
                throw err;
            }

            // กลับยอดบัญชีธนาคารสำหรับรายการรับชำระที่ยังคงผูกกับเอกสารนี้ก่อนลบ
            const existingPays = await db.allAsync('SELECT * FROM document_payments WHERE document_id = ?', [doc.id]);
            const reversedIds = new Set();
            for (const p of existingPays) {
                await assertPeriodOpen(p.paid_date, 'ลบเอกสารที่มีประวัติการรับชำระเงิน');
                const channels = safeJsonParse(p.channels_json, []);
                for (const ch of channels) {
                    if (ch && ch.bank_tx_id && !reversedIds.has(ch.bank_tx_id)) {
                        await reverseBankTransaction(ch.bank_tx_id);
                        reversedIds.add(ch.bank_tx_id);
                    }
                }
                if (p.bank_tx_id && !reversedIds.has(p.bank_tx_id)) {
                    await reverseBankTransaction(p.bank_tx_id);
                    reversedIds.add(p.bank_tx_id);
                }
            }

            await db.runAsync('DELETE FROM document_items WHERE document_id = ?', [req.params.id]);
            await db.runAsync('DELETE FROM document_payments WHERE document_id = ?', [req.params.id]);
            await db.runAsync('DELETE FROM document_links WHERE source_doc_id = ? OR target_doc_id = ?', [req.params.id, req.params.id]);
            await db.runAsync('DELETE FROM document_status_logs WHERE document_id = ?', [req.params.id]);
            await db.runAsync('DELETE FROM documents WHERE id = ?', [req.params.id]);

            await recordSystemAudit({
                req,
                action: 'DELETE',
                entityType: 'DOCUMENT',
                entityId: doc.id,
                entityRef: doc.doc_number || `DOC-${doc.id}`,
                summary: `ลบเอกสาร ${doc.doc_type} (${doc.doc_number || 'ร่าง'})`
            });
        });

        res.json({ message: 'Document deleted successfully' });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ============================================================================
// Document Online Share Link & Customer Delivery (Email / LINE)
// ============================================================================
async function createDocumentShareLink({ docId, expiresDays = 30, user = null, req = null }) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const days = Math.min(365, Math.max(1, Number(expiresDays) || 30));
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    const actor = user || req?.user || {};

    const ins = await db.runAsync(`
        INSERT INTO document_share_links (document_id, token_hash, expires_at, created_by, created_by_name)
        VALUES (?, ?, ?, ?, ?)
    `, [docId, tokenHash, expiresAt, actor.id || null, actor.name || actor.username || 'Staff']);

    const baseUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')
        || `${req?.protocol || 'http'}://${req?.get?.('host') || 'localhost:3000'}`;
    const shareUrl = `${baseUrl}/documents/shared.html?token=${encodeURIComponent(rawToken)}`;

    return {
        id: ins?.lastID,
        token: rawToken,
        shareUrl,
        expiresAt
    };
}

// สร้างลิงก์แชร์เอกสารออนไลน์เฉพาะใบ
router.post('/:id/share', async (req, res) => {
    try {
        const doc = await db.getAsync('SELECT id, doc_type, doc_number, status FROM documents WHERE id = ?', [req.params.id]);
        if (!doc) return res.status(404).json({ error: 'ไม่พบเอกสารที่ระบุ' });

        const expiresDays = req.body?.expires_days || 30;
        const share = await createDocumentShareLink({ docId: doc.id, expiresDays, req });

        await recordStatusLog(doc.id, 'SHARE_CREATED', doc.status, doc.status, req.user?.id || null, `สร้างลิงก์แชร์เอกสารออนไลน์ (หมดอายุ ${share.expiresAt.slice(0, 10)})`);
        res.status(201).json({
            success: true,
            id: share.id,
            share_url: share.shareUrl,
            token: share.token,
            expires_at: share.expiresAt
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดูรายการลิงก์แชร์ทั้งหมดของเอกสารนี้
router.get('/:id/shares', async (req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT id, document_id, expires_at, revoked_at, created_by_name,
                   view_count, last_viewed_at, customer_approved_at, customer_approver_name, created_at
            FROM document_share_links
            WHERE document_id = ?
            ORDER BY id DESC
        `, [req.params.id]);
        res.json(rows || []);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// เพิกถอนลิงก์แชร์เอกสาร
router.delete('/:id/shares/:shareId', async (req, res) => {
    try {
        await db.runAsync(
            'UPDATE document_share_links SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND document_id = ?',
            [req.params.shareId, req.params.id]
        );
        res.json({ success: true, message: 'ยกเลิกลิงก์แชร์เอกสารเรียบร้อยแล้ว' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ส่งเอกสารให้ลูกค้าโดยตรงทาง Email และ/หรือ LINE พร้อมลิงก์ดู/พิมพ์ PDF และอนุมัติออนไลน์
router.post('/:id/send', async (req, res) => {
    try {
        const doc = await db.getAsync('SELECT * FROM documents WHERE id = ?', [req.params.id]);
        if (!doc) return res.status(404).json({ error: 'ไม่พบเอกสารที่ระบุ' });

        const {
            email = '',
            line_user_id = '',
            subject = '',
            message = '',
            expires_days = 30
        } = req.body || {};

        const targetEmail = String(email || '').trim();
        const targetLine = String(line_user_id || '').trim();
        if (!targetEmail && !targetLine) {
            return res.status(400).json({ error: 'กรุณาระบุอีเมลลูกค้าหรือ LINE User ID อย่างน้อย 1 ช่องทาง' });
        }

        const share = await createDocumentShareLink({ docId: doc.id, expiresDays: expires_days, req });
        const docLabel = `${doc.doc_type} ${doc.doc_number || `#${doc.id}`}`;
        const grandFmt = Number(doc.grand_total || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 });
        const deliveries = {};

        if (targetEmail) {
            const finalSubject = subject || `[MAM DESIGN AND SERVICE] ส่งเอกสาร ${docLabel}`;
            const safeCustomer = escapeHtml(doc.customer_name || 'คุณลูกค้า');
            const safeMsg = escapeHtml(message || `ขอส่งเอกสาร ${docLabel} ยอดรวมทั้งสิ้น ฿${grandFmt} สามารถคลิกปุ่มด้านล่างเพื่อเปิดดู พิมพ์/บันทึก PDF${doc.doc_type === 'QUOTATION' ? ' หรือกดอนุมัติใบเสนอราคาออนไลน์' : ''}ได้ทันที`);
            const html = `
                <div style="font-family:'Prompt',sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
                    <h2 style="color:#7D0A0A;margin-top:0;">${escapeHtml(docLabel)}</h2>
                    <p>เรียน <strong>${safeCustomer}</strong>,</p>
                    <p style="line-height:1.7;">${safeMsg}</p>
                    <div style="margin:24px 0;">
                        <a href="${share.shareUrl}" style="display:inline-block;padding:12px 24px;background:#7D0A0A;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">เปิดดูเอกสารออนไลน์ / พิมพ์ PDF</a>
                    </div>
                    <p style="font-size:12px;color:#64748b;">ลิงก์นี้สามารถเปิดดูได้ถึงวันที่ ${share.expiresAt.slice(0, 10)}</p>
                </div>
            `;
            deliveries.email = await sendEmailDirect({ to: targetEmail, subject: finalSubject, html });
        }

        if (targetLine) {
            const lineCfg = getLineConfig();
            if (!lineCfg.configured) {
                deliveries.line = { skipped: true, reason: 'LINE Messaging API not configured' };
            } else {
                const text = `[MAM DESIGN AND SERVICE]\nเอกสาร: ${docLabel}\nลูกค้า: ${doc.customer_name || '-'}\nยอดรวม: ฿${grandFmt}\nเปิดดูเอกสาร: ${share.shareUrl}`;
                deliveries.line = await pushLineMessage(targetLine, [{ type: 'text', text }]);
            }
        }

        await recordStatusLog(
            doc.id,
            'DOCUMENT_SENT',
            doc.status,
            doc.status,
            req.user?.id || null,
            `ส่งเอกสารให้ลูกค้า (${[targetEmail && `Email: ${targetEmail}`, targetLine && `LINE: ${targetLine}`].filter(Boolean).join(', ')})`
        );
        await recordSystemAudit({
            req,
            action: 'DOCUMENT_SENT',
            entityType: 'DOCUMENT',
            entityId: doc.id,
            entityRef: doc.doc_number || `DOC-${doc.id}`,
            summary: `ส่งเอกสาร ${docLabel} ไปยัง ${targetEmail || targetLine}`
        });

        res.json({
            success: true,
            message: 'ส่งเอกสารให้ลูกค้าเรียบร้อยแล้ว',
            share_url: share.shareUrl,
            expires_at: share.expiresAt,
            deliveries
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

module.exports = router;
