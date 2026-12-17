/**
 * Expenses Management Routes
 * Endpoint: /api/expenses
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { getBangkokDateString, getBangkokPeriodYm } = require('../utils/datetime');
const { assertPeriodOpen } = require('../services/accounting-period.service');
const { recordSystemAudit } = require('../services/audit.service');
const { parsePagination, sendPaginated } = require('../utils/pagination');
const {
    normalizePaymentChannels,
    postChannelsToBank,
    reverseBankTransaction,
    recalculateExpensePaymentState,
    recordExpenseStatusLog,
    safeJsonParse
} = require('../services/document-payment.service');

const SEQ_DOC_TYPE = 'EXPENSE';
const DOC_PREFIX = 'EXP';

function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

function periodOf(dateStr) {
    return getBangkokPeriodYm(dateStr || new Date());
}

function formatExpDocNumber(period, no) {
    return `${DOC_PREFIX}-${period}-${String(no).padStart(3, '0')}`;
}

async function maxExistingExpNo(period) {
    const prefix = `${DOC_PREFIX}-${period}-`;
    const row = await db.getAsync(
        `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) AS mx FROM expenses WHERE doc_number LIKE ?`,
        [prefix.length + 1, `${prefix}%`]
    );
    return (row && row.mx) || 0;
}

async function getNextExpNumber(docDate) {
    const period = periodOf(docDate);
    const existing = await maxExistingExpNo(period);
    await db.runAsync(`
        INSERT INTO document_sequences (company_id, doc_type, period, last_no)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(company_id, doc_type, period)
        DO UPDATE SET last_no = MAX(last_no + 1, excluded.last_no), updated_at = CURRENT_TIMESTAMP
    `, [SEQ_DOC_TYPE, period, existing + 1]);
    const row = await db.getAsync(
        `SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = ? AND period = ?`,
        [SEQ_DOC_TYPE, period]
    );
    return formatExpDocNumber(period, row ? row.last_no : existing + 1);
}

async function peekNextExpNumber(docDate) {
    const period = periodOf(docDate);
    const existing = await maxExistingExpNo(period);
    const row = await db.getAsync(
        `SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = ? AND period = ?`,
        [SEQ_DOC_TYPE, period]
    );
    return formatExpDocNumber(period, Math.max(row ? row.last_no : 0, existing) + 1);
}

function computeExpenseTotals(body) {
    const vatType = ['exclude', 'include', 'none'].includes(body.vat_type) ? body.vat_type : 'exclude';
    const whtRate = Number(body.wht_rate) || 0;
    const items = Array.isArray(body.items) ? body.items : [];

    let rawSubtotal = 0;
    const normalizedItems = items.map((item, idx) => {
        const qty = item.quantity !== undefined && item.quantity !== '' ? Number(item.quantity) : 1;
        const unitPrice = item.unit_price !== undefined && item.unit_price !== ''
            ? Number(item.unit_price)
            : (Number(item.amount) || 0);
        const lineAmount = round2((qty || 1) * (unitPrice || 0));
        const finalAmt = lineAmount > 0 ? lineAmount : round2(Number(item.amount) || 0);
        rawSubtotal += finalAmt;
        return {
            row_order: idx + 1,
            description: String(item.description || 'ค่าใช้จ่าย').trim(),
            category: String(item.category || body.category || 'ทั่วไป').trim(),
            quantity: qty || 1,
            unit: String(item.unit || 'รายการ').trim() || 'รายการ',
            unit_price: round2(unitPrice || finalAmt),
            amount: finalAmt,
            vat_rate: vatType !== 'none' ? 7 : 0,
            wht_rate: whtRate,
            total_amount: finalAmt
        };
    });

    const subtotal = round2(rawSubtotal > 0 ? rawSubtotal : (Number(body.subtotal) || 0));
    let vatAmount = 0;
    let baseForWht = subtotal;

    if (vatType === 'exclude') {
        vatAmount = round2(subtotal * 0.07);
        baseForWht = subtotal;
    } else if (vatType === 'include') {
        vatAmount = round2(subtotal - (subtotal / 1.07));
        baseForWht = round2(subtotal - vatAmount);
    }

    const whtAmount = round2(baseForWht * (whtRate / 100));
    const grandTotal = vatType === 'exclude' ? round2(subtotal + vatAmount) : subtotal;
    const netTotal = round2(grandTotal - whtAmount);

    return {
        subtotal,
        vat_type: vatType,
        vat_rate: vatType !== 'none' ? 7 : 0,
        vat_amount: vatAmount,
        wht_type: String(whtRate),
        wht_rate: whtRate,
        wht_amount: whtAmount,
        net_total: netTotal,
        items: normalizedItems
    };
}

// ดึงเลขที่เอกสารถัดไปสำหรับแสดงตัวอย่าง
router.get('/next-number', async (req, res) => {
    try {
        res.json({ doc_number: await peekNextExpNumber(req.query.date) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงสถิติภาพรวมรายจ่าย (Total, Unpaid, Paid, Claimable VAT, WHT)
router.get('/stats', async (req, res) => {
    try {
        const stats = await db.getAsync(`
            SELECT 
                COUNT(*) as total_count,
                COALESCE(SUM(net_total), 0) as total_amount,
                SUM(CASE WHEN payment_status IN ('UNPAID', 'WAITING', 'PARTIAL_PAID', 'APPROVED') THEN 1 ELSE 0 END) as unpaid_count,
                COALESCE(SUM(CASE WHEN payment_status IN ('UNPAID', 'WAITING', 'PARTIAL_PAID', 'APPROVED') THEN COALESCE(NULLIF(balance_due, 0), CASE WHEN (net_total - COALESCE(paid_amount, 0)) > 0 THEN (net_total - COALESCE(paid_amount, 0)) ELSE 0 END) ELSE 0 END), 0) as unpaid_amount,
                SUM(CASE WHEN payment_status = 'PAID' THEN 1 ELSE 0 END) as paid_count,
                COALESCE(SUM(CASE WHEN payment_status = 'PAID' THEN net_total ELSE 0 END), 0) as paid_amount,
                COALESCE(SUM(vat_amount), 0) as claimable_vat,
                COALESCE(SUM(wht_amount), 0) as total_wht
            FROM expenses
            WHERE payment_status NOT IN ('DRAFT', 'CANCELLED')
        `);
        const tabCounts = await db.getAsync(`
            SELECT
                COUNT(*) as all_count,
                SUM(CASE WHEN payment_status = 'DRAFT' THEN 1 ELSE 0 END) as draft_count,
                SUM(CASE WHEN payment_status = 'CANCELLED' THEN 1 ELSE 0 END) as cancelled_count
            FROM expenses
        `);
        res.json({
            ...stats,
            all_count: Number(tabCounts?.all_count) || 0,
            draft_count: Number(tabCounts?.draft_count) || 0,
            cancelled_count: Number(tabCounts?.cancelled_count) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ส่งออกรายงานค่าใช้จ่ายเป็นไฟล์ CSV (Excel)
router.get('/export/csv', async (req, res) => {
    try {
        const { status, category, search } = req.query;
        let query = 'SELECT * FROM expenses WHERE 1=1';
        const params = [];

        if (status && status !== 'ALL') {
            if (status === 'UNPAID') {
                query += " AND payment_status IN ('UNPAID', 'WAITING', 'APPROVED', 'PARTIAL_PAID')";
            } else {
                query += ' AND payment_status = ?';
                params.push(status);
            }
        }
        if (category && category !== 'ALL') {
            if (category === 'ต้นทุนสินค้า / วัตถุดิบ' || category === 'ต้นทุนสินค้าและบริการ') {
                query += " AND category IN ('ต้นทุนสินค้าและบริการ', 'ต้นทุนสินค้า / วัตถุดิบ')";
            } else {
                query += ' AND category = ?';
                params.push(category);
            }
        }
        if (search) {
            query += ' AND (doc_number LIKE ? OR vendor_name LIKE ? OR ref_doc_number LIKE ? OR remarks LIKE ?)';
            const p = `%${search}%`;
            params.push(p, p, p, p);
        }

        query += ' ORDER BY transaction_date DESC, id DESC';
        const rows = await db.allAsync(query, params);

        const statusMap = {
            PAID: 'ชำระแล้ว',
            UNPAID: 'รอชำระเงิน',
            DRAFT: 'แบบร่าง'
        };

        const headers = ['วันที่ทำรายการ', 'เลขที่เอกสาร', 'อ้างอิง', 'ผู้จำหน่าย/ผู้ให้บริการ', 'เลขประจำตัวผู้เสียภาษี', 'หมวดหมู่', 'ยอดก่อนภาษี', 'ภาษีมูลค่าเพิ่ม (VAT)', 'ภาษีหัก ณ ที่จ่าย', 'ยอดสุทธิ', 'สถานะการชำระ', 'วิธีชำระเงิน', 'หมายเหตุ'];
        const csvRows = [headers.join(',')];

        for (const r of rows) {
            const vals = [
                `"${r.transaction_date || ''}"`,
                `"${r.doc_number || ''}"`,
                `"${r.ref_doc_number || ''}"`,
                `"${(r.vendor_name || '').replace(/"/g, '""')}"`,
                `"${r.vendor_tax_id || ''}"`,
                `"${(r.category || '').replace(/"/g, '""')}"`,
                r.subtotal || 0,
                r.vat_amount || 0,
                r.wht_amount || 0,
                r.net_total || 0,
                `"${statusMap[r.payment_status] || r.payment_status || ''}"`,
                `"${(r.payment_method || '').replace(/"/g, '""')}"`,
                `"${(r.remarks || '').replace(/"/g, '""')}"`
            ];
            csvRows.push(vals.join(','));
        }

        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="Expenses_Report_${dateStr}.csv"`);
        res.send('\uFEFF' + csvRows.join('\r\n'));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายการค่าใช้จ่ายทั้งหมด พร้อมตัวกรองสถานะ หมวดหมู่ วันที่ และค้นหา
router.get('/', async (req, res) => {
    try {
        const { status, category, search, startDate, endDate } = req.query;
        let query = 'SELECT * FROM expenses WHERE 1=1';
        const params = [];

        if (status && status !== 'ALL') {
            if (status === 'UNPAID') {
                query += " AND payment_status IN ('UNPAID', 'WAITING', 'APPROVED', 'PARTIAL_PAID')";
            } else {
                query += ' AND payment_status = ?';
                params.push(status);
            }
        }

        if (category && category !== 'ALL') {
            if (category === 'ต้นทุนสินค้า / วัตถุดิบ' || category === 'ต้นทุนสินค้าและบริการ') {
                query += " AND category IN ('ต้นทุนสินค้าและบริการ', 'ต้นทุนสินค้า / วัตถุดิบ')";
            } else {
                query += ' AND category = ?';
                params.push(category);
            }
        }

        if (search) {
            query += ' AND (doc_number LIKE ? OR vendor_name LIKE ? OR ref_doc_number LIKE ? OR remarks LIKE ?)';
            const pattern = `%${search}%`;
            params.push(pattern, pattern, pattern, pattern);
        }

        if (startDate) {
            query += ' AND transaction_date >= ?';
            params.push(startDate);
        }

        if (endDate) {
            query += ' AND transaction_date <= ?';
            params.push(endDate);
        }

        const pg = parsePagination(req.query);
        const countSql = query.replace(/^SELECT\s+\*\s+FROM/i, 'SELECT COUNT(*) as total FROM');
        const countRow = await db.getAsync(countSql, params);
        const total = Number(countRow?.total) || 0;

        query += ' ORDER BY transaction_date DESC, id DESC';
        const queryParams = [...params];
        if (pg.enabled) {
            query += ' LIMIT ? OFFSET ?';
            queryParams.push(pg.limit, pg.offset);
        }
        const expenses = await db.allAsync(query, queryParams);
        return sendPaginated(res, expenses, total, pg);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายละเอียดค่าใช้จ่าย 1 รายการ พร้อมรายการย่อย การชำระเงิน ประวัติสถานะ และเอกสารเชื่อมโยง
router.get('/:id', async (req, res) => {
    try {
        const idParam = req.params.id;
        const isNumeric = /^\d+$/.test(idParam);
        const expense = isNumeric
            ? await db.getAsync('SELECT * FROM expenses WHERE id = ?', [idParam])
            : await db.getAsync('SELECT * FROM expenses WHERE doc_number = ?', [idParam]);
        if (!expense) return res.status(404).json({ error: 'Expense not found' });

        const items = await db.allAsync('SELECT * FROM expense_items WHERE expense_id = ? ORDER BY row_order ASC, id ASC', [expense.id]);
        const payments = await db.allAsync('SELECT * FROM expense_payments WHERE expense_id = ? ORDER BY paid_date DESC, id DESC', [expense.id]);
        const statusLogs = await db.allAsync('SELECT * FROM expense_status_logs WHERE expense_id = ? ORDER BY id DESC', [expense.id]);
        const linkedWht = expense.wht_cert_id
            ? await db.getAsync('SELECT id, doc_number, form_type, tax_amount, status, doc_date FROM withholding_taxes WHERE id = ?', [expense.wht_cert_id])
            : await db.getAsync('SELECT id, doc_number, form_type, tax_amount, status, doc_date FROM withholding_taxes WHERE ref_expense_number = ?', [expense.doc_number]);
        const linkedVouchers = await db.allAsync(`
            SELECT pv.id, pv.doc_number, pv.issue_date, pv.status, pvi.pay_amount
            FROM payment_voucher_items pvi
            JOIN payment_vouchers pv ON pv.id = pvi.voucher_id
            WHERE pvi.expense_id = ?
            ORDER BY pv.id DESC
        `, [expense.id]);

        res.json({
            ...expense,
            items,
            payments: payments.map(p => ({ ...p, channels: safeJsonParse(p.channels_json, []), attachments: safeJsonParse(p.attachments_json, []) })),
            status_logs: statusLogs,
            linked_wht: linkedWht || null,
            linked_vouchers: linkedVouchers || []
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// บันทึกรายการค่าใช้จ่ายใหม่
router.post('/', async (req, res) => {
    try {
        let {
            doc_number,
            transaction_date,
            due_date,
            credit_days,
            project_name,
            ref_doc_number,
            vendor_name,
            vendor_tax_id,
            vendor_branch,
            vendor_address,
            category,
            payment_status,
            payment_method,
            slip_url,
            remarks,
            internal_notes,
            ref_po_number,
            currency,
            attachments_json,
            per_line_settings_json
        } = req.body;

        if (!vendor_name) return res.status(400).json({ error: 'กรุณาระบุชื่อผู้จำหน่าย / ผู้ให้บริการ' });

        const txDate = transaction_date || getBangkokDateString();
        await assertPeriodOpen(txDate, 'บันทึกรายการค่าใช้จ่าย');
        if (!doc_number || doc_number.trim() === '' || doc_number === 'AUTO') {
            doc_number = await getNextExpNumber(txDate);
        }

        const calc = computeExpenseTotals(req.body);
        const validStatuses = ['DRAFT', 'WAITING', 'APPROVED', 'UNPAID', 'PARTIAL_PAID', 'PAID', 'CANCELLED'];
        const status = validStatuses.includes(payment_status) ? payment_status : 'UNPAID';
        const paidAmount = status === 'PAID' ? calc.net_total : 0;
        const balanceDue = status === 'PAID' ? 0 : calc.net_total;
        const paidDate = status === 'PAID' ? txDate : null;

        const expRes = await db.runAsync(`
            INSERT INTO expenses (
                company_id, doc_number, transaction_date, due_date, credit_days, project_name, ref_doc_number, ref_po_number, currency,
                vendor_name, vendor_tax_id, vendor_branch, vendor_address, category,
                payment_status, payment_method, paid_amount, balance_due, paid_date,
                subtotal, vat_type, vat_rate, vat_amount,
                wht_type, wht_rate, wht_amount, net_total, slip_url, attachments_json, per_line_settings_json, remarks, internal_notes
            ) VALUES (
                1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
        `, [
            doc_number,
            txDate,
            due_date || txDate,
            Number(credit_days) || 0,
            project_name || '',
            ref_doc_number || '',
            ref_po_number || '',
            currency || 'THB',
            vendor_name,
            vendor_tax_id || '',
            vendor_branch || 'สำนักงานใหญ่',
            vendor_address || '',
            category || 'ค่าใช้จ่ายทั่วไป',
            status,
            payment_method || 'โอนเงิน',
            paidAmount,
            balanceDue,
            paidDate,
            calc.subtotal,
            calc.vat_type,
            calc.vat_rate,
            calc.vat_amount,
            calc.wht_type,
            calc.wht_rate,
            calc.wht_amount,
            calc.net_total,
            slip_url || '',
            typeof attachments_json === 'string' ? attachments_json : (attachments_json ? JSON.stringify(attachments_json) : null),
            typeof per_line_settings_json === 'string' ? per_line_settings_json : (per_line_settings_json ? JSON.stringify(per_line_settings_json) : null),
            remarks || '',
            internal_notes || ''
        ]);

        const expenseId = expRes.lastID;
        await recordExpenseStatusLog(expenseId, 'CREATED', null, status, null, `สร้างเอกสารค่าใช้จ่าย ${doc_number}${ref_po_number ? ` (อ้างอิง ${ref_po_number})` : ''}`);

        for (const item of calc.items) {
            await db.runAsync(`
                INSERT INTO expense_items (expense_id, row_order, description, category, quantity, unit, unit_price, amount, vat_rate, wht_rate, total_amount)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                expenseId,
                item.row_order,
                item.description,
                item.category,
                item.quantity,
                item.unit,
                item.unit_price,
                item.amount,
                item.vat_rate,
                item.wht_rate,
                item.total_amount
            ]);
        }

        const created = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [expenseId]);
        const createdItems = await db.allAsync('SELECT * FROM expense_items WHERE expense_id = ? ORDER BY row_order ASC, id ASC', [expenseId]);
        res.status(201).json({ ...created, items: createdItems });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// แก้ไขรายการค่าใช้จ่าย
router.put('/:id', async (req, res) => {
    try {
        const expense = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        if (!expense) return res.status(404).json({ error: 'Expense not found' });
        await assertPeriodOpen(expense.transaction_date, 'แก้ไขรายการค่าใช้จ่าย');
        if (req.body.transaction_date && req.body.transaction_date !== expense.transaction_date) {
            await assertPeriodOpen(req.body.transaction_date, 'ย้ายวันที่ค่าใช้จ่ายไปยังงวดที่ปิดแล้ว');
        }

        let {
            doc_number,
            transaction_date,
            due_date,
            credit_days,
            project_name,
            ref_doc_number,
            vendor_name,
            vendor_tax_id,
            vendor_branch,
            vendor_address,
            category,
            payment_status,
            payment_method,
            slip_url,
            remarks,
            internal_notes,
            ref_po_number,
            currency,
            attachments_json,
            per_line_settings_json
        } = req.body;

        if (!vendor_name) return res.status(400).json({ error: 'กรุณาระบุชื่อผู้จำหน่าย / ผู้ให้บริการ' });

        const calc = computeExpenseTotals(req.body);
        const validStatuses = ['DRAFT', 'WAITING', 'APPROVED', 'UNPAID', 'PARTIAL_PAID', 'PAID', 'CANCELLED'];
        const status = validStatuses.includes(payment_status) ? payment_status : expense.payment_status;
        const paidAmount = status === 'PAID' ? (expense.paid_amount || calc.net_total) : (Number(expense.paid_amount) || 0);
        const balanceDue = status === 'PAID' ? 0 : round2(Math.max(0, calc.net_total - paidAmount));

        await db.runAsync(`
            UPDATE expenses SET
                doc_number = ?,
                transaction_date = ?,
                due_date = ?,
                credit_days = ?,
                project_name = ?,
                ref_doc_number = ?,
                ref_po_number = COALESCE(?, ref_po_number),
                currency = COALESCE(?, currency),
                vendor_name = ?,
                vendor_tax_id = ?,
                vendor_branch = ?,
                vendor_address = ?,
                category = ?,
                payment_status = ?,
                payment_method = ?,
                paid_amount = ?,
                balance_due = ?,
                subtotal = ?,
                vat_type = ?,
                vat_rate = ?,
                vat_amount = ?,
                wht_type = ?,
                wht_rate = ?,
                wht_amount = ?,
                net_total = ?,
                slip_url = ?,
                attachments_json = COALESCE(?, attachments_json),
                per_line_settings_json = COALESCE(?, per_line_settings_json),
                remarks = ?,
                internal_notes = COALESCE(?, internal_notes),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [
            doc_number || expense.doc_number,
            transaction_date || expense.transaction_date,
            due_date || transaction_date || expense.due_date,
            credit_days !== undefined ? (Number(credit_days) || 0) : (expense.credit_days || 0),
            project_name !== undefined ? project_name : (expense.project_name || ''),
            ref_doc_number || '',
            ref_po_number !== undefined ? ref_po_number : null,
            currency !== undefined ? currency : null,
            vendor_name,
            vendor_tax_id || '',
            vendor_branch || 'สำนักงานใหญ่',
            vendor_address || '',
            category || 'ค่าใช้จ่ายทั่วไป',
            status,
            payment_method || expense.payment_method || 'โอนเงิน',
            paidAmount,
            balanceDue,
            calc.subtotal,
            calc.vat_type,
            calc.vat_rate,
            calc.vat_amount,
            calc.wht_type,
            calc.wht_rate,
            calc.wht_amount,
            calc.net_total,
            slip_url !== undefined ? slip_url : (expense.slip_url || ''),
            attachments_json !== undefined ? (typeof attachments_json === 'string' ? attachments_json : JSON.stringify(attachments_json)) : null,
            per_line_settings_json !== undefined ? (typeof per_line_settings_json === 'string' ? per_line_settings_json : JSON.stringify(per_line_settings_json)) : null,
            remarks || '',
            internal_notes !== undefined ? internal_notes : null,
            req.params.id
        ]);

        if (Array.isArray(req.body.items)) {
            await db.runAsync('DELETE FROM expense_items WHERE expense_id = ?', [req.params.id]);
            for (const item of calc.items) {
                await db.runAsync(`
                    INSERT INTO expense_items (expense_id, row_order, description, category, quantity, unit, unit_price, amount, vat_rate, wht_rate, total_amount)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    req.params.id,
                    item.row_order,
                    item.description,
                    item.category,
                    item.quantity,
                    item.unit,
                    item.unit_price,
                    item.amount,
                    item.vat_rate,
                    item.wht_rate,
                    item.total_amount
                ]);
            }
        }

        const updated = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        const updatedItems = await db.allAsync('SELECT * FROM expense_items WHERE expense_id = ? ORDER BY row_order ASC, id ASC', [req.params.id]);
        res.json({ ...updated, items: updatedItems });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// บันทึกการชำระเงินค่าใช้จ่าย (Atomic Transaction + Row Lock + Bank Sync + WHT)
router.post('/:id/pay', async (req, res) => {
    try {
        const dateStr = req.body.paid_date || getBangkokDateString();
        const actorId = req.user?.id || null;
        const actorName = req.user?.name || req.user?.username || 'Admin';

        await assertPeriodOpen(dateStr, 'บันทึกชำระเงินค่าใช้จ่าย');

        const result = await db.withTransaction(async () => {
            const expense = await db.getAsync(`SELECT * FROM expenses WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!expense) {
                const err = new Error('ไม่พบเอกสารค่าใช้จ่ายนี้');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(expense.transaction_date, 'บันทึกชำระเงินค่าใช้จ่าย');
            if (expense.payment_status === 'CANCELLED') {
                const err = new Error('ไม่สามารถบันทึกการชำระเงินสำหรับเอกสารที่ยกเลิกแล้วได้');
                err.statusCode = 400;
                throw err;
            }

            const fallbackAmt = Number(expense.balance_due) > 0 ? Number(expense.balance_due) : Number(expense.net_total);
            const norm = normalizePaymentChannels({
                ...req.body,
                amount: req.body.amount !== undefined ? req.body.amount : (req.body.paid_amount !== undefined && req.body.paid_amount !== '' ? req.body.paid_amount : fallbackAmt)
            });

            const payAmount = norm.totalChannelAmount;
            const whtRate = round2(req.body.wht_rate || 0);
            const whtAmt = round2(req.body.wht_amount || 0);
            if (!(payAmount > 0) && !(whtAmt > 0)) {
                const err = new Error('กรุณาระบุจำนวนเงินที่ชำระให้ถูกต้อง');
                err.statusCode = 400;
                throw err;
            }

            const slipUrl = req.body.slip_url || '';
            const attachmentsJson = req.body.attachments
                ? (typeof req.body.attachments === 'string' ? req.body.attachments : JSON.stringify(req.body.attachments))
                : null;

            const txIds = await postChannelsToBank({
                channels: norm.channels,
                date: dateStr,
                direction: 'EXPENSE',
                refDocType: 'EXPENSE',
                refDocId: expense.id,
                refNumber: expense.doc_number,
                partyName: expense.vendor_name,
                description: `ชำระค่าใช้จ่าย ${expense.doc_number} (${expense.category})`,
                slipUrl,
                createdBy: actorName
            });

            const payRes = await db.runAsync(`
                INSERT INTO expense_payments (
                    expense_id, paid_date, method, bank_account_id, bank_tx_id, bank_name, ref_no,
                    amount, fee_amount, wht_rate, wht_amount, under_over_amount, under_over_reason,
                    channels_json, slip_url, attachments_json, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                expense.id, dateStr, norm.primaryMethod, norm.primaryAccountId, txIds[0] || null,
                norm.primaryBankName || null, norm.primaryRefNo || null,
                payAmount, norm.totalFee, whtRate, whtAmt,
                round2(req.body.under_over_amount || 0), req.body.under_over_reason || null,
                JSON.stringify(norm.channels), slipUrl || null, attachmentsJson, req.body.notes || null
            ]);

            if (slipUrl) {
                await db.runAsync('UPDATE expenses SET slip_url = ? WHERE id = ?', [slipUrl, expense.id]);
            }

            const updated = await recalculateExpensePaymentState(expense.id);
            await recordExpenseStatusLog(
                expense.id,
                'PAYMENT_MADE',
                expense.payment_status,
                updated.payment_status,
                actorId,
                `บันทึกชำระเงิน ฿${payAmount.toLocaleString('th-TH', { minimumFractionDigits: 2 })} (${norm.displayLabel})${whtAmt > 0 ? ` · หัก ณ ที่จ่าย ฿${whtAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}` : ''}`
            );

            return { ...updated, payment_id: payRes.lastID, bank_tx_ids: txIds };
        });

        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ลบรายการชำระเงินค่าใช้จ่าย 1 รายการ (Atomic Transaction — คืนยอดธนาคารและอัปเดตสถานะค่าใช้จ่าย)
router.delete('/:id/payments/:paymentId', async (req, res) => {
    try {
        const actorId = req.user?.id || null;
        const updated = await db.withTransaction(async () => {
            const expRow = await db.getAsync(`SELECT id, doc_number, transaction_date FROM expenses WHERE id = ?${db.lockClause()}`, [req.params.id]);
            const payment = await db.getAsync(
                `SELECT * FROM expense_payments WHERE id = ? AND expense_id = ?${db.lockClause()}`,
                [req.params.paymentId, req.params.id]
            );
            if (!payment) {
                const err = new Error('ไม่พบรายการชำระเงินนี้');
                err.statusCode = 404;
                throw err;
            }
            if (payment.payment_voucher_id) {
                const err = new Error('รายการชำระเงินนี้ถูกจ่ายรวมผ่านใบสำคัญจ่าย (Payment Voucher) ไม่สามารถลบแยกทีละบิลได้ เพื่อป้องกันยอดบัญชีธนาคารคลาดเคลื่อน');
                err.statusCode = 400;
                throw err;
            }
            await assertPeriodOpen(payment.paid_date, 'ลบรายการชำระเงินค่าใช้จ่าย');
            if (expRow) await assertPeriodOpen(expRow.transaction_date, 'ลบรายการชำระเงินค่าใช้จ่าย');

            const channels = safeJsonParse(payment.channels_json, []);
            const reversed = new Set();
            for (const ch of channels) {
                if (ch && ch.bank_tx_id && !reversed.has(ch.bank_tx_id)) {
                    await reverseBankTransaction(ch.bank_tx_id);
                    reversed.add(ch.bank_tx_id);
                }
            }
            if (payment.bank_tx_id && !reversed.has(payment.bank_tx_id)) {
                await reverseBankTransaction(payment.bank_tx_id);
            }

            await db.runAsync('DELETE FROM expense_payments WHERE id = ?', [payment.id]);
            const nextExp = await recalculateExpensePaymentState(req.params.id);
            await recordExpenseStatusLog(req.params.id, 'PAYMENT_DELETED', null, nextExp?.payment_status, actorId, `ลบรายการชำระเงิน #${payment.id}`);
            return nextExp;
        });

        res.json({ message: 'ลบรายการชำระเงินเรียบร้อยแล้ว', expense: updated });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// จัดการสถานะเอกสารค่าใช้จ่ายแบบ FlowAccount (approve / cancel / reset)
router.post('/:id/actions/:action', async (req, res) => {
    try {
        const act = String(req.params.action || '').toLowerCase();
        const actorId = req.user?.id || null;

        const result = await db.withTransaction(async () => {
            const expense = await db.getAsync(`SELECT * FROM expenses WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!expense) {
                const err = new Error('ไม่พบเอกสารค่าใช้จ่ายนี้');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(expense.transaction_date, `ดำเนินการ (${act}) กับค่าใช้จ่าย`);

            let nextStatus = expense.payment_status;
            let logMsg = req.body?.reason || '';

            if (act === 'approve') {
                nextStatus = 'APPROVED';
                logMsg = logMsg || 'อนุมัติเอกสารค่าใช้จ่าย';
            } else if (act === 'cancel') {
                const linkedVoucher = await db.getAsync(
                    `SELECT pv.doc_number FROM payment_voucher_items pvi JOIN payment_vouchers pv ON pv.id = pvi.voucher_id WHERE pvi.expense_id = ? AND pv.status = 'PAID' LIMIT 1`,
                    [expense.id]
                );
                if (linkedVoucher) {
                    const err = new Error(`ไม่สามารถยกเลิกค่าใช้จ่ายที่ชำระรวมผ่านใบสำคัญจ่าย ${linkedVoucher.doc_number} แล้วได้`);
                    err.statusCode = 400;
                    throw err;
                }
                nextStatus = 'CANCELLED';
                logMsg = logMsg || 'ยกเลิกเอกสารค่าใช้จ่าย';
            } else if (act === 'reset') {
                const linkedVoucher = await db.getAsync(
                    `SELECT pv.doc_number FROM payment_voucher_items pvi JOIN payment_vouchers pv ON pv.id = pvi.voucher_id WHERE pvi.expense_id = ? AND pv.status = 'PAID' LIMIT 1`,
                    [expense.id]
                );
                if (linkedVoucher) {
                    const err = new Error(`ไม่สามารถรีเซ็ตค่าใช้จ่ายที่ชำระรวมผ่านใบสำคัญจ่าย ${linkedVoucher.doc_number} แล้วได้`);
                    err.statusCode = 400;
                    throw err;
                }
                // กลับยอดธนาคารและลบรายการจ่ายเงินเดิมทั้งหมดเพื่อไม่ให้เหลือรายการค้าง (Orphan)
                const existingPays = await db.allAsync('SELECT * FROM expense_payments WHERE expense_id = ?', [expense.id]);
                const reversed = new Set();
                for (const p of existingPays) {
                    await assertPeriodOpen(p.paid_date, 'รีเซ็ตสถานะค่าใช้จ่าย');
                    const channels = safeJsonParse(p.channels_json, []);
                    for (const ch of channels) {
                        if (ch && ch.bank_tx_id && !reversed.has(ch.bank_tx_id)) {
                            await reverseBankTransaction(ch.bank_tx_id);
                            reversed.add(ch.bank_tx_id);
                        }
                    }
                    if (p.bank_tx_id && !reversed.has(p.bank_tx_id)) {
                        await reverseBankTransaction(p.bank_tx_id);
                        reversed.add(p.bank_tx_id);
                    }
                }
                if (existingPays.length > 0) {
                    await db.runAsync('DELETE FROM expense_payments WHERE expense_id = ?', [expense.id]);
                }
                nextStatus = 'UNPAID';
                logMsg = logMsg || 'รีเซ็ตสถานะเอกสารค่าใช้จ่าย';
                await db.runAsync('UPDATE expenses SET paid_amount = 0, balance_due = net_total, paid_date = NULL WHERE id = ?', [expense.id]);
            } else {
                const err = new Error(`ไม่รองรับ action: ${act}`);
                err.statusCode = 400;
                throw err;
            }

            await db.runAsync('UPDATE expenses SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextStatus, expense.id]);
            await recordExpenseStatusLog(expense.id, act.toUpperCase(), expense.payment_status, nextStatus, actorId, logMsg);
            const updated = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [expense.id]);
            return { message: logMsg, expense: updated };
        });

        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// บันทึกข้อมูลใบกำกับภาษีที่ได้รับ (Received Tax Invoice Step - ภ.พ.30 / ภ.พ.36)
router.post('/:id/tax-invoice', async (req, res) => {
    try {
        const expense = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        if (!expense) return res.status(404).json({ error: 'ไม่พบเอกสารค่าใช้จ่ายนี้' });

        const {
            tax_invoice_no,
            tax_invoice_date,
            tax_invoice_form,
            tax_invoice_url
        } = req.body;

        if (!tax_invoice_no || !String(tax_invoice_no).trim()) {
            return res.status(400).json({ error: 'กรุณาระบุเลขที่ใบกำกับภาษีที่ได้รับ' });
        }

        const form = ['ภ.พ.30', 'ภ.พ.36'].includes(tax_invoice_form) ? tax_invoice_form : 'ภ.พ.30';
        const invDate = tax_invoice_date || expense.transaction_date || getBangkokDateString();

        await assertPeriodOpen(expense.transaction_date, 'บันทึกใบกำกับภาษีซื้อ');
        await assertPeriodOpen(invDate, 'บันทึกใบกำกับภาษีซื้อ');

        await db.runAsync(`
            UPDATE expenses SET
                tax_invoice_no = ?,
                tax_invoice_date = ?,
                tax_invoice_form = ?,
                tax_invoice_url = COALESCE(NULLIF(?, ''), tax_invoice_url),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [String(tax_invoice_no).trim(), invDate, form, tax_invoice_url || '', req.params.id]);

        const updated = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ออกหนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ) จากรายการค่าใช้จ่ายนี้โดยอัตโนมัติ
router.post('/:id/create-wht', async (req, res) => {
    try {
        const expense = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        if (!expense) return res.status(404).json({ error: 'ไม่พบเอกสารค่าใช้จ่ายนี้' });

        const docDate = expense.paid_date || expense.transaction_date || getBangkokDateString();
        await assertPeriodOpen(docDate, 'ออกหนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ)');

        if (expense.wht_cert_id) {
            const existingCert = await db.getAsync('SELECT * FROM withholding_taxes WHERE id = ?', [expense.wht_cert_id]);
            if (existingCert) return res.json(existingCert);
        }

        const whtRate = Number(expense.wht_rate) || 0;
        if (!(whtRate > 0)) {
            return res.status(400).json({ error: 'เอกสารค่าใช้จ่ายนี้ยังไม่ได้ระบุอัตราหัก ณ ที่จ่าย (WHT)' });
        }

        const payeeTaxId = String(expense.vendor_tax_id || '').replace(/[^0-9]/g, '');
        if (payeeTaxId.length !== 13) {
            return res.status(400).json({ error: 'กรุณาระบุเลขประจำตัวผู้เสียภาษี 13 หลักของผู้จำหน่ายก่อนออก 50 ทวิ' });
        }

        const company = await db.getAsync('SELECT * FROM companies WHERE id = 1')
            || await db.getAsync('SELECT * FROM companies ORDER BY id LIMIT 1');
        if (!company) return res.status(500).json({ error: 'ไม่พบข้อมูลบริษัทผู้จ่ายเงินในระบบ' });

        const payerName = company.branch ? `${company.name} (${company.branch})` : company.name;
        const period = periodOf(docDate);
        const prefix = `WHT-${period}-`;
        const maxRow = await db.getAsync(
            `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) AS mx FROM withholding_taxes WHERE doc_number LIKE ?`,
            [prefix.length + 1, `${prefix}%`]
        );
        const existingMax = (maxRow && maxRow.mx) || 0;
        await db.runAsync(`
            INSERT INTO document_sequences (company_id, doc_type, period, last_no)
            VALUES (1, 'WITHHOLDING_TAX', ?, ?)
            ON CONFLICT(company_id, doc_type, period)
            DO UPDATE SET last_no = MAX(last_no + 1, excluded.last_no), updated_at = CURRENT_TIMESTAMP
        `, [period, existingMax + 1]);
        const seqRow = await db.getAsync(
            `SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = 'WITHHOLDING_TAX' AND period = ?`,
            [period]
        );
        const whtDocNumber = `WHT-${period}-${String(seqRow ? seqRow.last_no : existingMax + 1).padStart(3, '0')}`;

        const baseAmount = expense.vat_type === 'include'
            ? round2(Number(expense.subtotal) - Number(expense.vat_amount))
            : round2(Number(expense.subtotal));
        const taxAmount = round2(baseAmount * whtRate / 100);
        const isJuristic = payeeTaxId.charAt(0) === '0';
        const formType = isJuristic ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3';
        const incomeType = expense.category || 'ค่าบริการและจ้างทำของ';

        const itemsJson = JSON.stringify([{
            row_no: 5,
            income_type: incomeType,
            payment_date: docDate,
            income_amount: baseAmount,
            tax_rate: whtRate,
            tax_amount: taxAmount
        }]);

        const insertRes = await db.runAsync(`
            INSERT INTO withholding_taxes (
                company_id, doc_number, book_number, doc_date, form_type, sequence_no,
                payer_tax_id, payer_name, payer_address,
                payee_type, payee_tax_id, payee_name, payee_address,
                income_type, payment_date, income_amount, tax_rate, tax_amount, tax_condition,
                ref_expense_number, items_json, status
            ) VALUES (
                1, ?, '01', ?, ?, '1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'withheld', ?, ?, 'COMPLETED'
            )
        `, [
            whtDocNumber,
            docDate,
            formType,
            company.tax_id,
            payerName,
            company.address,
            isJuristic ? 'juristic' : 'personal',
            payeeTaxId,
            expense.vendor_name,
            expense.vendor_address || '',
            incomeType,
            docDate,
            baseAmount,
            whtRate,
            taxAmount,
            expense.doc_number,
            itemsJson
        ]);

        const whtId = insertRes.lastID;
        await db.runAsync('UPDATE expenses SET wht_cert_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [whtId, expense.id]);

        const createdCert = await db.getAsync('SELECT * FROM withholding_taxes WHERE id = ?', [whtId]);
        res.status(201).json(createdCert);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// อัปเดตสถานะการชำระเงินค่าใช้จ่าย (PAID / UNPAID / DRAFT)
router.patch('/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        if (!status) return res.status(400).json({ error: 'Status is required' });
        const existing = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        if (!existing) return res.status(404).json({ error: 'Expense not found' });
        await assertPeriodOpen(existing.transaction_date, 'เปลี่ยนสถานะค่าใช้จ่าย');
        await db.runAsync('UPDATE expenses SET payment_status = ? WHERE id = ?', [status, req.params.id]);
        const updated = await db.getAsync('SELECT * FROM expenses WHERE id = ?', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ลบรายการค่าใช้จ่าย (Atomic Transaction + กลับยอดบัญชีธนาคารที่ผูกอยู่)
router.delete('/:id', async (req, res) => {
    try {
        await db.withTransaction(async () => {
            const existing = await db.getAsync(`SELECT * FROM expenses WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!existing) {
                const err = new Error('Expense not found');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(existing.transaction_date, 'ลบรายการค่าใช้จ่าย');

            const linkedVoucher = await db.getAsync(
                `SELECT pv.doc_number FROM payment_voucher_items pvi JOIN payment_vouchers pv ON pv.id = pvi.voucher_id WHERE pvi.expense_id = ? AND pv.status = 'PAID' LIMIT 1`,
                [existing.id]
            );
            if (linkedVoucher) {
                const err = new Error(`ไม่สามารถลบค่าใช้จ่ายที่ชำระรวมผ่านใบสำคัญจ่าย ${linkedVoucher.doc_number} แล้วได้`);
                err.statusCode = 400;
                throw err;
            }

            // กลับยอดธนาคารของรายการชำระเงินที่ผูกกับค่าใช้จ่ายนี้ทั้งหมด
            const existingPays = await db.allAsync('SELECT * FROM expense_payments WHERE expense_id = ?', [existing.id]);
            const reversed = new Set();
            for (const p of existingPays) {
                await assertPeriodOpen(p.paid_date, 'ลบรายการค่าใช้จ่าย');
                const channels = safeJsonParse(p.channels_json, []);
                for (const ch of channels) {
                    if (ch && ch.bank_tx_id && !reversed.has(ch.bank_tx_id)) {
                        await reverseBankTransaction(ch.bank_tx_id);
                        reversed.add(ch.bank_tx_id);
                    }
                }
                if (p.bank_tx_id && !reversed.has(p.bank_tx_id)) {
                    await reverseBankTransaction(p.bank_tx_id);
                    reversed.add(p.bank_tx_id);
                }
            }

            await db.runAsync('DELETE FROM expense_payments WHERE expense_id = ?', [existing.id]);
            await db.runAsync('DELETE FROM expense_items WHERE expense_id = ?', [existing.id]);
            await db.runAsync('DELETE FROM expenses WHERE id = ?', [existing.id]);
            await recordSystemAudit({
                req,
                action: 'DELETE',
                entityType: 'EXPENSE',
                entityId: existing.id,
                entityRef: existing.doc_number,
                summary: `ลบรายการค่าใช้จ่าย ${existing.doc_number} (${existing.vendor_name})`
            });
        });
        res.json({ message: 'Expense deleted successfully' });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

module.exports = router;
