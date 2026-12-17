/**
 * Payment Vouchers / Payment Slips Routes (เตรียมจ่ายเงิน / ใบสำคัญจ่าย — FlowAccount Advance Parity)
 * Endpoint: /api/payment-vouchers
 * รวมหลายรายการค่าใช้จ่ายที่ค้างชำระมาสร้างเป็นใบเตรียมจ่าย 1 ใบ และบันทึกจ่ายเงินครั้งเดียวพร้อมตัดยอดบัญชีธนาคาร
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { getBangkokDateString, getBangkokPeriodYm } = require('../utils/datetime');
const { assertPeriodOpen } = require('../services/accounting-period.service');
const { recordSystemAudit } = require('../services/audit.service');
const {
    round2,
    normalizePaymentChannels,
    postChannelsToBank,
    recalculateExpensePaymentState,
    recordExpenseStatusLog,
    safeJsonParse
} = require('../services/document-payment.service');

const SEQ_DOC_TYPE = 'PAYMENT_VOUCHER';
const DOC_PREFIX = 'PV';

function periodOf(dateStr) {
    return getBangkokPeriodYm(dateStr || new Date());
}

async function getNextPvNumber(dateStr) {
    const period = periodOf(dateStr);
    const prefix = `${DOC_PREFIX}-${period}-`;
    const maxRow = await db.getAsync(
        `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) AS mx FROM payment_vouchers WHERE doc_number LIKE ?`,
        [prefix.length + 1, `${prefix}%`]
    );
    const existingMax = (maxRow && maxRow.mx) || 0;
    await db.runAsync(`
        INSERT INTO document_sequences (company_id, doc_type, period, last_no)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(company_id, doc_type, period)
        DO UPDATE SET last_no = MAX(last_no + 1, excluded.last_no), updated_at = CURRENT_TIMESTAMP
    `, [SEQ_DOC_TYPE, period, existingMax + 1]);
    const row = await db.getAsync(
        `SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = ? AND period = ?`,
        [SEQ_DOC_TYPE, period]
    );
    const nextNo = row ? row.last_no : existingMax + 1;
    return `${DOC_PREFIX}-${period}-${String(nextNo).padStart(4, '0')}`;
}

// พรีวิวเลขที่ใบเตรียมจ่ายถัดไป
router.get('/next-number', async (req, res) => {
    try {
        const period = periodOf(req.query.date);
        const prefix = `${DOC_PREFIX}-${period}-`;
        const maxRow = await db.getAsync(
            `SELECT MAX(CAST(substr(doc_number, ?) AS INTEGER)) AS mx FROM payment_vouchers WHERE doc_number LIKE ?`,
            [prefix.length + 1, `${prefix}%`]
        );
        const seqRow = await db.getAsync(
            `SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = ? AND period = ?`,
            [SEQ_DOC_TYPE, period]
        );
        const nextNo = Math.max((maxRow?.mx || 0), (seqRow?.last_no || 0)) + 1;
        res.json({ doc_number: `${DOC_PREFIX}-${period}-${String(nextNo).padStart(4, '0')}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายการใบเตรียมจ่ายทั้งหมด
router.get('/', async (req, res) => {
    try {
        const { status, search } = req.query;
        const where = [];
        const params = [];
        if (status && status !== 'ALL') {
            where.push('status = ?');
            params.push(status);
        }
        if (search && search.trim()) {
            const q = `%${search.trim()}%`;
            where.push('(doc_number LIKE ? OR vendor_name LIKE ? OR remarks LIKE ?)');
            params.push(q, q, q);
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const rows = await db.allAsync(`SELECT * FROM payment_vouchers ${whereSql} ORDER BY issue_date DESC, id DESC`, params);

        const result = [];
        for (const r of rows) {
            const items = await db.allAsync('SELECT * FROM payment_voucher_items WHERE voucher_id = ?', [r.id]);
            result.push({ ...r, items, item_count: items.length });
        }
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายละเอียดใบเตรียมจ่าย 1 ใบ
router.get('/:id', async (req, res) => {
    try {
        const pv = await db.getAsync('SELECT * FROM payment_vouchers WHERE id = ?', [req.params.id]);
        if (!pv) return res.status(404).json({ error: 'ไม่พบใบเตรียมจ่ายนี้' });
        const items = await db.allAsync(`
            SELECT pvi.*, e.transaction_date, e.due_date, e.category, e.net_total, e.payment_status, e.ref_doc_number
            FROM payment_voucher_items pvi
            LEFT JOIN expenses e ON e.id = pvi.expense_id
            WHERE pvi.voucher_id = ?
            ORDER BY pvi.id ASC
        `, [pv.id]);
        res.json({ ...pv, items, channels: safeJsonParse(pv.channels_json, []) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// สร้างใบเตรียมจ่ายใหม่จากรายการค่าใช้จ่ายหลายรายการ (Atomic Transaction)
router.post('/', async (req, res) => {
    try {
        const {
            issue_date = getBangkokDateString(),
            pay_before_date = null,
            expense_ids = [],
            remarks = ''
        } = req.body;

        if (!Array.isArray(expense_ids) || expense_ids.length === 0) {
            return res.status(400).json({ error: 'กรุณาเลือกรายการค่าใช้จ่ายอย่างน้อย 1 รายการ' });
        }

        await assertPeriodOpen(issue_date, 'สร้างใบเตรียมจ่าย');

        const actorId = req.user?.id || null;
        const result = await db.withTransaction(async () => {
            const placeholders = expense_ids.map(() => '?').join(',');
            const expenses = await db.allAsync(`SELECT * FROM expenses WHERE id IN (${placeholders}) ORDER BY transaction_date ASC`, expense_ids);
            if (expenses.length === 0) {
                const err = new Error('ไม่พบรายการค่าใช้จ่ายที่เลือก');
                err.statusCode = 404;
                throw err;
            }
            const invalidExp = expenses.find(e => ['PAID', 'CANCELLED', 'DRAFT'].includes(String(e.payment_status || '').toUpperCase()));
            if (invalidExp) {
                const err = new Error(`ค่าใช้จ่าย ${invalidExp.doc_number} อยู่ในสถานะ ${invalidExp.payment_status} ไม่สามารถนำมารวมสร้างใบเตรียมจ่ายซ้ำได้`);
                err.statusCode = 400;
                throw err;
            }

            const first = expenses[0];
            const totalAmount = round2(expenses.reduce((s, e) => s + (Number(e.balance_due) > 0 ? Number(e.balance_due) : Number(e.net_total) || 0), 0));
            const totalWht = round2(expenses.reduce((s, e) => s + (Number(e.wht_amount) || 0), 0));
            const netPay = round2(totalAmount);
            const docNumber = await getNextPvNumber(issue_date);

            const ins = await db.runAsync(`
                INSERT INTO payment_vouchers (
                    company_id, doc_number, issue_date, pay_before_date,
                    vendor_name, vendor_tax_id, vendor_branch, vendor_address,
                    total_amount, wht_amount, net_pay_amount, paid_amount, status, remarks
                ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'WAITING', ?)
            `, [
                docNumber, issue_date, pay_before_date || issue_date,
                first.vendor_name, first.vendor_tax_id || '', first.vendor_branch || 'สำนักงานใหญ่', first.vendor_address || '',
                totalAmount, totalWht, netPay, remarks || `เตรียมจ่ายค่าใช้จ่าย ${expenses.length} รายการ`
            ]);

            const voucherId = ins.lastID;
            for (const e of expenses) {
                const amt = Number(e.balance_due) > 0 ? round2(e.balance_due) : round2(e.net_total);
                await db.runAsync(`
                    INSERT INTO payment_voucher_items (voucher_id, expense_id, expense_doc_number, pay_amount, wht_amount)
                    VALUES (?, ?, ?, ?, ?)
                `, [voucherId, e.id, e.doc_number, amt, round2(e.wht_amount || 0)]);
                await recordExpenseStatusLog(e.id, 'ADDED_TO_PV', e.payment_status, e.payment_status, actorId, `รวมเข้าใบเตรียมจ่าย ${docNumber}`);
            }

            const created = await db.getAsync('SELECT * FROM payment_vouchers WHERE id = ?', [voucherId]);
            const items = await db.allAsync('SELECT * FROM payment_voucher_items WHERE voucher_id = ?', [voucherId]);
            return { docNumber, voucher: { ...created, items } };
        });

        res.status(201).json({ message: `สร้างใบเตรียมจ่าย ${result.docNumber} สำเร็จ`, voucher: result.voucher });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// บันทึกจ่ายเงินใบเตรียมจ่ายทั้งชุด -> ปิดยอดค่าใช้จ่ายทุกใบ + ตัดยอดบัญชีธนาคารครั้งเดียว (Atomic Transaction)
router.post('/:id/pay', async (req, res) => {
    try {
        const paidDate = req.body.paid_date || getBangkokDateString();
        const actorName = req.user?.name || req.user?.username || 'Admin';
        const actorId = req.user?.id || null;

        await assertPeriodOpen(paidDate, 'บันทึกจ่ายเงินตามใบสำคัญจ่าย');

        const result = await db.withTransaction(async () => {
            const pv = await db.getAsync(`SELECT * FROM payment_vouchers WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!pv) {
                const err = new Error('ไม่พบใบเตรียมจ่ายนี้');
                err.statusCode = 404;
                throw err;
            }
            if (pv.status === 'CANCELLED') {
                const err = new Error('ใบเตรียมจ่ายนี้ถูกยกเลิกแล้ว');
                err.statusCode = 400;
                throw err;
            }
            if (pv.status === 'PAID') {
                const err = new Error('ใบเตรียมจ่ายนี้ถูกชำระเงินไปแล้ว ไม่สามารถจ่ายซ้ำได้');
                err.statusCode = 400;
                throw err;
            }

            const norm = normalizePaymentChannels({
                ...req.body,
                amount: req.body.amount !== undefined ? req.body.amount : pv.net_pay_amount
            });
            if (!(norm.totalChannelAmount > 0)) {
                const err = new Error('กรุณาระบุจำนวนเงินที่จ่ายให้ถูกต้อง');
                err.statusCode = 400;
                throw err;
            }

            const slipUrl = req.body.slip_url || '';
            const txIds = await postChannelsToBank({
                channels: norm.channels,
                date: paidDate,
                direction: 'EXPENSE',
                refDocType: 'PAYMENT_VOUCHER',
                refDocId: pv.id,
                refNumber: pv.doc_number,
                partyName: pv.vendor_name,
                description: `จ่ายเงินตามใบสำคัญจ่าย ${pv.doc_number}`,
                slipUrl,
                createdBy: actorName
            });

            await db.runAsync(`
                UPDATE payment_vouchers
                SET status = 'PAID', paid_amount = ?, payment_method = ?, bank_account_id = ?,
                    paid_date = ?, payment_ref = ?, channels_json = ?, slip_url = COALESCE(NULLIF(?, ''), slip_url),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [
                norm.totalChannelAmount, norm.displayLabel, norm.primaryAccountId,
                paidDate, norm.primaryRefNo, JSON.stringify(norm.channels), slipUrl, pv.id
            ]);

            const items = await db.allAsync('SELECT * FROM payment_voucher_items WHERE voucher_id = ?', [pv.id]);
            for (const it of items) {
                await db.runAsync(`
                    INSERT INTO expense_payments (
                        expense_id, payment_voucher_id, paid_date, method, bank_account_id, bank_tx_id,
                        bank_name, ref_no, amount, wht_amount, channels_json, slip_url, notes
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    it.expense_id, pv.id, paidDate, norm.primaryMethod, norm.primaryAccountId, txIds[0] || null,
                    norm.primaryBankName || null, pv.doc_number, round2(it.pay_amount), round2(it.wht_amount || 0),
                    JSON.stringify(norm.channels), slipUrl || null, `จ่ายรวมผ่านใบสำคัญจ่าย ${pv.doc_number}`
                ]);
                const updatedExp = await recalculateExpensePaymentState(it.expense_id);
                await recordExpenseStatusLog(it.expense_id, 'PAID_VIA_PV', null, updatedExp?.payment_status || 'PAID', actorId, `ชำระเงินผ่านใบสำคัญจ่าย ${pv.doc_number}`);
            }

            const updatedPv = await db.getAsync('SELECT * FROM payment_vouchers WHERE id = ?', [pv.id]);
            return { docNumber: pv.doc_number, itemCount: items.length, voucher: updatedPv, bank_tx_ids: txIds };
        });

        await recordSystemAudit({
            req,
            action: 'VOUCHER_PAID',
            entityType: 'PAYMENT_VOUCHER',
            entityId: result.voucher?.id,
            entityRef: result.docNumber,
            summary: `บันทึกจ่ายเงินตามใบสำคัญจ่าย ${result.docNumber} (${result.itemCount} รายการ)`
        });

        res.json({
            message: `บันทึกการจ่ายเงิน ${result.docNumber} และปิดยอดค่าใช้จ่าย ${result.itemCount} รายการเรียบร้อย`,
            voucher: result.voucher,
            bank_tx_ids: result.bank_tx_ids
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ยกเลิกใบเตรียมจ่าย
router.post('/:id/cancel', async (req, res) => {
    try {
        const pv = await db.getAsync('SELECT * FROM payment_vouchers WHERE id = ?', [req.params.id]);
        if (!pv) return res.status(404).json({ error: 'ไม่พบใบเตรียมจ่ายนี้' });
        await assertPeriodOpen(pv.issue_date, 'ยกเลิกใบเตรียมจ่าย');
        if (pv.status === 'PAID') {
            return res.status(400).json({ error: 'ไม่สามารถยกเลิกใบเตรียมจ่ายที่ชำระเงินแล้วได้' });
        }
        await db.runAsync("UPDATE payment_vouchers SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [pv.id]);
        res.json({ message: `ยกเลิกใบเตรียมจ่าย ${pv.doc_number} เรียบร้อยแล้ว` });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ลบใบเตรียมจ่าย (Atomic Transaction + ห้ามลบใบที่จ่ายเงินแล้ว)
router.delete('/:id', async (req, res) => {
    try {
        await db.withTransaction(async () => {
            const pv = await db.getAsync(`SELECT * FROM payment_vouchers WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!pv) {
                const err = new Error('ไม่พบใบเตรียมจ่ายนี้');
                err.statusCode = 404;
                throw err;
            }
            await assertPeriodOpen(pv.issue_date, 'ลบใบเตรียมจ่าย');
            if (pv.status === 'PAID') {
                const err = new Error('ไม่สามารถลบใบเตรียมจ่ายที่ชำระเงินแล้วได้');
                err.statusCode = 400;
                throw err;
            }
            await db.runAsync('DELETE FROM payment_voucher_items WHERE voucher_id = ?', [pv.id]);
            await db.runAsync('DELETE FROM payment_vouchers WHERE id = ?', [pv.id]);
        });
        res.json({ message: 'ลบใบเตรียมจ่ายเรียบร้อยแล้ว' });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

module.exports = router;
