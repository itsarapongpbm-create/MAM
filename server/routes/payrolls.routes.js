/**
 * Payrolls & Employees Management Routes
 * Endpoint: /api/payrolls
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { getBangkokDateString, getBangkokPeriodYm } = require('../utils/datetime');
const { assertPeriodOpen } = require('../services/accounting-period.service');
const { recordSystemAudit } = require('../services/audit.service');
const { postBankTransaction, reverseBankTransaction } = require('../services/document-payment.service');
const {
    round2,
    calculateThaiMonthlyWht,
    calculateSsoContribution,
    computePayrollItem,
    computePayrollTotals,
    buildSso110Data,
    buildSsoCsv,
    buildBankTransferCsv
} = require('../services/payroll.service');

async function getPayrollSettings() {
    let row = await db.getAsync('SELECT * FROM payroll_settings WHERE company_id = 1');
    if (!row) {
        await db.runAsync('INSERT OR IGNORE INTO payroll_settings (company_id) VALUES (1)');
        row = await db.getAsync('SELECT * FROM payroll_settings WHERE company_id = 1');
    }
    return row || {};
}

async function generatePayrollNo(tx, refDate) {
    const period = getBangkokPeriodYm(refDate || new Date());
    const prefix = `PAY-${period}-`;
    const row = await tx.getAsync(
        `SELECT MAX(CAST(substr(payroll_no, ?) AS INTEGER)) AS mx FROM payrolls WHERE payroll_no LIKE ?`,
        [prefix.length + 1, `${prefix}%`]
    );
    const nextNo = ((row && row.mx) || 0) + 1;
    return `${prefix}${String(nextNo).padStart(3, '0')}`;
}

async function generateEmployeeCode(tx) {
    const row = await tx.getAsync(
        "SELECT MAX(CAST(substr(code, 5) AS INTEGER)) AS mx FROM employees WHERE code LIKE 'EMP-%'"
    );
    const nextNo = ((row && row.mx) || 0) + 1;
    return `EMP-${String(nextNo).padStart(4, '0')}`;
}

function addDaysToDateStr(dateStr, days) {
    if (!dateStr || !(Number(days) > 0)) return '';
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + Number(days));
    return d.toISOString().slice(0, 10);
}

// ============================================================================
// 1. Settings (ตั้งค่าเงินเดือน ประกันสังคม และสลิปเงินเดือน)
// ============================================================================
router.get('/settings', async (req, res) => {
    try {
        const settings = await getPayrollSettings();
        const company = await db.getAsync('SELECT * FROM companies ORDER BY id LIMIT 1');
        res.json({ settings, company: company || {} });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/settings', async (req, res) => {
    try {
        await getPayrollSettings();
        const b = req.body || {};
        await db.runAsync(`
            UPDATE payroll_settings SET
                employer_sso_no = COALESCE(?, employer_sso_no),
                employer_branch_no = COALESCE(?, employer_branch_no),
                sso_office = COALESCE(?, sso_office),
                sso_phone = COALESCE(?, sso_phone),
                business_type_code = COALESCE(?, business_type_code),
                workmen_rate = COALESCE(?, workmen_rate),
                default_sso_rate = COALESCE(?, default_sso_rate),
                sso_min_wage = COALESCE(?, sso_min_wage),
                sso_max_wage = COALESCE(?, sso_max_wage),
                welfare_enabled = COALESCE(?, welfare_enabled),
                company_bank_account_id = ?,
                payslip_size = COALESCE(?, payslip_size),
                payslip_show_logo = COALESCE(?, payslip_show_logo),
                payslip_show_department = COALESCE(?, payslip_show_department),
                payslip_show_position = COALESCE(?, payslip_show_position),
                payslip_show_code = COALESCE(?, payslip_show_code),
                payslip_show_bank = COALESCE(?, payslip_show_bank),
                payslip_show_signature = COALESCE(?, payslip_show_signature),
                payslip_signer_name = COALESCE(?, payslip_signer_name),
                payslip_signer_position = COALESCE(?, payslip_signer_position),
                updated_at = CURRENT_TIMESTAMP
            WHERE company_id = 1
        `, [
            b.employer_sso_no ?? null,
            b.employer_branch_no ?? null,
            b.sso_office ?? null,
            b.sso_phone ?? null,
            b.business_type_code ?? null,
            b.workmen_rate !== undefined ? Number(b.workmen_rate) : null,
            b.default_sso_rate !== undefined ? Number(b.default_sso_rate) : null,
            b.sso_min_wage !== undefined ? Number(b.sso_min_wage) : null,
            b.sso_max_wage !== undefined ? Number(b.sso_max_wage) : null,
            b.welfare_enabled !== undefined ? (b.welfare_enabled ? 1 : 0) : null,
            b.company_bank_account_id ? Number(b.company_bank_account_id) : null,
            b.payslip_size ?? null,
            b.payslip_show_logo !== undefined ? (b.payslip_show_logo ? 1 : 0) : null,
            b.payslip_show_department !== undefined ? (b.payslip_show_department ? 1 : 0) : null,
            b.payslip_show_position !== undefined ? (b.payslip_show_position ? 1 : 0) : null,
            b.payslip_show_code !== undefined ? (b.payslip_show_code ? 1 : 0) : null,
            b.payslip_show_bank !== undefined ? (b.payslip_show_bank ? 1 : 0) : null,
            b.payslip_show_signature !== undefined ? (b.payslip_show_signature ? 1 : 0) : null,
            b.payslip_signer_name ?? null,
            b.payslip_signer_position ?? null
        ]);
        const updated = await getPayrollSettings();
        res.json({ settings: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 2. Employees Directory (สมุดรายชื่อพนักงาน)
// ============================================================================
router.post('/employees/calculate-tax', async (req, res) => {
    try {
        const settings = await getPayrollSettings();
        const salary = Number(req.body.base_salary || 0);
        const ssoEnrolled = req.body.sso_enrolled !== undefined ? Boolean(req.body.sso_enrolled) : true;
        const ssoRate = Number(req.body.sso_rate || settings.default_sso_rate || 5);
        const ssoMonthly = req.body.sso_amount !== undefined && req.body.sso_amount !== ''
            ? Number(req.body.sso_amount)
            : calculateSsoContribution(salary, ssoRate, ssoEnrolled, settings.sso_min_wage, settings.sso_max_wage);
        const extraAllow = Number(req.body.extra_annual_allowances || 0);
        const tax = calculateThaiMonthlyWht(salary, ssoMonthly, extraAllow);
        res.json({ sso_monthly: ssoMonthly, ...tax });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/employees', async (req, res) => {
    try {
        const { status, employment_type, search } = req.query;
        const conditions = ['1=1'];
        const params = [];
        if (status && status !== 'ALL') {
            conditions.push('status = ?');
            params.push(status);
        }
        if (employment_type && employment_type !== 'ALL') {
            conditions.push('employment_type = ?');
            params.push(employment_type);
        }
        if (search && search.trim()) {
            const term = `%${search.trim()}%`;
            conditions.push('(code LIKE ? OR first_name_th LIKE ? OR last_name_th LIKE ? OR department LIKE ? OR position LIKE ? OR email LIKE ? OR phone LIKE ?)');
            params.push(term, term, term, term, term, term, term);
        }
        const rows = await db.allAsync(
            `SELECT * FROM employees WHERE ${conditions.join(' AND ')} ORDER BY id DESC`,
            params
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/employees/:id', async (req, res) => {
    try {
        const row = await db.getAsync('SELECT * FROM employees WHERE id = ?', [req.params.id]);
        if (!row) return res.status(404).json({ error: 'Employee not found' });
        res.json(row);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function saveEmployeeRecord(b, existingId = null) {
    const settings = await getPayrollSettings();
    const firstNameTh = String(b.first_name_th || '').trim();
    if (!firstNameTh) throw Object.assign(new Error('กรุณาระบุชื่อพนักงาน'), { statusCode: 400 });

    const baseSalary = round2(b.base_salary || 0);
    const ssoEnrolled = b.sso_enrolled !== undefined ? (b.sso_enrolled ? 1 : 0) : 1;
    const ssoRate = Number(settings.default_sso_rate || 5);
    const ssoMonthly = ssoEnrolled
        ? (b.sso_fixed_amount !== undefined && b.sso_fixed_amount !== null && b.sso_fixed_amount !== ''
            ? round2(b.sso_fixed_amount)
            : calculateSsoContribution(baseSalary, ssoRate, true, settings.sso_min_wage, settings.sso_max_wage))
        : 0;

    const whtAuto = b.wht_auto_calc !== undefined ? (b.wht_auto_calc ? 1 : 0) : 1;
    let whtMonthly = round2(b.wht_monthly_amount || 0);
    if (whtAuto) {
        whtMonthly = calculateThaiMonthlyWht(baseSalary, ssoMonthly, Number(b.extra_annual_allowances || 0)).monthlyWht;
    }

    const probationDays = b.probation_days !== undefined ? parseInt(b.probation_days, 10) || 0 : 90;
    const hireDate = String(b.hire_date || '').trim();
    const probationEnd = b.probation_end_date || addDaysToDateStr(hireDate, probationDays);

    return db.withTransaction(async (tx) => {
        let code = String(b.code || '').trim();
        if (!code && !existingId) {
            code = await generateEmployeeCode(tx);
        }
        const fields = [
            b.prefix_th ?? 'นาย',
            firstNameTh,
            b.last_name_th ?? '',
            b.nickname_th ?? '',
            b.prefix_en ?? 'Mr.',
            b.first_name_en ?? '',
            b.last_name_en ?? '',
            b.nickname_en ?? '',
            b.nationality ?? 'ไทย',
            b.id_card_no ?? '',
            b.passport_no ?? '',
            b.doc_language ?? 'TH',
            b.phone ?? '',
            b.email ?? '',
            b.line_id ?? '',
            b.address ?? '',
            b.emergency_contact_name ?? '',
            b.emergency_contact_phone ?? '',
            b.tax_address_same !== undefined ? (b.tax_address_same ? 1 : 0) : 1,
            b.tax_addr_no ?? '',
            b.tax_addr_moo ?? '',
            b.tax_addr_soi ?? '',
            b.tax_addr_yak ?? '',
            b.tax_addr_road ?? '',
            b.tax_addr_subdistrict ?? '',
            b.tax_addr_district ?? '',
            b.tax_addr_province ?? '',
            b.tax_addr_postal ?? '',
            b.department ?? 'จัดการทั่วไป',
            b.position ?? '',
            hireDate,
            probationDays,
            probationEnd,
            b.status ?? 'ACTIVE',
            b.birth_date ?? '',
            b.notes ?? '',
            b.employment_type ?? 'MONTHLY',
            baseSalary,
            ssoEnrolled,
            b.sso_fixed_amount !== undefined && b.sso_fixed_amount !== '' && b.sso_fixed_amount !== null ? round2(b.sso_fixed_amount) : null,
            b.welfare_enrolled ? 1 : 0,
            b.wht_condition ?? '1',
            whtAuto,
            whtMonthly,
            typeof b.tax_allowance_json === 'string' ? b.tax_allowance_json : JSON.stringify(b.tax_allowance_json || {}),
            b.payment_channel ?? 'TRANSFER',
            b.bank_name ?? '',
            b.bank_account_no ?? '',
            b.bank_account_type ?? 'SAVINGS',
            b.bank_branch ?? ''
        ];

        if (!existingId) {
            const res = await tx.runAsync(`
                INSERT INTO employees (
                    company_id, code, prefix_th, first_name_th, last_name_th, nickname_th,
                    prefix_en, first_name_en, last_name_en, nickname_en, nationality, id_card_no, passport_no, doc_language,
                    phone, email, line_id, address, emergency_contact_name, emergency_contact_phone,
                    tax_address_same, tax_addr_no, tax_addr_moo, tax_addr_soi, tax_addr_yak, tax_addr_road,
                    tax_addr_subdistrict, tax_addr_district, tax_addr_province, tax_addr_postal,
                    department, position, hire_date, probation_days, probation_end_date, status, birth_date, notes,
                    employment_type, base_salary, sso_enrolled, sso_fixed_amount, welfare_enrolled,
                    wht_condition, wht_auto_calc, wht_monthly_amount, tax_allowance_json,
                    payment_channel, bank_name, bank_account_no, bank_account_type, bank_branch
                ) VALUES (
                    1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
            `, [code, ...fields]);
            return await tx.getAsync('SELECT * FROM employees WHERE id = ?', [res.lastID]);
        }

        await tx.runAsync(`
            UPDATE employees SET
                code = COALESCE(NULLIF(?, ''), code),
                prefix_th = ?, first_name_th = ?, last_name_th = ?, nickname_th = ?,
                prefix_en = ?, first_name_en = ?, last_name_en = ?, nickname_en = ?,
                nationality = ?, id_card_no = ?, passport_no = ?, doc_language = ?,
                phone = ?, email = ?, line_id = ?, address = ?,
                emergency_contact_name = ?, emergency_contact_phone = ?,
                tax_address_same = ?, tax_addr_no = ?, tax_addr_moo = ?, tax_addr_soi = ?,
                tax_addr_yak = ?, tax_addr_road = ?, tax_addr_subdistrict = ?,
                tax_addr_district = ?, tax_addr_province = ?, tax_addr_postal = ?,
                department = ?, position = ?, hire_date = ?, probation_days = ?,
                probation_end_date = ?, status = ?, birth_date = ?, notes = ?,
                employment_type = ?, base_salary = ?, sso_enrolled = ?, sso_fixed_amount = ?,
                welfare_enrolled = ?, wht_condition = ?, wht_auto_calc = ?, wht_monthly_amount = ?,
                tax_allowance_json = ?, payment_channel = ?, bank_name = ?, bank_account_no = ?,
                bank_account_type = ?, bank_branch = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [code, ...fields, existingId]);
        return await tx.getAsync('SELECT * FROM employees WHERE id = ?', [existingId]);
    });
}

router.post('/employees', async (req, res) => {
    try {
        const created = await saveEmployeeRecord(req.body || {});
        await recordSystemAudit({
            req,
            action: 'EMPLOYEE_CREATED',
            entityType: 'EMPLOYEE',
            entityId: created.id,
            entityRef: created.code,
            summary: `เพิ่มพนักงาน ${created.prefix_th || ''}${created.first_name_th} ${created.last_name_th || ''}`
        });
        res.status(201).json(created);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.put('/employees/:id', async (req, res) => {
    try {
        const existing = await db.getAsync('SELECT id FROM employees WHERE id = ?', [req.params.id]);
        if (!existing) return res.status(404).json({ error: 'Employee not found' });
        const updated = await saveEmployeeRecord(req.body || {}, req.params.id);
        await recordSystemAudit({
            req,
            action: 'EMPLOYEE_UPDATED',
            entityType: 'EMPLOYEE',
            entityId: updated.id,
            entityRef: updated.code,
            summary: `อัปเดตข้อมูลพนักงาน ${updated.prefix_th || ''}${updated.first_name_th} ${updated.last_name_th || ''}`
        });
        res.json(updated);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.delete('/employees/:id', async (req, res) => {
    try {
        await db.runAsync('DELETE FROM employees WHERE id = ?', [req.params.id]);
        res.json({ message: 'Employee deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 3. Payrolls CRUD (เงินเดือน / ค่าจ้าง)
// ============================================================================
router.get('/', async (req, res) => {
    try {
        const { employment_type, status, search } = req.query;
        const conditions = ['1=1'];
        const params = [];
        if (employment_type && employment_type !== 'ALL') {
            conditions.push('employment_type = ?');
            params.push(employment_type);
        }
        if (status && status !== 'ALL') {
            conditions.push('status = ?');
            params.push(status);
        }
        if (search && search.trim()) {
            const term = `%${search.trim()}%`;
            conditions.push('(payroll_no LIKE ? OR period_start LIKE ? OR period_end LIKE ? OR notes LIKE ?)');
            params.push(term, term, term, term);
        }
        const rows = await db.allAsync(
            `SELECT * FROM payrolls WHERE ${conditions.join(' AND ')} ORDER BY period_end DESC, id DESC`,
            params
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function loadPayrollWithDetails(payrollId) {
    const payroll = await db.getAsync('SELECT * FROM payrolls WHERE id = ?', [payrollId]);
    if (!payroll) return null;
    const items = await db.allAsync('SELECT * FROM payroll_items WHERE payroll_id = ? ORDER BY id ASC', [payrollId]);
    const payments = await db.allAsync('SELECT * FROM payroll_payments WHERE payroll_id = ? ORDER BY payment_date DESC, id DESC', [payrollId]);
    return { ...payroll, items, payments };
}

router.get('/:id', async (req, res) => {
    try {
        const detail = await loadPayrollWithDetails(req.params.id);
        if (!detail) return res.status(404).json({ error: 'Payroll not found' });
        res.json(detail);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function savePayrollRun(body, reqUser, existingId = null) {
    const settings = await getPayrollSettings();
    const today = getBangkokDateString();
    const transactionDate = body.transaction_date || today;
    const periodStart = body.period_start || `${today.slice(0, 7)}-01`;
    const periodEnd = body.period_end || today;
    const paymentDate = body.payment_date || periodEnd;
    const employmentType = body.employment_type || 'MONTHLY';
    const paymentMethod = body.payment_method || 'TRANSFER';
    const ssoRate = body.sso_rate !== undefined ? Number(body.sso_rate) : (Number(settings.default_sso_rate) || 5);

    const allEmps = await db.allAsync('SELECT * FROM employees');
    const empMap = new Map(allEmps.map(e => [Number(e.id), e]));

    const rawItems = Array.isArray(body.items) ? body.items : [];
    const computedItems = rawItems.map(raw => {
        const emp = raw.employee_id ? empMap.get(Number(raw.employee_id)) : null;
        return computePayrollItem(raw, ssoRate, settings, emp);
    });
    const totals = computePayrollTotals(computedItems);

    return db.withTransaction(async (tx) => {
        let payrollId = existingId;
        if (!payrollId) {
            const payrollNo = body.payroll_no || await generatePayrollNo(tx, paymentDate);
            const res = await tx.runAsync(`
                INSERT INTO payrolls (
                    company_id, payroll_no, employment_type, payment_method,
                    transaction_date, period_start, period_end, payment_date, sso_rate,
                    total_employees, total_base_salary, total_additions, total_deductions,
                    total_sso_employee, total_sso_employer, total_wht, total_expense, total_net_pay,
                    paid_amount, status, notes, created_by
                ) VALUES (
                    1, ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    0, ?, ?, ?
                )
            `, [
                payrollNo, employmentType, paymentMethod,
                transactionDate, periodStart, periodEnd, paymentDate, ssoRate,
                totals.total_employees, totals.total_base_salary, totals.total_additions, totals.total_deductions,
                totals.total_sso_employee, totals.total_sso_employer, totals.total_wht, totals.total_expense, totals.total_net_pay,
                body.status || 'PENDING', body.notes || '', reqUser?.name || 'Admin'
            ]);
            payrollId = res.lastID;
        } else {
            const existing = await tx.getAsync('SELECT * FROM payrolls WHERE id = ?', [payrollId]);
            if (!existing) throw Object.assign(new Error('Payroll not found'), { statusCode: 404 });
            const paidAmt = round2(existing.paid_amount || 0);
            let nextStatus = body.status || existing.status || 'PENDING';
            if (paidAmt > 0 && paidAmt >= totals.total_net_pay - 0.01 && totals.total_net_pay > 0) {
                nextStatus = 'PAID';
            } else if (paidAmt > 0) {
                nextStatus = 'PARTIAL';
            }
            await tx.runAsync(`
                UPDATE payrolls SET
                    employment_type = ?, payment_method = ?,
                    transaction_date = ?, period_start = ?, period_end = ?, payment_date = ?, sso_rate = ?,
                    total_employees = ?, total_base_salary = ?, total_additions = ?, total_deductions = ?,
                    total_sso_employee = ?, total_sso_employer = ?, total_wht = ?, total_expense = ?, total_net_pay = ?,
                    status = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [
                employmentType, paymentMethod,
                transactionDate, periodStart, periodEnd, paymentDate, ssoRate,
                totals.total_employees, totals.total_base_salary, totals.total_additions, totals.total_deductions,
                totals.total_sso_employee, totals.total_sso_employer, totals.total_wht, totals.total_expense, totals.total_net_pay,
                nextStatus, body.notes || '', payrollId
            ]);
            await tx.runAsync('DELETE FROM payroll_items WHERE payroll_id = ?', [payrollId]);
        }

        for (const it of computedItems) {
            await tx.runAsync(`
                INSERT INTO payroll_items (
                    payroll_id, employee_id, employee_code, employee_name, department, position, id_card_no,
                    payment_channel, bank_name, bank_account_no,
                    base_salary, overtime_amount, commission_amount, other_additions_json, total_additions,
                    absence_deduction, other_deductions_json, total_deductions,
                    sso_auto, sso_amount, sso_employer_amount, wht_40_1, wht_40_2, net_pay, payslip_note, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                payrollId, it.employee_id, it.employee_code, it.employee_name, it.department, it.position, it.id_card_no,
                it.payment_channel, it.bank_name, it.bank_account_no,
                it.base_salary, it.overtime_amount, it.commission_amount, it.other_additions_json, it.total_additions,
                it.absence_deduction, it.other_deductions_json, it.total_deductions,
                it.sso_auto, it.sso_amount, it.sso_employer_amount, it.wht_40_1, it.wht_40_2, it.net_pay, it.payslip_note, it.status
            ]);
        }

        return payrollId;
    });
}

router.post('/', async (req, res) => {
    try {
        const payrollId = await savePayrollRun(req.body || {}, req.user);
        const detail = await loadPayrollWithDetails(payrollId);
        await recordSystemAudit({
            req,
            action: 'PAYROLL_CREATED',
            entityType: 'PAYROLL',
            entityId: detail.id,
            entityRef: detail.payroll_no,
            summary: `สร้างงวดเงินเดือน ${detail.payroll_no} (${detail.total_employees} คน, สุทธิ ฿${detail.total_net_pay.toFixed(2)})`
        });
        res.status(201).json(detail);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const payrollId = await savePayrollRun(req.body || {}, req.user, req.params.id);
        const detail = await loadPayrollWithDetails(payrollId);
        await recordSystemAudit({
            req,
            action: 'PAYROLL_UPDATED',
            entityType: 'PAYROLL',
            entityId: detail.id,
            entityRef: detail.payroll_no,
            summary: `แก้ไขงวดเงินเดือน ${detail.payroll_no}`
        });
        res.json(detail);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.post('/:id/duplicate', async (req, res) => {
    try {
        const src = await loadPayrollWithDetails(req.params.id);
        if (!src) return res.status(404).json({ error: 'Payroll not found' });
        const today = getBangkokDateString();
        const ym = today.slice(0, 7);
        const lastDay = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
        const clonedBody = {
            employment_type: src.employment_type,
            payment_method: src.payment_method,
            transaction_date: today,
            period_start: `${ym}-01`,
            period_end: `${ym}-${String(lastDay).padStart(2, '0')}`,
            payment_date: `${ym}-${String(lastDay).padStart(2, '0')}`,
            sso_rate: src.sso_rate,
            notes: src.notes,
            items: src.items.map(it => ({ ...it, status: 'PENDING' }))
        };
        const newId = await savePayrollRun(clonedBody, req.user);
        const created = await loadPayrollWithDetails(newId);
        res.status(201).json(created);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        await db.withTransaction(async (tx) => {
            const payments = await tx.allAsync('SELECT * FROM payroll_payments WHERE payroll_id = ?', [req.params.id]);
            for (const p of payments) {
                if (p.bank_tx_id) await reverseBankTransaction(p.bank_tx_id);
            }
            await tx.runAsync('DELETE FROM payroll_items WHERE payroll_id = ?', [req.params.id]);
            await tx.runAsync('DELETE FROM payroll_payments WHERE payroll_id = ?', [req.params.id]);
            await tx.runAsync('DELETE FROM payrolls WHERE id = ?', [req.params.id]);
        });
        res.json({ message: 'Payroll deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// 4. Salary Payments (บันทึกการจ่ายเงินเดือน + ซิงค์บัญชีธนาคาร)
// ============================================================================
router.post('/:id/payments', async (req, res) => {
    try {
        const b = req.body || {};
        const paymentDate = b.payment_date || getBangkokDateString();
        await assertPeriodOpen(paymentDate);

        const detail = await db.withTransaction(async (tx) => {
            const payroll = await tx.getAsync(`SELECT * FROM payrolls WHERE id = ?${db.lockClause()}`, [req.params.id]);
            if (!payroll) throw Object.assign(new Error('Payroll not found'), { statusCode: 404 });

            const remaining = round2(Math.max(0, (Number(payroll.total_net_pay) || 0) - (Number(payroll.paid_amount) || 0)));
            const amount = round2(b.amount !== undefined ? b.amount : remaining);
            if (!(amount > 0)) throw Object.assign(new Error('ยอดชำระต้องมากกว่า 0'), { statusCode: 400 });

            const method = String(b.method || payroll.payment_method || 'TRANSFER').toUpperCase();
            const bankAccountId = b.bank_account_id ? Number(b.bank_account_id) : null;
            let bankTxId = null;
            let bankName = String(b.bank_name || '');

            if (bankAccountId) {
                const posted = await postBankTransaction({
                    accountId: bankAccountId,
                    date: paymentDate,
                    type: 'EXPENSE',
                    amount,
                    channel: method === 'CASH' ? 'CASH' : 'TRANSFER',
                    refDocType: 'PAYROLL',
                    refDocId: payroll.id,
                    refNumber: b.ref_no || payroll.payroll_no,
                    partyName: `เงินเดือนงวด ${payroll.period_start} - ${payroll.period_end}`,
                    description: `จ่ายเงินเดือน/ค่าจ้าง ${payroll.payroll_no}`,
                    createdBy: req.user?.name || 'Admin'
                });
                if (posted) {
                    bankTxId = posted.id;
                    if (!bankName) bankName = posted.account_name;
                }
            }

            await tx.runAsync(`
                INSERT INTO payroll_payments (
                    payroll_id, payment_date, amount, method, bank_account_id, bank_tx_id, bank_name, ref_no, notes, created_by
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                payroll.id, paymentDate, amount, method, bankAccountId, bankTxId, bankName,
                b.ref_no || '', b.notes || '', req.user?.name || 'Admin'
            ]);

            const payRow = await tx.getAsync('SELECT COALESCE(SUM(amount), 0) AS paid_sum FROM payroll_payments WHERE payroll_id = ?', [payroll.id]);
            const paidTotal = round2(payRow?.paid_sum || 0);
            const nextStatus = paidTotal >= round2(payroll.total_net_pay) - 0.01 ? 'PAID' : 'PARTIAL';

            await tx.runAsync(`
                UPDATE payrolls SET paid_amount = ?, status = ?, payment_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
            `, [paidTotal, nextStatus, paymentDate, payroll.id]);

            if (nextStatus === 'PAID') {
                await tx.runAsync("UPDATE payroll_items SET status = 'PAID' WHERE payroll_id = ?", [payroll.id]);
            }

            return loadPayrollWithDetails(payroll.id);
        });

        await recordSystemAudit({
            req,
            action: 'PAYROLL_PAYMENT_RECORDED',
            entityType: 'PAYROLL',
            entityId: detail.id,
            entityRef: detail.payroll_no,
            summary: `บันทึกจ่ายเงินเดือน ${detail.payroll_no} ยอดรวมที่จ่ายแล้ว ฿${detail.paid_amount.toFixed(2)}`
        });
        res.status(201).json(detail);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

router.delete('/:id/payments/:paymentId', async (req, res) => {
    try {
        const detail = await db.withTransaction(async (tx) => {
            const p = await tx.getAsync('SELECT * FROM payroll_payments WHERE id = ? AND payroll_id = ?', [req.params.paymentId, req.params.id]);
            if (!p) throw Object.assign(new Error('Payment not found'), { statusCode: 404 });
            if (p.bank_tx_id) await reverseBankTransaction(p.bank_tx_id);
            await tx.runAsync('DELETE FROM payroll_payments WHERE id = ?', [p.id]);

            const payroll = await tx.getAsync('SELECT * FROM payrolls WHERE id = ?', [req.params.id]);
            const payRow = await tx.getAsync('SELECT COALESCE(SUM(amount), 0) AS paid_sum FROM payroll_payments WHERE payroll_id = ?', [req.params.id]);
            const paidTotal = round2(payRow?.paid_sum || 0);
            const nextStatus = paidTotal <= 0 ? 'PENDING' : (paidTotal >= round2(payroll.total_net_pay) - 0.01 ? 'PAID' : 'PARTIAL');
            await tx.runAsync('UPDATE payrolls SET paid_amount = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [paidTotal, nextStatus, req.params.id]);
            if (nextStatus !== 'PAID') {
                await tx.runAsync("UPDATE payroll_items SET status = 'PENDING' WHERE payroll_id = ?", [req.params.id]);
            }
            return loadPayrollWithDetails(req.params.id);
        });
        res.json(detail);
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// ============================================================================
// 5. SSO 1-10 (แบบฟอร์มประกันสังคม) & Bank Transfer Export
// ============================================================================
router.get('/:id/sso-export', async (req, res) => {
    try {
        const detail = await loadPayrollWithDetails(req.params.id);
        if (!detail) return res.status(404).json({ error: 'Payroll not found' });
        const settings = await getPayrollSettings();
        const company = await db.getAsync('SELECT * FROM companies ORDER BY id LIMIT 1');
        const ssoData = buildSso110Data(detail, detail.items, settings, company || {});

        if (String(req.query.format || '').toLowerCase() === 'csv') {
            const csv = buildSsoCsv(ssoData);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="SSO_1-10_${detail.payroll_no}.csv"`);
            return res.send(csv);
        }
        res.json(ssoData);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/:id/bank-export', async (req, res) => {
    try {
        const detail = await loadPayrollWithDetails(req.params.id);
        if (!detail) return res.status(404).json({ error: 'Payroll not found' });
        const csv = buildBankTransferCsv(detail, detail.items);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="Payroll_Bank_Transfer_${detail.payroll_no}.csv"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
