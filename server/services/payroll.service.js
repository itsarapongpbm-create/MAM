/**
 * Payroll Calculation, Tax (PND.1), Social Security (SSO 1-10), and Bank Export Service
 */

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Calculate Thai Personal Income Tax (ภ.ง.ด.1) monthly withholding
 * Based on standard Thai Revenue Department brackets:
 * - Annual income = monthlySalary * 12
 * - Expense deduction = min(50% of annual income, 100,000)
 * - Personal allowance = 60,000
 * - Annual SSO deduction = min(ssoMonthly * 12, 9,000)
 * - Additional annual allowances (if provided)
 */
function calculateThaiMonthlyWht(monthlySalary, ssoMonthly = 0, extraAnnualAllowances = 0) {
    const monthly = Math.max(0, Number(monthlySalary) || 0);
    if (monthly <= 0) {
        return {
            annualIncome: 0,
            expenseDeduction: 0,
            personalAllowance: 60000,
            annualSso: 0,
            netTaxableIncome: 0,
            annualTax: 0,
            monthlyWht: 0
        };
    }

    const annualIncome = round2(monthly * 12);
    const expenseDeduction = round2(Math.min(annualIncome * 0.5, 100000));
    const personalAllowance = 60000;
    const annualSso = round2(Math.max(0, Number(ssoMonthly) || 0) * 12);
    const extraAllow = Math.max(0, Number(extraAnnualAllowances) || 0);
    const netTaxableIncome = Math.max(0, round2(annualIncome - expenseDeduction - personalAllowance - annualSso - extraAllow));

    const brackets = [
        { cap: 150000, rate: 0 },
        { cap: 300000, rate: 0.05 },
        { cap: 500000, rate: 0.10 },
        { cap: 750000, rate: 0.15 },
        { cap: 1000000, rate: 0.20 },
        { cap: 2000000, rate: 0.25 },
        { cap: 5000000, rate: 0.30 },
        { cap: Infinity, rate: 0.35 }
    ];

    let remaining = netTaxableIncome;
    let prevCap = 0;
    let annualTax = 0;
    for (const b of brackets) {
        if (remaining <= 0) break;
        const bandWidth = b.cap === Infinity ? remaining : (b.cap - prevCap);
        const taxableInBand = Math.min(remaining, bandWidth);
        annualTax += taxableInBand * b.rate;
        remaining -= taxableInBand;
        prevCap = b.cap;
    }

    annualTax = round2(annualTax);
    const monthlyWht = round2(annualTax / 12);
    return {
        annualIncome,
        expenseDeduction,
        personalAllowance,
        annualSso,
        netTaxableIncome,
        annualTax,
        monthlyWht
    };
}

/**
 * Compute monthly Social Security contribution for an employee.
 * Thai SSO applies min wage floor (default 1,650) and max wage cap (default 15,000),
 * rounded to nearest integer baht per SSO rules.
 */
function calculateSsoContribution(baseSalary, ssoRatePercent = 5, ssoEnrolled = true, minWage = 1650, maxWage = 15000) {
    if (!ssoEnrolled) return 0;
    const salary = Math.max(0, Number(baseSalary) || 0);
    if (salary <= 0) return 0;
    const rate = Math.max(0, Number(ssoRatePercent) || 0);
    if (rate <= 0) return 0;
    const cappedBase = Math.min(Math.max(salary, Number(minWage) || 1650), Number(maxWage) || 15000);
    return Math.round((cappedBase * rate) / 100);
}

