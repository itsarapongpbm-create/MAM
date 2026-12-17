/**
 * Accounting & Thai Tax Reports Routes (ADMIN + ACCOUNTANT ONLY)
 * Endpoint: /api/reports
 * - ภ.พ.30 (รายงานภาษีขาย & ภาษีซื้อ + Export CSV)
 * - ภ.ง.ด.3 / ภ.ง.ด.53 (สรุปหัก ณ ที่จ่ายรายเดือน + Export RD Prep Pipe-Delimited .txt & CSV)
 * - งบกำไรขาดทุนเบื้องต้น (P&L ก่อน VAT: รายได้หัก CN + COGS + ค่าใช้จ่ายแยกหมวด)
 * - รายงานอายุลูกหนี้ / เจ้าหนี้ (AR / AP Aging + Export CSV)
 * - ระบบปิดงวดบัญชี (Accounting Period Lock/Unlock)
 * - ศูนย์รวมประวัติการทำงาน (Centralized System Audit Logs)
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { requireRole } = require('../middleware/auth.middleware');
const {
    getBangkokDateString,
    getBangkokYearMonth,
    getBangkokYear
} = require('../utils/datetime');
const {
    lockPeriod,
    unlockPeriod,
    listPeriods
} = require('../services/accounting-period.service');
const { listSystemAuditLogs } = require('../services/audit.service');
const { getDetailedHealth, runWatchdogCheck } = require('../services/ops-watchdog.service');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function csvEscape(val) {
    const s = String(val ?? '');
    if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

function buildCsv(headers, rows) {
    const lines = [headers.map(csvEscape).join(',')];
    for (const r of rows) {
        lines.push(r.map(csvEscape).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
}

function resolveDateRange(query = {}) {
    const { month, year, from, to } = query;
    if (from && to) {
        return { from: String(from).trim(), to: String(to).trim(), label: `${from} ถึง ${to}`, month: null };
    }
    if (year && /^\d{4}$/.test(String(year).trim())) {
        const y = String(year).trim();
        return { from: `${y}-01-01`, to: `${y}-12-31`, label: `ปี ${y}`, month: null };
    }
    const ym = (month && /^\d{4}-\d{2}$/.test(String(month).trim()))
        ? String(month).trim()
        : getBangkokYearMonth();
    const [yStr, mStr] = ym.split('-');
    const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
    return {
        from: `${ym}-01`,
        to: `${ym}-${String(lastDay).padStart(2, '0')}`,
        label: ym,
        month: ym
    };
}

function calcDocExVat(d) {
    const grand = Number(d.grand_total) || 0;
    const vat = Number(d.vat_amount) || 0;
    if (grand > 0) return round2(grand - vat);
    return round2(Math.max(0, (Number(d.subtotal) || 0) - (Number(d.discount_amount) || 0)));
}

function calcExpExVat(e) {
    const sub = Number(e.subtotal) || 0;
    const vat = Number(e.vat_amount) || 0;
    if (e.vat_type === 'include') return round2(sub - vat);
    if (sub > 0) return round2(sub);
    return round2((Number(e.net_total) || 0) + (Number(e.wht_amount) || 0) - vat);
}

function formatThaiBeDate(isoDate) {
    if (!isoDate) return '';
    const m = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(isoDate);
    const beYear = Number(m[1]) + 543;
    return `${m[3]}/${m[2]}/${beYear}`;
}

function normalizeBranchCode(branch) {
    const s = String(branch || '').trim();
    if (!s || s.includes('สำนักงานใหญ่') || s.toUpperCase() === 'HQ' || s === '0') return '00000';
    const digits = s.replace(/\D/g, '');
    return digits ? digits.padStart(5, '0').slice(-5) : '00000';
}

function mapWhtConditionCode(cond) {
    switch (String(cond || 'withheld').toLowerCase()) {
        case 'withheld': return '1';
        case 'always': return '2';
        case 'once': return '3';
        default: return '4';
    }
}

async function computeVatReport(query) {
    const range = resolveDateRange(query);

    // 1. ภาษีขาย (Output VAT): TAX_INVOICE, CASH_SALE, DEBIT_NOTE (+), CREDIT_NOTE (-), และ RECEIPT ที่เป็นใบกำกับภาษี (ไม่ซ้ำกับ INV)
    const salesDocs = await db.allAsync(`
        SELECT id, doc_type, doc_number, issue_date, ref_doc_number,
               customer_name, customer_tax_id, customer_branch,
               subtotal, discount_amount, vat_type, vat_amount, grand_total, status, is_tax_invoice
        FROM documents
        WHERE issue_date >= ? AND issue_date <= ?
          AND doc_number IS NOT NULL
          AND (
              (doc_type IN ('TAX_INVOICE', 'CASH_SALE', 'DEBIT_NOTE') AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'COMPLETED'))
              OR
              (doc_type = 'CREDIT_NOTE' AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'REFUNDED', 'COMPLETED'))
              OR
              (doc_type = 'RECEIPT' AND COALESCE(is_tax_invoice, 0) = 1 AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'COMPLETED')
               AND (ref_doc_number IS NULL OR (ref_doc_number NOT LIKE 'INV%' AND ref_doc_number NOT IN (SELECT doc_number FROM documents WHERE doc_type = 'TAX_INVOICE' AND doc_number IS NOT NULL))))
          )
        ORDER BY issue_date ASC, doc_number ASC
    `, [range.from, range.to]);

    const outputItems = (salesDocs || []).map(d => {
        const sign = d.doc_type === 'CREDIT_NOTE' ? -1 : 1;
        const base = round2(calcDocExVat(d) * sign);
        const vat = round2((Number(d.vat_amount) || 0) * sign);
        const total = round2(base + vat);
        return {
            id: d.id,
            doc_type: d.doc_type,
            doc_number: d.doc_number,
            issue_date: d.issue_date,
            ref_doc_number: d.ref_doc_number || '',
            party_name: d.customer_name || '',
            tax_id: d.customer_tax_id || '',
            branch: d.customer_branch || 'สำนักงานใหญ่',
            base_amount: base,
            vat_amount: vat,
            grand_total: total,
            status: d.status
        };
    });

    // 2. ภาษีซื้อ (Input VAT): expenses ที่มี vat_amount > 0 และไม่ร่าง/ไม่ยกเลิก
    const purchaseRows = await db.allAsync(`
        SELECT id, doc_number, transaction_date, tax_invoice_no, tax_invoice_date, tax_invoice_form,
               vendor_name, vendor_tax_id, vendor_branch, category,
               subtotal, vat_type, vat_amount, wht_amount, net_total, payment_status
        FROM expenses
        WHERE COALESCE(NULLIF(tax_invoice_date, ''), transaction_date) >= ?
          AND COALESCE(NULLIF(tax_invoice_date, ''), transaction_date) <= ?
          AND payment_status NOT IN ('DRAFT', 'CANCELLED')
          AND COALESCE(vat_amount, 0) > 0
          AND (tax_invoice_form IS NULL OR tax_invoice_form = '' OR tax_invoice_form = 'ภ.พ.30')
        ORDER BY COALESCE(NULLIF(tax_invoice_date, ''), transaction_date) ASC, doc_number ASC
    `, [range.from, range.to]);

    const inputItems = (purchaseRows || []).map(e => {
        const base = calcExpExVat(e);
        const vat = round2(Number(e.vat_amount) || 0);
        return {
            id: e.id,
            doc_number: e.doc_number,
            tax_invoice_no: e.tax_invoice_no || e.doc_number,
            tax_invoice_date: e.tax_invoice_date || e.transaction_date,
            party_name: e.vendor_name || '',
            tax_id: e.vendor_tax_id || '',
            branch: e.vendor_branch || 'สำนักงานใหญ่',
            category: e.category || '',
            base_amount: base,
            vat_amount: vat,
            grand_total: round2(base + vat),
            status: e.payment_status
        };
    });

    const outputBase = round2(outputItems.reduce((s, r) => s + r.base_amount, 0));
    const outputVat = round2(outputItems.reduce((s, r) => s + r.vat_amount, 0));
    const inputBase = round2(inputItems.reduce((s, r) => s + r.base_amount, 0));
    const inputVat = round2(inputItems.reduce((s, r) => s + r.vat_amount, 0));
    const netVat = round2(outputVat - inputVat);

    return {
        range,
        summary: {
            outputCount: outputItems.length,
            outputBase,
            outputVat,
            inputCount: inputItems.length,
            inputBase,
            inputVat,
            netVat,
            vatPayable: netVat > 0 ? netVat : 0,
            vatRefundable: netVat < 0 ? round2(Math.abs(netVat)) : 0
        },
        outputItems,
        inputItems
    };
}

// ============================================================================
// 1. รายงานภาษีมูลค่าเพิ่ม (ภ.พ.30: ภาษีขาย + ภาษีซื้อ)
// ============================================================================
router.get('/vat', async (req, res) => {
    try {
        const report = await computeVatReport(req.query);
        const company = await db.getAsync('SELECT name, tax_id, branch, address FROM companies ORDER BY id LIMIT 1');
        res.json({ company: company || {}, ...report });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/vat/export', async (req, res) => {
    try {
        const side = String(req.query.side || 'all').toLowerCase();
        const report = await computeVatReport(req.query);
        const headers = ['ประเภท', 'วันที่เอกสาร/ใบกำกับ', 'เลขที่เอกสาร', 'เลขที่ใบกำกับภาษี', 'ชื่อคู่ค้า', 'เลขประจำตัวผู้เสียภาษี', 'สาขา', 'มูลค่าก่อนภาษี', 'ภาษีมูลค่าเพิ่ม (7%)', 'ยอดรวม'];
        const rows = [];

        if (side === 'all' || side === 'sales') {
            for (const r of report.outputItems) {
                rows.push(['ภาษีขาย (' + r.doc_type + ')', r.issue_date, r.doc_number, r.doc_number, r.party_name, r.tax_id, r.branch, r.base_amount.toFixed(2), r.vat_amount.toFixed(2), r.grand_total.toFixed(2)]);
            }
        }
        if (side === 'all' || side === 'purchase') {
            for (const r of report.inputItems) {
                rows.push(['ภาษีซื้อ', r.tax_invoice_date, r.doc_number, r.tax_invoice_no, r.party_name, r.tax_id, r.branch, r.base_amount.toFixed(2), r.vat_amount.toFixed(2), r.grand_total.toFixed(2)]);
            }
        }

        const csv = buildCsv(headers, rows);
        const filename = `pp30-${side}-${report.range.month || report.range.from}.csv`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 2. สรุปภาษีหัก ณ ที่จ่ายรายเดือน (ภ.ง.ด.3 / ภ.ง.ด.53) + Export RD Prep
// ============================================================================
async function computeWhtReport(query) {
    const range = resolveDateRange(query);
    const formType = String(query.form_type || 'ALL').trim();

    let sql = `
        SELECT *
        FROM withholding_taxes
        WHERE COALESCE(NULLIF(payment_date, ''), doc_date) >= ?
          AND COALESCE(NULLIF(payment_date, ''), doc_date) <= ?
          AND status NOT IN ('DRAFT', 'CANCELLED')
    `;
    const params = [range.from, range.to];

    if (formType && formType !== 'ALL') {
        sql += ' AND form_type = ?';
        params.push(formType);
    }
    sql += " ORDER BY COALESCE(NULLIF(payment_date, ''), doc_date) ASC, doc_number ASC";

    const items = await db.allAsync(sql, params);
    const byFormMap = new Map();
    let totalIncome = 0;
    let totalTax = 0;

    for (const r of (items || [])) {
        const ft = r.form_type || 'ภ.ง.ด.53';
        const inc = round2(r.income_amount);
        const tax = round2(r.tax_amount);
        totalIncome = round2(totalIncome + inc);
        totalTax = round2(totalTax + tax);

        if (!byFormMap.has(ft)) {
            byFormMap.set(ft, { form_type: ft, count: 0, income_amount: 0, tax_amount: 0 });
        }
        const agg = byFormMap.get(ft);
        agg.count += 1;
        agg.income_amount = round2(agg.income_amount + inc);
        agg.tax_amount = round2(agg.tax_amount + tax);
    }

    return {
        range,
        form_type: formType,
        summary: {
            totalCount: (items || []).length,
            totalIncome,
            totalTax,
            byForm: Array.from(byFormMap.values())
        },
        items: items || []
    };
}

router.get('/wht', async (req, res) => {
    try {
        const report = await computeWhtReport(req.query);
        res.json(report);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/wht/export', async (req, res) => {
    try {
        const format = String(req.query.format || 'csv').toLowerCase();
        const report = await computeWhtReport(req.query);
        const periodTag = report.range.month || report.range.from;

        if (format === 'rdprep') {
            // รูปแบบไฟล์ Text คั่นด้วย Pipe (|) สำหรับนำเข้าโปรแกรม RD Prep (ภ.ง.ด.3 / ภ.ง.ด.53)
            // ลำดับ|เลขผู้เสียภาษี13หลัก|สาขา5หลัก|คำนำหน้า|ชื่อผู้ถูกหัก|ที่อยู่|วันที่จ่าย(DD/MM/พ.ศ.)|ประเภทเงินได้|อัตราภาษี|ยอดเงินได้|ยอดภาษีที่หัก|เงื่อนไข(1=หักณที่จ่าย)
            const lines = report.items.map((r, idx) => {
                const taxId = String(r.payee_tax_id || '').replace(/\D/g, '').padEnd(13, '0').slice(0, 13);
                const branch = '00000';
                const prefix = r.payee_type === 'individual' ? '' : '';
                const cleanName = String(r.payee_name || '').replace(/\|/g, ' ').trim();
                const cleanAddr = String(r.payee_address || '').replace(/[\r\n|]+/g, ' ').trim();
                const payDateBe = formatThaiBeDate(r.payment_date || r.doc_date);
                const incomeType = String(r.income_type || 'ค่าบริการ').replace(/\|/g, ' ').trim();
                const rate = Number(r.tax_rate || 0).toFixed(2);
                const incAmt = round2(r.income_amount).toFixed(2);
                const taxAmt = round2(r.tax_amount).toFixed(2);
                const condCode = mapWhtConditionCode(r.tax_condition);
                return [idx + 1, taxId, branch, prefix, cleanName, cleanAddr, payDateBe, incomeType, rate, incAmt, taxAmt, condCode].join('|');
            });

            const filename = `rdprep-${report.form_type === 'ALL' ? 'all' : report.form_type.replace(/[^a-zA-Z0-9]/g, '') || 'wht'}-${periodTag}.txt`;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            return res.send(lines.join('\r\n'));
        }

        const headers = ['เลขที่หนังสือรับรอง', 'แบบฟอร์ม', 'วันที่จ่ายเงิน', 'ผู้ถูกหักภาษี', 'เลขประจำตัวผู้เสียภาษี', 'ประเภทเงินได้', 'ยอดเงินได้', 'อัตรา (%)', 'ภาษีที่หักนำส่ง', 'เงื่อนไข', 'อ้างอิงค่าใช้จ่าย'];
        const rows = report.items.map(r => [
            r.doc_number,
            r.form_type,
            r.payment_date || r.doc_date,
            r.payee_name,
            r.payee_tax_id,
            r.income_type,
            round2(r.income_amount).toFixed(2),
            Number(r.tax_rate || 0).toFixed(2),
            round2(r.tax_amount).toFixed(2),
            r.tax_condition || 'withheld',
            r.ref_expense_number || ''
        ]);

        const csv = buildCsv(headers, rows);
        const filename = `wht-summary-${periodTag}.csv`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 3. งบกำไรขาดทุนเบื้องต้น (P&L ก่อน VAT: รายได้หัก CN + COGS + ค่าใช้จ่าย)
// ============================================================================
router.get('/pnl', async (req, res) => {
    try {
        const range = resolveDateRange(req.query);

        const docs = await db.allAsync(`
            SELECT doc_type, issue_date, subtotal, discount_amount, vat_amount, grand_total, ref_doc_number
            FROM documents
            WHERE issue_date >= ? AND issue_date <= ?
              AND (
                  (doc_type IN ('TAX_INVOICE', 'CASH_SALE', 'DEBIT_NOTE') AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'COMPLETED'))
                  OR
                  (doc_type = 'CREDIT_NOTE' AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'REFUNDED', 'COMPLETED'))
                  OR
                  (doc_type = 'RECEIPT' AND status IN ('ISSUED', 'PARTIAL_PAID', 'PAID', 'COMPLETED') AND (ref_doc_number IS NULL OR (ref_doc_number NOT LIKE 'INV%' AND ref_doc_number NOT IN (SELECT doc_number FROM documents WHERE doc_type = 'TAX_INVOICE' AND doc_number IS NOT NULL))))
              )
        `, [range.from, range.to]);

        let grossSales = 0;
        let debitNotes = 0;
        let creditNotes = 0;
        for (const d of (docs || [])) {
            const base = calcDocExVat(d);
            if (d.doc_type === 'CREDIT_NOTE') creditNotes = round2(creditNotes + base);
            else if (d.doc_type === 'DEBIT_NOTE') debitNotes = round2(debitNotes + base);
            else grossSales = round2(grossSales + base);
        }
        const netRevenue = round2(grossSales + debitNotes - creditNotes);

        const cogsRow = await db.getAsync(`
            SELECT COALESCE(SUM(
                CASE
                    WHEN movement_type = 'OUT_SALE' THEN ABS(change_qty) * COALESCE(unit_cost, 0)
                    WHEN movement_type = 'RETURN' THEN -(ABS(change_qty) * COALESCE(unit_cost, 0))
                    ELSE 0
                END
            ), 0) as total_cogs
            FROM stock_movements
            WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
              AND substr(CAST(created_at AS TEXT), 1, 10) <= ?
              AND ref_doc_type IN ('TAX_INVOICE', 'CASH_SALE', 'CHANNEL_ORDER')
        `, [range.from, range.to]);
        const cogs = round2(Math.max(0, cogsRow?.total_cogs || 0));

        const expRows = await db.allAsync(`
            SELECT category, subtotal, vat_type, vat_amount, wht_amount, net_total
            FROM expenses
            WHERE transaction_date >= ? AND transaction_date <= ?
              AND payment_status NOT IN ('DRAFT', 'CANCELLED')
        `, [range.from, range.to]);

        const catMap = new Map();
        let totalExpenses = 0;
        for (const e of (expRows || [])) {
            const amt = calcExpExVat(e);
            totalExpenses = round2(totalExpenses + amt);
            const cat = e.category || 'ค่าใช้จ่ายทั่วไป';
            if (!catMap.has(cat)) catMap.set(cat, { category: cat, amount: 0, count: 0 });
            const c = catMap.get(cat);
            c.amount = round2(c.amount + amt);
            c.count += 1;
        }
        const expenseCategories = Array.from(catMap.values()).sort((a, b) => b.amount - a.amount);

        const grossProfit = round2(netRevenue - cogs);
        const grossMargin = netRevenue > 0 ? round2((grossProfit / netRevenue) * 100) : 0;
        const netProfit = round2(grossProfit - totalExpenses);
        const netMargin = netRevenue > 0 ? round2((netProfit / netRevenue) * 100) : 0;

        res.json({
            range,
            basis: 'EX_VAT',
            revenue: { grossSales, debitNotes, creditNotes, netRevenue },
            cogs,
            grossProfit,
            grossMargin,
            operatingExpenses: {
                total: totalExpenses,
                categories: expenseCategories
            },
            netProfit,
            netMargin
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 4. รายงานอายุลูกหนี้ / เจ้าหนี้ (AR / AP Aging)
// ============================================================================
function diffDays(asOfStr, dueStr) {
    if (!dueStr) return 0;
    const a = new Date(`${asOfStr}T00:00:00Z`).getTime();
    const b = new Date(`${String(dueStr).slice(0, 10)}T00:00:00Z`).getTime();
    if (Number.isNaN(a) || Number.isNaN(b)) return 0;
    return Math.floor((a - b) / 86400000);
}

function classifyBucket(overdueDays) {
    if (overdueDays <= 0) return 'current';
    if (overdueDays <= 30) return 'd1_30';
    if (overdueDays <= 60) return 'd31_60';
    if (overdueDays <= 90) return 'd61_90';
    return 'd90_plus';
}

function buildAgingSummary(items) {
    const totals = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0, count: items.length };
    const partyMap = new Map();

    for (const it of items) {
        const b = it.bucket;
        const amt = round2(it.outstanding);
        totals[b] = round2(totals[b] + amt);
        totals.total = round2(totals.total + amt);

        const key = it.party_name || 'ไม่ระบุชื่อ';
        if (!partyMap.has(key)) {
            partyMap.set(key, { party_name: key, count: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 });
        }
        const p = partyMap.get(key);
        p.count += 1;
        p[b] = round2(p[b] + amt);
        p.total = round2(p.total + amt);
    }

    const byParty = Array.from(partyMap.values()).sort((a, b) => b.total - a.total);
    return { totals, byParty, items };
}

async function computeAgingReport(asOfStr) {
    const arRows = await db.allAsync(`
        SELECT id, doc_type, doc_number, customer_name, issue_date, due_date, grand_total, paid_amount, balance_due, status
        FROM documents
        WHERE doc_type IN ('TAX_INVOICE', 'DEBIT_NOTE')
          AND status IN ('ISSUED', 'PARTIAL_PAID', 'OVERDUE')
        ORDER BY due_date ASC, issue_date ASC
    `);

    const arItems = (arRows || []).map(r => {
        const outstanding = round2(Number(r.balance_due) > 0 ? Number(r.balance_due) : Math.max(0, (Number(r.grand_total) || 0) - (Number(r.paid_amount) || 0)));
        const overdueDays = diffDays(asOfStr, r.due_date || r.issue_date);
        return {
            id: r.id,
            doc_number: r.doc_number || `DOC-${r.id}`,
            doc_type: r.doc_type,
            party_name: r.customer_name || 'ไม่ระบุลูกค้า',
            issue_date: r.issue_date,
            due_date: r.due_date || r.issue_date,
            grand_total: round2(r.grand_total),
            paid_amount: round2(r.paid_amount),
            outstanding,
            overdue_days: Math.max(0, overdueDays),
            bucket: classifyBucket(overdueDays),
            status: r.status
        };
    }).filter(r => r.outstanding > 0.01);

    const apRows = await db.allAsync(`
        SELECT id, doc_number, vendor_name, category, transaction_date, due_date, net_total, paid_amount, balance_due, payment_status
        FROM expenses
        WHERE payment_status IN ('UNPAID', 'PARTIAL_PAID')
        ORDER BY due_date ASC, transaction_date ASC
    `);

    const apItems = (apRows || []).map(r => {
        const outstanding = round2(Number(r.balance_due) > 0 ? Number(r.balance_due) : Math.max(0, (Number(r.net_total) || 0) - (Number(r.paid_amount) || 0)));
        const overdueDays = diffDays(asOfStr, r.due_date || r.transaction_date);
        return {
            id: r.id,
            doc_number: r.doc_number,
            category: r.category || '',
            party_name: r.vendor_name || 'ไม่ระบุผู้จำหน่าย',
            issue_date: r.transaction_date,
            due_date: r.due_date || r.transaction_date,
            grand_total: round2(r.net_total),
            paid_amount: round2(r.paid_amount),
            outstanding,
            overdue_days: Math.max(0, overdueDays),
            bucket: classifyBucket(overdueDays),
            status: r.payment_status
        };
    }).filter(r => r.outstanding > 0.01);

    return {
        as_of: asOfStr,
        ar: buildAgingSummary(arItems),
        ap: buildAgingSummary(apItems)
    };
}

router.get('/aging', async (req, res) => {
    try {
        const asOf = (req.query.as_of && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.as_of)))
            ? String(req.query.as_of)
            : getBangkokDateString();
        const report = await computeAgingReport(asOf);
        res.json(report);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/aging/export', async (req, res) => {
    try {
        const type = String(req.query.type || 'ar').toLowerCase() === 'ap' ? 'ap' : 'ar';
        const asOf = (req.query.as_of && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.as_of)))
            ? String(req.query.as_of)
            : getBangkokDateString();
        const report = await computeAgingReport(asOf);
        const dataset = report[type];

        const headers = [
            type === 'ar' ? 'ลูกค้า' : 'ผู้จำหน่าย',
            'เลขที่เอกสาร',
            'วันที่เอกสาร',
            'วันครบกำหนด',
            'เกินกำหนด (วัน)',
            'ยังไม่ครบกำหนด',
            '1-30 วัน',
            '31-60 วัน',
            '61-90 วัน',
            'เกิน 90 วัน',
            'ยอดคงค้างรวม'
        ];
        const rows = dataset.items.map(it => [
            it.party_name,
            it.doc_number,
            it.issue_date,
            it.due_date,
            it.overdue_days,
            it.bucket === 'current' ? it.outstanding.toFixed(2) : '0.00',
            it.bucket === 'd1_30' ? it.outstanding.toFixed(2) : '0.00',
            it.bucket === 'd31_60' ? it.outstanding.toFixed(2) : '0.00',
            it.bucket === 'd61_90' ? it.outstanding.toFixed(2) : '0.00',
            it.bucket === 'd90_plus' ? it.outstanding.toFixed(2) : '0.00',
            it.outstanding.toFixed(2)
        ]);

        const csv = buildCsv(headers, rows);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${type}-aging-${asOf}.csv"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 5. ระบบปิดงวดบัญชี (Accounting Period Lock / Unlock)
// ============================================================================
router.get('/periods', async (req, res) => {
    try {
        const months = Math.min(36, Math.max(6, parseInt(req.query.months, 10) || 12));
        const periods = await listPeriods(1, months);
        res.json({ periods, currentYear: getBangkokYear() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/periods/lock', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const { period, notes } = req.body || {};
        const locked = await lockPeriod({ period, notes, user: req.user, req });
        res.json({
            success: true,
            message: `ปิดงวดบัญชีเดือน ${locked.period} เรียบร้อยแล้ว`,
            period: locked
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.post('/periods/unlock', requireRole('ADMIN'), async (req, res) => {
    try {
        const { period, reason } = req.body || {};
        const unlocked = await unlockPeriod({ period, reason, user: req.user, req });
        res.json({
            success: true,
            message: `ปลดล็อกงวดบัญชีเดือน ${unlocked.period} เรียบร้อยแล้ว`,
            period: unlocked
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ============================================================================
// 6. ศูนย์รวมประวัติการทำงาน (System Audit Logs)
// ============================================================================
router.get('/audit-logs', async (req, res) => {
    try {
        const data = await listSystemAuditLogs({
            entityType: req.query.entity_type || 'ALL',
            action: req.query.action || 'ALL',
            search: req.query.search || '',
            from: req.query.from || '',
            to: req.query.to || '',
            limit: req.query.limit || 100,
            offset: req.query.offset || 0
        });
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 7. รายงานบัตรคุมสต็อกรายเดือน (Stock Card + Export CSV สำหรับผู้สอบบัญชี)
// ============================================================================
async function computeStockCardReport(query) {
    const range = resolveDateRange(query);
    const search = String(query.search || '').trim();
    const params = [range.from, range.to];
    let sql = `
        SELECT m.id, m.product_id, m.movement_type, m.change_qty, m.balance_after,
               m.unit_cost, m.ref_doc_type, m.ref_doc_number, m.remarks, m.created_by, m.created_at,
               p.code as product_code, p.name as product_name, p.unit as product_unit, p.category as product_category
        FROM stock_movements m
        LEFT JOIN products p ON m.product_id = p.id
        WHERE substr(CAST(m.created_at AS TEXT), 1, 10) >= ?
          AND substr(CAST(m.created_at AS TEXT), 1, 10) <= ?
    `;
    if (search) {
        const s = `%${search}%`;
        sql += ' AND (p.code LIKE ? OR p.name LIKE ? OR m.ref_doc_number LIKE ? OR m.remarks LIKE ?)';
        params.push(s, s, s, s);
    }
    sql += ' ORDER BY m.id DESC LIMIT 1000';

    const items = await db.allAsync(sql, params);
    let totalInQty = 0;
    let totalOutQty = 0;
    let totalOutCost = 0;

    for (const r of (items || [])) {
        const q = Number(r.change_qty) || 0;
        const c = Number(r.unit_cost) || 0;
        if (q > 0) totalInQty += q;
        else if (q < 0) {
            totalOutQty += Math.abs(q);
            totalOutCost = round2(totalOutCost + Math.abs(q) * c);
        }
    }

    return {
        range,
        summary: {
            totalMovements: (items || []).length,
            totalInQty: round2(totalInQty),
            totalOutQty: round2(totalOutQty),
            totalOutCost
        },
        items: items || []
    };
}

router.get('/stock-card', async (req, res) => {
    try {
        const report = await computeStockCardReport(req.query);
        res.json(report);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/stock-card/export', async (req, res) => {
    try {
        const report = await computeStockCardReport(req.query);
        const headers = ['วันเวลา', 'รหัสสินค้า (SKU)', 'ชื่อสินค้า', 'หมวดหมู่', 'ประเภทความเคลื่อนไหว', 'จำนวนเปลี่ยนแปลง', 'คงเหลือหลังทำรายการ', 'หน่วย', 'ต้นทุน/หน่วย', 'มูลค่า', 'เลขที่เอกสารอ้างอิง', 'ผู้ทำรายการ', 'หมายเหตุ'];
        const rows = report.items.map(r => {
            const qty = Number(r.change_qty) || 0;
            const cost = Number(r.unit_cost) || 0;
            return [
                r.created_at || '',
                r.product_code || '',
                r.product_name || '',
                r.product_category || '',
                r.movement_type || '',
                qty,
                Number(r.balance_after) || 0,
                r.product_unit || 'ชิ้น',
                cost.toFixed(2),
                round2(Math.abs(qty) * cost).toFixed(2),
                r.ref_doc_number || '',
                r.created_by || '',
                r.remarks || ''
            ];
        });
        const csv = buildCsv(headers, rows);
        const periodTag = report.range.month || report.range.from;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="stock-card-${periodTag}.csv"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 8. สุขภาพระบบและการแจ้งเตือน Ops Watchdog
// ============================================================================
router.get('/ops-health', async (_req, res) => {
    try {
        const health = await getDetailedHealth();
        res.json(health);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/ops-watchdog/run', requireRole('ADMIN'), async (req, res) => {
    try {
        const result = await runWatchdogCheck({
            notify: Boolean(req.body?.notify),
            force: Boolean(req.body?.force)
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
