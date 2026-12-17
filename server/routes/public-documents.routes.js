/**
 * Public Document Share & Customer Approval Routes + Internal Share/Send Helpers
 * - Public: GET /api/public/documents/:token (view), POST /api/public/documents/:token/approve (customer approves QT)
 * - Public: GET /api/public/unsubscribe?email=...&token=... (PDPA Unsubscribe)
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../config/db');
const { recordStatusLog, recordSystemAudit } = require('../services/audit.service');
const { assertPeriodOpen } = require('../services/accounting-period.service');
const { getNextDocNumber } = require('../models/sequences');
const { getLineConfig, pushLineMessage } = require('../services/line.service');
const {
    verifyUnsubscribeToken,
    unsubscribeEmail,
    getUnsubscribeConfirmHtml
} = require('../services/email-queue.service');

function sha256Hex(raw) {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

async function resolveValidShare(rawToken) {
    const clean = String(rawToken || '').trim();
    if (!clean || clean.length < 16) return null;

    const hash = sha256Hex(clean);
    const share = await db.getAsync(
        'SELECT * FROM document_share_links WHERE token_hash = ?',
        [hash]
    );
    if (!share) return null;
    if (share.revoked_at) return { ...share, invalidReason: 'revoked' };
    const exp = share.expires_at ? new Date(share.expires_at).getTime() : 0;
    if (!exp || Number.isNaN(exp) || exp < Date.now()) {
        return { ...share, invalidReason: 'expired' };
    }
    return share;
}

// 1. ลูกค้าเปิดดูเอกสารออนไลน์ด้วย Token (ไม่ต้อง Login)
router.get('/documents/:token', async (req, res) => {
    try {
        const share = await resolveValidShare(req.params.token);
        if (!share) return res.status(404).json({ error: 'ไม่พบลิงก์เอกสารนี้' });
        if (share.invalidReason === 'revoked') return res.status(410).json({ error: 'ลิงก์เอกสารนี้ถูกยกเลิกแล้ว' });
        if (share.invalidReason === 'expired') return res.status(410).json({ error: 'ลิงก์เอกสารนี้หมดอายุแล้ว กรุณาขอลิงก์ใหม่จากผู้ขาย' });

        const doc = await db.getAsync(`
            SELECT id, doc_type, doc_number, issue_date, due_date, valid_until, ref_doc_number,
                   customer_name, customer_tax_id, customer_branch, customer_address, customer_phone, customer_contact,
                   salesperson, subtotal, discount_type, discount_value, discount_amount,
                   vat_type, vat_amount, wht_rate, wht_amount, grand_total, paid_amount, balance_due,
                   status, credit_terms, remarks, terms, project_name, currency
            FROM documents
            WHERE id = ?
        `, [share.document_id]);

        if (!doc) return res.status(404).json({ error: 'ไม่พบข้อมูลเอกสาร' });

        const items = await db.allAsync(`
            SELECT row_order, item_name, description, quantity, unit, unit_price, total_amount
            FROM document_items
            WHERE document_id = ?
            ORDER BY row_order ASC, id ASC
        `, [doc.id]);

        const company = await db.getAsync(`
            SELECT name, name_en, logo_url, tax_id, branch, address, phone, email, website
            FROM companies
            ORDER BY id LIMIT 1
        `);

        await db.runAsync(
            'UPDATE document_share_links SET view_count = COALESCE(view_count, 0) + 1, last_viewed_at = CURRENT_TIMESTAMP WHERE id = ?',
            [share.id]
        );

        const canApprove = doc.doc_type === 'QUOTATION' && ['WAITING_APPROVAL', 'ISSUED'].includes(doc.status);

        res.json({
            company: company || {},
            document: doc,
            items: items || [],
            share: {
                expires_at: share.expires_at,
                view_count: (Number(share.view_count) || 0) + 1,
                customer_approved_at: share.customer_approved_at,
                customer_approver_name: share.customer_approver_name,
                can_approve: canApprove
            }
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// 2. ลูกค้ากดอนุมัติใบเสนอราคา (Quotation) ออนไลน์ผ่านลิงก์แชร์
router.post('/documents/:token/approve', async (req, res) => {
    try {
        const share = await resolveValidShare(req.params.token);
        if (!share || share.invalidReason) {
            return res.status(410).json({ error: 'ลิงก์เอกสารไม่ถูกต้องหรือหมดอายุแล้ว' });
        }

        const approverName = String(req.body?.approver_name || req.body?.name || '').trim();
        const note = String(req.body?.note || '').trim();
        if (!approverName) {
            return res.status(400).json({ error: 'กรุณาระบุชื่อผู้อนุมัติ' });
        }

        const result = await db.withTransaction(async () => {
            const doc = await db.getAsync(`SELECT * FROM documents WHERE id = ?${db.lockClause()}`, [share.document_id]);
            if (!doc) {
                const err = new Error('ไม่พบเอกสาร');
                err.statusCode = 404;
                throw err;
            }
            if (doc.doc_type !== 'QUOTATION') {
                const err = new Error('การอนุมัติออนไลน์รองรับเฉพาะใบเสนอราคา (Quotation) เท่านั้น');
                err.statusCode = 400;
                throw err;
            }
            if (doc.status === 'APPROVED' || doc.status === 'COMPLETED') {
                return { alreadyApproved: true, doc };
            }
            if (doc.status === 'DRAFT') {
                const err = new Error('ใบเสนอราคายังอยู่ในสถานะฉบับร่าง กรุณารอให้ผู้ขายส่งเอกสารจริงก่อนอนุมัติ');
                err.statusCode = 400;
                throw err;
            }
            if (doc.status === 'CANCELLED' || doc.status === 'REJECTED') {
                const err = new Error('ใบเสนอราคานี้ถูกยกเลิกแล้ว ไม่สามารถอนุมัติได้');
                err.statusCode = 400;
                throw err;
            }

            await assertPeriodOpen(doc.issue_date, 'ลูกค้าอนุมัติใบเสนอราคาออนไลน์');

            let docNumber = doc.doc_number;
            if (!docNumber) {
                docNumber = await getNextDocNumber(doc.company_id || 1, doc.doc_type, doc.issue_date);
                await db.runAsync('UPDATE documents SET doc_number = ? WHERE id = ?', [docNumber, doc.id]);
            }

            await db.runAsync(
                "UPDATE documents SET status = 'APPROVED', approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [doc.id]
            );
            await db.runAsync(
                'UPDATE document_share_links SET customer_approved_at = CURRENT_TIMESTAMP, customer_approver_name = ? WHERE id = ?',
                [approverName, share.id]
            );
            await recordStatusLog(
                doc.id,
                'CUSTOMER_APPROVED',
                doc.status,
                'APPROVED',
                null,
                `ลูกค้าอนุมัติผ่านลิงก์ออนไลน์โดย ${approverName}${note ? ` (${note})` : ''}`
            );
            return { alreadyApproved: false, doc: { ...doc, doc_number: docNumber } };
        });

        const doc = result.doc;
        if (result.alreadyApproved) {
            return res.json({ success: true, alreadyApproved: true, message: 'ใบเสนอราคานี้ได้รับการอนุมัติแล้ว', status: doc.status });
        }

        await recordSystemAudit({
            req,
            user: { id: null, name: `${approverName} (Customer)`, role: 'CUSTOMER' },
            action: 'CUSTOMER_APPROVED',
            entityType: 'DOCUMENT',
            entityId: doc.id,
            entityRef: doc.doc_number || `QT-${doc.id}`,
            summary: `ลูกค้า "${approverName}" กดอนุมัติใบเสนอราคา ${doc.doc_number || doc.id} ผ่านลิงก์ออนไลน์`
        });

        // แจ้งเตือนเข้า LINE Admin หากตั้งค่าไว้
        const lineCfg = getLineConfig();
        if (lineCfg.configured && lineCfg.hasAdminTarget) {
            pushLineMessage(lineCfg.adminUserId, [{
                type: 'text',
                text: `[อนุมัติใบเสนอราคาออนไลน์]\nเลขที่: ${doc.doc_number || doc.id}\nลูกค้า: ${doc.customer_name}\nผู้อนุมัติ: ${approverName}\nยอดรวม: ฿${Number(doc.grand_total || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
            }]).catch(() => {});
        }

        res.json({
            success: true,
            message: `อนุมัติใบเสนอราคา ${doc.doc_number || ''} เรียบร้อยแล้ว ขอบคุณครับ`,
            status: 'APPROVED',
            approver_name: approverName
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// 3. ลิงก์ยกเลิกรับอีเมลแคมเปญตาม PDPA (Public HMAC-Verified)
router.get('/unsubscribe', async (req, res) => {
    try {
        const email = String(req.query.email || '').trim().toLowerCase();
        const token = String(req.query.token || '').trim();
        if (!verifyUnsubscribeToken(email, token)) {
            return res.status(400).send(getUnsubscribeConfirmHtml(email, false));
        }
        await unsubscribeEmail(email, 'pdpa_link');
        return res.status(200).send(getUnsubscribeConfirmHtml(email, true));
    } catch (err) {
        return res.status(500).send(getUnsubscribeConfirmHtml('', false));
    }
});

module.exports = router;