function safeParseArray(val) {
    if (Array.isArray(val)) return val;
    if (!val || typeof val !== 'string') return [];
    try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

/**
 * Normalize and compute totals for a single payroll item.
 */
function computePayrollItem(raw, ssoRate = 5, ssoConfig = {}, empRecord = null) {
    const baseSalary = round2(raw.base_salary !== undefined ? raw.base_salary : (empRecord?.base_salary || 0));
    const overtimeAmount = round2(raw.overtime_amount || 0);
    const commissionAmount = round2(raw.commission_amount || 0);
    const otherAdditions = safeParseArray(raw.other_additions_json || raw.other_additions)
        .map(a => ({
            label: String(a.label || '').trim(),
            amount: round2(a.amount || 0),
            tax_section: String(a.tax_section || '40(1)')
        }))
        .filter(a => a.label || a.amount > 0);

    const otherAddSum = round2(otherAdditions.reduce((s, a) => s + a.amount, 0));
    const totalAdditions = round2(overtimeAmount + commissionAmount + otherAddSum);

    const absenceDeduction = round2(raw.absence_deduction || 0);
    const otherDeductions = safeParseArray(raw.other_deductions_json || raw.other_deductions)
        .map(d => ({
            label: String(d.label || '').trim(),
            amount: round2(d.amount || 0)
        }))
        .filter(d => d.label || d.amount > 0);
    const otherDedSum = round2(otherDeductions.reduce((s, d) => s + d.amount, 0));
    const totalDeductions = round2(absenceDeduction + otherDedSum);

    const ssoAuto = raw.sso_auto !== undefined ? (raw.sso_auto ? 1 : 0) : 1;
    const ssoEnrolled = empRecord ? Boolean(empRecord.sso_enrolled) : true;
    const minWage = Number(ssoConfig.sso_min_wage) || 1650;
    const maxWage = Number(ssoConfig.sso_max_wage) || 15000;

    let ssoAmount;
    if (ssoAuto) {
        ssoAmount = calculateSsoContribution(baseSalary, ssoRate, ssoEnrolled, minWage, maxWage);
    } else {
        ssoAmount = round2(raw.sso_amount || 0);
    }

    const ssoEmployerAmount = raw.sso_employer_amount !== undefined && !ssoAuto
        ? round2(raw.sso_employer_amount)
        : ssoAmount;

    const wht401 = round2(raw.wht_40_1 !== undefined ? raw.wht_40_1 : (empRecord?.wht_monthly_amount || 0));
    const wht402 = round2(raw.wht_40_2 || 0);

    const netPay = round2(Math.max(0, baseSalary + totalAdditions - totalDeductions - ssoAmount - wht401 - wht402));

    return {
        employee_id: raw.employee_id || empRecord?.id || null,
        employee_code: String(raw.employee_code || empRecord?.code || '').trim(),
        employee_name: String(raw.employee_name || buildEmployeeDisplayName(empRecord) || '').trim(),
        department: String(raw.department !== undefined ? raw.department : (empRecord?.department || '')).trim(),
        position: String(raw.position !== undefined ? raw.position : (empRecord?.position || '')).trim(),
        id_card_no: String(raw.id_card_no !== undefined ? raw.id_card_no : (empRecord?.id_card_no || '')).trim(),
        payment_channel: String(raw.payment_channel || empRecord?.payment_channel || 'TRANSFER').trim(),
        bank_name: String(raw.bank_name !== undefined ? raw.bank_name : (empRecord?.bank_name || '')).trim(),
        bank_account_no: String(raw.bank_account_no !== undefined ? raw.bank_account_no : (empRecord?.bank_account_no || '')).trim(),
        base_salary: baseSalary,
        overtime_amount: overtimeAmount,
        commission_amount: commissionAmount,
        other_additions_json: JSON.stringify(otherAdditions),
        total_additions: totalAdditions,
        absence_deduction: absenceDeduction,
        other_deductions_json: JSON.stringify(otherDeductions),
        total_deductions: totalDeductions,
        sso_auto: ssoAuto,
        sso_amount: ssoAmount,
        sso_employer_amount: ssoEmployerAmount,
        wht_40_1: wht401,
        wht_40_2: wht402,
        net_pay: netPay,
        payslip_note: String(raw.payslip_note || '').trim(),
        status: raw.status || 'PENDING'
    };
}

function buildEmployeeDisplayName(emp) {
    if (!emp) return '';
    return [emp.prefix_th, emp.first_name_th, emp.last_name_th]
        .map(s => String(s || '').trim())
        .filter(Boolean)
        .join(' ');
}

function computePayrollTotals(items = []) {
    const totalEmployees = items.length;
    const totalBaseSalary = round2(items.reduce((s, it) => s + (Number(it.base_salary) || 0), 0));
    const totalAdditions = round2(items.reduce((s, it) => s + (Number(it.total_additions) || 0), 0));
    const totalDeductions = round2(items.reduce((s, it) => s + (Number(it.total_deductions) || 0), 0));
    const totalSsoEmployee = round2(items.reduce((s, it) => s + (Number(it.sso_amount) || 0), 0));
    const totalSsoEmployer = round2(items.reduce((s, it) => s + (Number(it.sso_employer_amount) || 0), 0));
    const totalWht = round2(items.reduce((s, it) => s + (Number(it.wht_40_1) || 0) + (Number(it.wht_40_2) || 0), 0));
    const totalExpense = round2(totalBaseSalary + totalAdditions - totalDeductions + totalSsoEmployer);
    const totalNetPay = round2(items.reduce((s, it) => s + (Number(it.net_pay) || 0), 0));

    return {
        total_employees: totalEmployees,
        total_base_salary: totalBaseSalary,
        total_additions: totalAdditions,
        total_deductions: totalDeductions,
        total_sso_employee: totalSsoEmployee,
        total_sso_employer: totalSsoEmployer,
        total_wht: totalWht,
        total_expense: totalExpense,
        total_net_pay: totalNetPay
    };
}

/**
 * Build structured SSO 1-10 (สปส. 1-10) dataset for display, print, and CSV export.
 */
function buildSso110Data(payroll, items = [], settings = {}, company = {}) {
    const maxWage = Number(settings.sso_max_wage) || 15000;
    const minWage = Number(settings.sso_min_wage) || 1650;
    const ssoRate = Number(payroll.sso_rate || settings.default_sso_rate || 5);

    const rows = items.map((it, idx) => {
        const ssoAmt = round2(it.sso_amount || 0);
        const ssoEmployerAmt = round2(it.sso_employer_amount || ssoAmt);
        const rawWage = round2((Number(it.base_salary) || 0) + (Number(it.total_additions) || 0));
        const insurableWage = ssoAmt > 0 ? Math.min(Math.max(rawWage, minWage), maxWage) : rawWage;
        return {
            seq: idx + 1,
            employee_id: it.employee_id,
            employee_code: it.employee_code || '',
            id_card_no: it.id_card_no || '',
            employee_name: it.employee_name || '',
            department: it.department || '',
            position: it.position || '',
            actual_wage: rawWage,
            insurable_wage: insurableWage,
            employee_contribution: ssoAmt,
            employer_contribution: ssoEmployerAmt,
            total_contribution: round2(ssoAmt + ssoEmployerAmt),
            is_insured: ssoAmt > 0
        };
    });

    const insuredRows = rows.filter(r => r.is_insured);
    const activeRows = insuredRows.length > 0 ? insuredRows : rows;

    const totalWages = round2(activeRows.reduce((s, r) => s + r.insurable_wage, 0));
    const totalEmployeeSso = round2(activeRows.reduce((s, r) => s + r.employee_contribution, 0));
    const totalEmployerSso = round2(activeRows.reduce((s, r) => s + r.employer_contribution, 0));
    const grandTotalSso = round2(totalEmployeeSso + totalEmployerSso);

    return {
        form_code: 'สปส. 1-10',
        payroll_id: payroll.id,
        payroll_no: payroll.payroll_no,
        period_start: payroll.period_start,
        period_end: payroll.period_end,
        payment_date: payroll.payment_date,
        sso_rate: ssoRate,
        sso_min_wage: minWage,
        sso_max_wage: maxWage,
        employer: {
            company_name: company.name || 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด',
            company_tax_id: company.tax_id || '',
            company_address: company.address || '',
            company_phone: company.phone || '',
            employer_sso_no: settings.employer_sso_no || '',
            employer_branch_no: settings.employer_branch_no || '000000',
            sso_office: settings.sso_office || '',
            sso_phone: settings.sso_phone || '',
            business_type_code: settings.business_type_code || ''
        },
        summary: {
            total_employees: rows.length,
            insured_employees: insuredRows.length,
            total_insurable_wages: totalWages,
            total_employee_contribution: totalEmployeeSso,
            total_employer_contribution: totalEmployerSso,
            total_remittance: grandTotalSso
        },
        rows
    };
}

function escapeCsvCell(val) {
    const s = String(val === null || val === undefined ? '' : val);
    return `"${s.replace(/"/g, '""')}"`;
}

function buildSsoCsv(ssoData) {
    const headers = [
        'ลำดับ',
        'รหัสพนักงาน',
        'เลขประจำตัวประชาชน',
        'ชื่อ-นามสกุล',
        'แผนก',
        'ตำแหน่ง',
        'ค่าจ้างจริง',
        'ค่าจ้างที่ใช้คำนวณ (สปส.)',
        'เงินสมทบผู้ประกันตน',
        'เงินสมทบนายจ้าง',
        'รวมเงินสมทบ'
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of ssoData.rows) {
        lines.push([
            r.seq,
            r.employee_code,
            r.id_card_no,
            r.employee_name,
            r.department,
            r.position,
            r.actual_wage.toFixed(2),
            r.insurable_wage.toFixed(2),
            r.employee_contribution.toFixed(2),
            r.employer_contribution.toFixed(2),
            r.total_contribution.toFixed(2)
        ].map(escapeCsvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
}

function buildBankTransferCsv(payroll, items = []) {
    const headers = [
        'ลำดับ',
        'รหัสพนักงาน',
        'ชื่อ-นามสกุล',
        'ช่องทางรับเงิน',
        'ธนาคาร',
        'เลขที่บัญชี',
        'ยอดโอนสุทธิ (บาท)',
        'งวดเงินเดือน',
        'วันที่ชำระ'
    ];
    const periodLabel = `${payroll.period_start} ถึง ${payroll.period_end}`;
    const lines = [headers.map(escapeCsvCell).join(',')];
    items.forEach((it, idx) => {
        lines.push([
            idx + 1,
            it.employee_code || '',
            it.employee_name || '',
            it.payment_channel === 'CASH' ? 'เงินสด' : 'โอนเงิน',
            it.bank_name || '',
            it.bank_account_no || '',
            (Number(it.net_pay) || 0).toFixed(2),
            periodLabel,
            payroll.payment_date || ''
        ].map(escapeCsvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
}

module.exports = {
    round2,
    calculateThaiMonthlyWht,
    calculateSsoContribution,
    computePayrollItem,
    computePayrollTotals,
    buildEmployeeDisplayName,
    buildSso110Data,
    buildSsoCsv,
    buildBankTransferCsv
};
