/**
 * Payroll Module Database Schema
 * Creates payroll_settings, employees, payrolls, payroll_items, and payroll_payments tables.
 * Compatible with both SQLite and PostgreSQL via db.runAsync conversion.
 */

async function createPayrollTables(db) {
    // 1. ตั้งค่าเงินเดือน ประกันสังคม และสลิปเงินเดือน
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payroll_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            employer_sso_no TEXT DEFAULT '',
            employer_branch_no TEXT DEFAULT '000000',
            sso_office TEXT DEFAULT '',
            sso_phone TEXT DEFAULT '',
            business_type_code TEXT DEFAULT '',
            workmen_rate REAL DEFAULT 0.2,
            default_sso_rate REAL DEFAULT 5,
            sso_min_wage REAL DEFAULT 1650,
            sso_max_wage REAL DEFAULT 15000,
            welfare_enabled INTEGER DEFAULT 0,
            company_bank_account_id INTEGER,
            payslip_size TEXT DEFAULT 'A4',
            payslip_show_logo INTEGER DEFAULT 1,
            payslip_show_department INTEGER DEFAULT 1,
            payslip_show_position INTEGER DEFAULT 1,
            payslip_show_code INTEGER DEFAULT 1,
            payslip_show_bank INTEGER DEFAULT 1,
            payslip_show_signature INTEGER DEFAULT 1,
            payslip_signer_name TEXT DEFAULT '',
            payslip_signer_position TEXT DEFAULT 'ผู้มีอำนาจลงนาม',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(company_id)
        );
    `);

    // 2. สมุดรายชื่อพนักงาน (Employees)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS employees (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            code TEXT UNIQUE NOT NULL,
            prefix_th TEXT DEFAULT 'นาย',
            first_name_th TEXT NOT NULL,
            last_name_th TEXT DEFAULT '',
            nickname_th TEXT DEFAULT '',
            prefix_en TEXT DEFAULT 'Mr.',
            first_name_en TEXT DEFAULT '',
            last_name_en TEXT DEFAULT '',
            nickname_en TEXT DEFAULT '',
            nationality TEXT DEFAULT 'ไทย',
            id_card_no TEXT DEFAULT '',
            passport_no TEXT DEFAULT '',
            doc_language TEXT DEFAULT 'TH',
            phone TEXT DEFAULT '',
            email TEXT DEFAULT '',
            line_id TEXT DEFAULT '',
            address TEXT DEFAULT '',
            emergency_contact_name TEXT DEFAULT '',
            emergency_contact_phone TEXT DEFAULT '',
            tax_address_same INTEGER DEFAULT 1,
            tax_addr_no TEXT DEFAULT '',
            tax_addr_moo TEXT DEFAULT '',
            tax_addr_soi TEXT DEFAULT '',
            tax_addr_yak TEXT DEFAULT '',
            tax_addr_road TEXT DEFAULT '',
            tax_addr_subdistrict TEXT DEFAULT '',
            tax_addr_district TEXT DEFAULT '',
            tax_addr_province TEXT DEFAULT '',
            tax_addr_postal TEXT DEFAULT '',
            department TEXT DEFAULT 'จัดการทั่วไป',
            position TEXT DEFAULT '',
            hire_date TEXT DEFAULT '',
            probation_days INTEGER DEFAULT 90,
            probation_end_date TEXT DEFAULT '',
            status TEXT DEFAULT 'ACTIVE',
            birth_date TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            employment_type TEXT DEFAULT 'MONTHLY',
            base_salary REAL DEFAULT 0,
            sso_enrolled INTEGER DEFAULT 1,
            sso_fixed_amount REAL,
            welfare_enrolled INTEGER DEFAULT 0,
            wht_condition TEXT DEFAULT '1',
            wht_auto_calc INTEGER DEFAULT 1,
            wht_monthly_amount REAL DEFAULT 0,
            tax_allowance_json TEXT DEFAULT '{}',
            payment_channel TEXT DEFAULT 'TRANSFER',
            bank_name TEXT DEFAULT '',
            bank_account_no TEXT DEFAULT '',
            bank_account_type TEXT DEFAULT 'SAVINGS',
            bank_branch TEXT DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 3. รอบการจ่ายเงินเดือน / ค่าจ้าง (Payrolls)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payrolls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            payroll_no TEXT UNIQUE NOT NULL,
            employment_type TEXT DEFAULT 'MONTHLY',
            payment_method TEXT DEFAULT 'TRANSFER',
            transaction_date TEXT NOT NULL,
            period_start TEXT NOT NULL,
            period_end TEXT NOT NULL,
            payment_date TEXT NOT NULL,
            sso_rate REAL DEFAULT 5,
            total_employees INTEGER DEFAULT 0,
            total_base_salary REAL DEFAULT 0,
            total_additions REAL DEFAULT 0,
            total_deductions REAL DEFAULT 0,
            total_sso_employee REAL DEFAULT 0,
            total_sso_employer REAL DEFAULT 0,
            total_wht REAL DEFAULT 0,
            total_expense REAL DEFAULT 0,
            total_net_pay REAL DEFAULT 0,
            paid_amount REAL DEFAULT 0,
            status TEXT DEFAULT 'PENDING',
            notes TEXT DEFAULT '',
            created_by TEXT DEFAULT 'Admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 4. รายการเงินเดือนพนักงานรายคนในแต่ละงวด (Payroll Items)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payroll_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payroll_id INTEGER NOT NULL,
            employee_id INTEGER,
            employee_code TEXT DEFAULT '',
            employee_name TEXT NOT NULL,
            department TEXT DEFAULT '',
            position TEXT DEFAULT '',
            id_card_no TEXT DEFAULT '',
            payment_channel TEXT DEFAULT 'TRANSFER',
            bank_name TEXT DEFAULT '',
            bank_account_no TEXT DEFAULT '',
            base_salary REAL DEFAULT 0,
            overtime_amount REAL DEFAULT 0,
            commission_amount REAL DEFAULT 0,
            other_additions_json TEXT DEFAULT '[]',
            total_additions REAL DEFAULT 0,
            absence_deduction REAL DEFAULT 0,
            other_deductions_json TEXT DEFAULT '[]',
            total_deductions REAL DEFAULT 0,
            sso_auto INTEGER DEFAULT 1,
            sso_amount REAL DEFAULT 0,
            sso_employer_amount REAL DEFAULT 0,
            wht_40_1 REAL DEFAULT 0,
            wht_40_2 REAL DEFAULT 0,
            net_pay REAL DEFAULT 0,
            payslip_note TEXT DEFAULT '',
            status TEXT DEFAULT 'PENDING',
            FOREIGN KEY(payroll_id) REFERENCES payrolls(id) ON DELETE CASCADE
        );
    `);

    // 5. ประวัติการชำระเงินเดือน (Payroll Payments)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payroll_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payroll_id INTEGER NOT NULL,
            payment_date TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            method TEXT DEFAULT 'TRANSFER',
            bank_account_id INTEGER,
            bank_tx_id INTEGER,
            bank_name TEXT DEFAULT '',
            ref_no TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            created_by TEXT DEFAULT 'Admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(payroll_id) REFERENCES payrolls(id) ON DELETE CASCADE
        );
    `);

    const indexes = [
        'CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status)',
        'CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees(department)',
        'CREATE INDEX IF NOT EXISTS idx_payrolls_period ON payrolls(period_start, period_end)',
        'CREATE INDEX IF NOT EXISTS idx_payroll_items_payroll ON payroll_items(payroll_id)',
        'CREATE INDEX IF NOT EXISTS idx_payroll_payments_payroll ON payroll_payments(payroll_id)'
    ];
    for (const sql of indexes) {
        try { await db.runAsync(sql); } catch (_) {}
    }

    // Seed default payroll_settings row for company_id=1
    await db.runAsync(`
        INSERT OR IGNORE INTO payroll_settings (company_id, default_sso_rate, sso_min_wage, sso_max_wage)
        VALUES (1, 5, 1650, 15000)
    `);
}

module.exports = {
    createPayrollTables
};
