/**
 * Database Migrations
 * ตรวจสอบโครงสร้างตารางเดิม และอัปเกรดคอลัมน์ใหม่อัตโนมัติ (ALTER TABLE) เพื่อรองรับเวอร์ชันล่าสุด
 */

const { documentsTableSql } = require('./schema');
const { hashPassword, isPasswordHashed } = require('../utils/password');

async function migrateDocumentsTable(db) {
    const tableInfo = await db.allAsync('PRAGMA table_info(documents)');
    if (!tableInfo || tableInfo.length === 0) {
        await db.runAsync(documentsTableSql('documents'));
        return;
    }
    const cols = tableInfo.map(c => c.name);
    const docNumCol = tableInfo.find(c => c.name === 'doc_number');
    const needsMigration = !cols.includes('is_tax_invoice') || (docNumCol && docNumCol.notnull === 1);

    if (needsMigration) {
        console.log('Migrating documents table to unified trade engine schema...');
        await db.runAsync('PRAGMA foreign_keys = OFF;');
        await db.runAsync(documentsTableSql('documents_new'));

        const creditTermsExpr = cols.includes('credit_terms') ? "COALESCE(credit_terms, 'เครดิต 30 วัน')" : "'เครดิต 30 วัน'";
        const creditDaysExpr = cols.includes('credit_days') ? "COALESCE(credit_days, 30)" : "30";

        await db.runAsync(`
            INSERT INTO documents_new (
                id, company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                salesperson, subtotal, discount_type, discount_value, discount_amount,
                vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
                status, remarks, terms, is_tax_invoice, credit_days, credit_terms, paid_amount, balance_due, created_at
            )
            SELECT 
                id, company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                customer_id, customer_name, customer_tax_id, customer_branch, customer_address,
                salesperson, subtotal, discount_type, discount_value, discount_amount,
                vat_type, vat_amount, wht_type, wht_rate, wht_amount, grand_total,
                CASE 
                    WHEN status = 'WAITING' AND doc_type = 'QUOTATION' THEN 'WAITING_APPROVAL'
                    WHEN status = 'WAITING' AND doc_type IN ('BILLING_NOTE', 'TAX_INVOICE') THEN 'ISSUED'
                    WHEN status = 'WAITING' AND doc_type = 'RECEIPT' THEN 'PAID'
                    WHEN status IN ('DRAFT', 'APPROVED', 'PAID', 'CANCELLED', 'WAITING_APPROVAL', 'ISSUED', 'PARTIAL_PAID', 'COMPLETED', 'REJECTED') THEN status
                    ELSE 'ISSUED'
                END,
                remarks, terms, 0,
                ${creditDaysExpr},
                ${creditTermsExpr},
                CASE WHEN status = 'PAID' THEN grand_total ELSE 0 END,
                CASE WHEN status = 'PAID' THEN 0 ELSE grand_total END,
                created_at
            FROM documents;
        `);

        await db.runAsync('DROP TABLE documents;');
        await db.runAsync('ALTER TABLE documents_new RENAME TO documents;');
        await db.runAsync('PRAGMA foreign_keys = ON;');
        console.log('Documents table successfully migrated.');
    }

    await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_type_status ON documents(doc_type, status);');
    await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_number ON documents(doc_number);');
    await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_date ON documents(issue_date);');
}

async function runColumnMigrations(db) {
    // 1. Auto-migrate products table columns
    const prodCols = await db.allAsync('PRAGMA table_info(products)');
    const colNames = prodCols.map(c => c.name);
    if (!colNames.includes('category')) await db.runAsync("ALTER TABLE products ADD COLUMN category TEXT DEFAULT 'ทั่วไป'");
    if (!colNames.includes('cost_price')) await db.runAsync("ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0");
    if (!colNames.includes('quantity_on_hand')) await db.runAsync("ALTER TABLE products ADD COLUMN quantity_on_hand REAL DEFAULT 0");
    if (!colNames.includes('stock_quantity')) await db.runAsync("ALTER TABLE products ADD COLUMN stock_quantity REAL DEFAULT 0");
    if (!colNames.includes('min_stock_level')) await db.runAsync("ALTER TABLE products ADD COLUMN min_stock_level REAL DEFAULT 5");
    if (!colNames.includes('min_stock')) await db.runAsync("ALTER TABLE products ADD COLUMN min_stock REAL DEFAULT 5");
    if (!colNames.includes('image_url')) await db.runAsync("ALTER TABLE products ADD COLUMN image_url TEXT");

    // ซิงค์ค่า stock_quantity และ min_stock ให้ตรงกับ quantity_on_hand และ min_stock_level
    await db.runAsync("UPDATE products SET stock_quantity = quantity_on_hand WHERE stock_quantity IS NULL OR stock_quantity != quantity_on_hand");
    await db.runAsync("UPDATE products SET min_stock = min_stock_level WHERE min_stock IS NULL OR min_stock != min_stock_level");

    // 2. Auto-migrate users table columns
    const userCols = await db.allAsync('PRAGMA table_info(users)');
    const uColNames = userCols.map(c => c.name);
    if (!uColNames.includes('username')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN username TEXT");
        await db.runAsync("UPDATE users SET username = substr(email, 1, instr(email, '@') - 1) WHERE username IS NULL");
    }
    if (!uColNames.includes('avatar')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN avatar TEXT");
        await db.runAsync("UPDATE users SET avatar = avatar_url WHERE avatar IS NULL");
    }
    if (!uColNames.includes('avatar_url')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN avatar_url TEXT");
        await db.runAsync("UPDATE users SET avatar_url = avatar WHERE avatar_url IS NULL");
    }
    if (!uColNames.includes('approval_token')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN approval_token TEXT");
    }
    if (!uColNames.includes('requested_role')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN requested_role TEXT");
    }
    if (!uColNames.includes('token_version')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0");
    }
    if (!uColNames.includes('reset_token_hash')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN reset_token_hash TEXT");
    }
    if (!uColNames.includes('reset_token_expires_at')) {
        await db.runAsync("ALTER TABLE users ADD COLUMN reset_token_expires_at DATETIME");
    }

    // 2.1 เข้ารหัสรหัสผ่านเดิมในตาราง users ที่ยังเป็น Plaintext ให้เป็น Hash อัตโนมัติ
    const allUsers = await db.allAsync("SELECT id, password FROM users");
    for (const u of (allUsers || [])) {
        if (u.password && !isPasswordHashed(u.password)) {
            await db.runAsync("UPDATE users SET password = ? WHERE id = ?", [hashPassword(u.password), u.id]);
        }
    }

    // 3. Auto-migrate document_items columns
    const itemCols = await db.allAsync('PRAGMA table_info(document_items)');
    const itemColNames = itemCols.map(c => c.name);
    if (!itemColNames.includes('product_id')) await db.runAsync('ALTER TABLE document_items ADD COLUMN product_id INTEGER');
    if (!itemColNames.includes('source_item_id')) await db.runAsync('ALTER TABLE document_items ADD COLUMN source_item_id INTEGER');

    // 4. Auto-migrate customers columns
    const custCols = await db.allAsync('PRAGMA table_info(customers)');
    const custColNames = custCols.map(c => c.name);
    if (!custColNames.includes('contact_type')) await db.runAsync("ALTER TABLE customers ADD COLUMN contact_type TEXT DEFAULT 'CUSTOMER'");
    if (!custColNames.includes('entity_type')) await db.runAsync("ALTER TABLE customers ADD COLUMN entity_type TEXT DEFAULT 'JURISTIC'");
    if (!custColNames.includes('credit_days')) await db.runAsync("ALTER TABLE customers ADD COLUMN credit_days INTEGER DEFAULT 30");
    if (!custColNames.includes('business_location')) await db.runAsync("ALTER TABLE customers ADD COLUMN business_location TEXT DEFAULT 'TH'");
    if (!custColNames.includes('postal_code')) await db.runAsync("ALTER TABLE customers ADD COLUMN postal_code TEXT");
    if (!custColNames.includes('shipping_address')) await db.runAsync("ALTER TABLE customers ADD COLUMN shipping_address TEXT");
    if (!custColNames.includes('office_phone')) await db.runAsync("ALTER TABLE customers ADD COLUMN office_phone TEXT");
    if (!custColNames.includes('fax')) await db.runAsync("ALTER TABLE customers ADD COLUMN fax TEXT");
    if (!custColNames.includes('website')) await db.runAsync("ALTER TABLE customers ADD COLUMN website TEXT");
    if (!custColNames.includes('mobile_phone')) await db.runAsync("ALTER TABLE customers ADD COLUMN mobile_phone TEXT");

    // 5. Auto-migrate companies columns
    const compCols = await db.allAsync("PRAGMA table_info(companies)");
    const cColNames = compCols.map(c => c.name);
    if (!cColNames.includes('name_en')) {
        await db.runAsync("ALTER TABLE companies ADD COLUMN name_en TEXT");
    }
    if (!cColNames.includes('logo_url')) {
        await db.runAsync("ALTER TABLE companies ADD COLUMN logo_url TEXT");
    }
    if (!cColNames.includes('website')) {
        await db.runAsync("ALTER TABLE companies ADD COLUMN website TEXT");
    }

    // 6. Auto-migrate withholding_taxes columns (รองรับการแก้ไข / ยกเลิกหนังสือรับรอง 50 ทวิ)
    const whtCols = await db.allAsync("PRAGMA table_info(withholding_taxes)");
    const whtColNames = whtCols.map(c => c.name);
    if (whtCols.length > 0) {
        if (!whtColNames.includes('updated_at')) await db.runAsync("ALTER TABLE withholding_taxes ADD COLUMN updated_at DATETIME");
        if (!whtColNames.includes('cancelled_at')) await db.runAsync("ALTER TABLE withholding_taxes ADD COLUMN cancelled_at DATETIME");
        if (!whtColNames.includes('cancel_reason')) await db.runAsync("ALTER TABLE withholding_taxes ADD COLUMN cancel_reason TEXT");
        if (!whtColNames.includes('items_json')) await db.runAsync("ALTER TABLE withholding_taxes ADD COLUMN items_json TEXT");
    }

    // 7. Auto-migrate documents columns & widen CHECK constraints (CN/DN/REFUNDED + FlowAccount fields)
    const docTableDef = await db.getAsync("SELECT sql FROM sqlite_master WHERE type='table' AND name='documents'");
    const needsDocCheckWiden = docTableDef && docTableDef.sql && (!docTableDef.sql.includes('CREDIT_NOTE') || !docTableDef.sql.includes('REFUNDED'));
    if (needsDocCheckWiden) {
        console.log('Migrating documents table to support CREDIT_NOTE, DEBIT_NOTE, REFUNDED & FlowAccount fields...');
        const existingCols = (await db.allAsync('PRAGMA table_info(documents)')).map(c => c.name);
        await db.runAsync('PRAGMA foreign_keys = OFF;');
        await db.runAsync('DROP TABLE IF EXISTS documents_v2;');
        await db.runAsync(documentsTableSql('documents_v2'));
        const newCols = (await db.allAsync('PRAGMA table_info(documents_v2)')).map(c => c.name);
        const commonCols = existingCols.filter(c => newCols.includes(c));
        const colList = commonCols.join(', ');
        await db.runAsync(`INSERT INTO documents_v2 (${colList}) SELECT ${colList} FROM documents;`);
        await db.runAsync('DROP TABLE documents;');
        await db.runAsync('ALTER TABLE documents_v2 RENAME TO documents;');
        await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_type_status ON documents(doc_type, status);');
        await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_number ON documents(doc_number);');
        await db.runAsync('CREATE INDEX IF NOT EXISTS idx_docs_date ON documents(issue_date);');
        await db.runAsync('PRAGMA foreign_keys = ON;');
    }

    const docCols = await db.allAsync("PRAGMA table_info(documents)");
    const docColNames = docCols.map(c => c.name);
    if (!docColNames.includes('credit_terms')) await db.runAsync("ALTER TABLE documents ADD COLUMN credit_terms TEXT DEFAULT 'เครดิต 30 วัน'");
    if (!docColNames.includes('customer_phone')) await db.runAsync("ALTER TABLE documents ADD COLUMN customer_phone TEXT");
    if (!docColNames.includes('customer_contact')) await db.runAsync("ALTER TABLE documents ADD COLUMN customer_contact TEXT");
    if (!docColNames.includes('paid_at')) await db.runAsync("ALTER TABLE documents ADD COLUMN paid_at DATETIME");
    if (!docColNames.includes('reason_code')) await db.runAsync("ALTER TABLE documents ADD COLUMN reason_code TEXT");
    if (!docColNames.includes('reason_text')) await db.runAsync("ALTER TABLE documents ADD COLUMN reason_text TEXT");
    if (!docColNames.includes('original_doc_total')) await db.runAsync("ALTER TABLE documents ADD COLUMN original_doc_total REAL DEFAULT 0");
    if (!docColNames.includes('adjustment_type')) await db.runAsync("ALTER TABLE documents ADD COLUMN adjustment_type TEXT");
    if (!docColNames.includes('adjustment_amount')) await db.runAsync("ALTER TABLE documents ADD COLUMN adjustment_amount REAL DEFAULT 0");
    if (!docColNames.includes('currency')) await db.runAsync("ALTER TABLE documents ADD COLUMN currency TEXT DEFAULT 'THB'");
    if (!docColNames.includes('warehouse_name')) await db.runAsync("ALTER TABLE documents ADD COLUMN warehouse_name TEXT DEFAULT 'คลังสินค้า'");
    if (!docColNames.includes('show_signature')) await db.runAsync("ALTER TABLE documents ADD COLUMN show_signature INTEGER DEFAULT 1");
    if (!docColNames.includes('per_line_settings_json')) await db.runAsync("ALTER TABLE documents ADD COLUMN per_line_settings_json TEXT");
    if (!docColNames.includes('attachments_json')) await db.runAsync("ALTER TABLE documents ADD COLUMN attachments_json TEXT");

    // 7.1 Auto-migrate document_payments (widen method CHECK & add multi-channel/bank/WHT/adjustment columns)
    const dpTableDef = await db.getAsync("SELECT sql FROM sqlite_master WHERE type='table' AND name='document_payments'");
    if (dpTableDef && dpTableDef.sql && dpTableDef.sql.includes("CHECK(method IN")) {
        console.log('Migrating document_payments table for multi-channel FlowAccount payments...');
        const existingCols = (await db.allAsync('PRAGMA table_info(document_payments)')).map(c => c.name);
        await db.runAsync('PRAGMA foreign_keys = OFF;');
        await db.runAsync('DROP TABLE IF EXISTS document_payments_v2;');
        await db.runAsync(`
            CREATE TABLE document_payments_v2 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id INTEGER NOT NULL,
                paid_date TEXT NOT NULL,
                method TEXT NOT NULL DEFAULT 'TRANSFER',
                bank_account_id INTEGER,
                bank_tx_id INTEGER,
                bank_name TEXT,
                ref_no TEXT,
                amount REAL NOT NULL DEFAULT 0,
                fee_amount REAL DEFAULT 0,
                wht_rate REAL DEFAULT 0,
                wht_amount REAL DEFAULT 0,
                adjustment_type TEXT,
                adjustment_amount REAL DEFAULT 0,
                under_over_amount REAL DEFAULT 0,
                under_over_reason TEXT,
                channels_json TEXT,
                slip_url TEXT,
                attachments_json TEXT,
                notes TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
            );
        `);
        const newCols = (await db.allAsync('PRAGMA table_info(document_payments_v2)')).map(c => c.name);
        const commonCols = existingCols.filter(c => newCols.includes(c));
        const colList = commonCols.join(', ');
        await db.runAsync(`INSERT INTO document_payments_v2 (${colList}) SELECT ${colList} FROM document_payments;`);
        await db.runAsync('DROP TABLE document_payments;');
        await db.runAsync('ALTER TABLE document_payments_v2 RENAME TO document_payments;');
        await db.runAsync('PRAGMA foreign_keys = ON;');
    } else {
        const dpCols = (await db.allAsync('PRAGMA table_info(document_payments)')).map(c => c.name);
        if (dpCols.length > 0) {
            if (!dpCols.includes('bank_account_id')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN bank_account_id INTEGER');
            if (!dpCols.includes('bank_tx_id')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN bank_tx_id INTEGER');
            if (!dpCols.includes('fee_amount')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN fee_amount REAL DEFAULT 0');
            if (!dpCols.includes('wht_rate')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN wht_rate REAL DEFAULT 0');
            if (!dpCols.includes('adjustment_type')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN adjustment_type TEXT');
            if (!dpCols.includes('adjustment_amount')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN adjustment_amount REAL DEFAULT 0');
            if (!dpCols.includes('under_over_amount')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN under_over_amount REAL DEFAULT 0');
            if (!dpCols.includes('under_over_reason')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN under_over_reason TEXT');
            if (!dpCols.includes('channels_json')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN channels_json TEXT');
            if (!dpCols.includes('attachments_json')) await db.runAsync('ALTER TABLE document_payments ADD COLUMN attachments_json TEXT');
        }
    }

    // 7.2 Widen withholding_taxes form_type CHECK if needed
    const whtTableDef = await db.getAsync("SELECT sql FROM sqlite_master WHERE type='table' AND name='withholding_taxes'");
    if (whtTableDef && whtTableDef.sql && whtTableDef.sql.includes("CHECK(form_type IN")) {
        console.log('Migrating withholding_taxes table to allow all FlowAccount PND form types...');
        const existingCols = (await db.allAsync('PRAGMA table_info(withholding_taxes)')).map(c => c.name);
        await db.runAsync('PRAGMA foreign_keys = OFF;');
        await db.runAsync('DROP TABLE IF EXISTS withholding_taxes_v2;');
        await db.runAsync(`
            CREATE TABLE withholding_taxes_v2 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER NOT NULL DEFAULT 1,
                doc_number TEXT UNIQUE NOT NULL,
                book_number TEXT DEFAULT '01',
                doc_date TEXT NOT NULL,
                form_type TEXT DEFAULT 'ภ.ง.ด.53',
                sequence_no TEXT DEFAULT '1',
                payer_tax_id TEXT NOT NULL DEFAULT '0105565160161',
                payer_name TEXT NOT NULL DEFAULT 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด',
                payer_address TEXT NOT NULL,
                payee_type TEXT DEFAULT 'juristic',
                payee_tax_id TEXT NOT NULL,
                payee_name TEXT NOT NULL,
                payee_address TEXT NOT NULL,
                income_type TEXT NOT NULL,
                payment_date TEXT NOT NULL,
                income_amount REAL NOT NULL DEFAULT 0,
                tax_rate REAL NOT NULL DEFAULT 3,
                tax_amount REAL NOT NULL DEFAULT 0,
                tax_condition TEXT DEFAULT 'withheld',
                ref_expense_number TEXT,
                items_json TEXT,
                meta_json TEXT,
                status TEXT DEFAULT 'COMPLETED',
                cancelled_at DATETIME,
                cancel_reason TEXT,
                updated_at DATETIME,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(company_id) REFERENCES companies(id)
            );
        `);
        const newCols = (await db.allAsync('PRAGMA table_info(withholding_taxes_v2)')).map(c => c.name);
        const commonCols = existingCols.filter(c => newCols.includes(c));
        const colList = commonCols.join(', ');
        await db.runAsync(`INSERT INTO withholding_taxes_v2 (${colList}) SELECT ${colList} FROM withholding_taxes;`);
        await db.runAsync('DROP TABLE withholding_taxes;');
        await db.runAsync('ALTER TABLE withholding_taxes_v2 RENAME TO withholding_taxes;');
        await db.runAsync('PRAGMA foreign_keys = ON;');
    }

    // 7.3 Ensure withholding_taxes.meta_json & companies.branding_json exist
    const whtMetaCols = (await db.allAsync('PRAGMA table_info(withholding_taxes)')).map(c => c.name);
    if (whtMetaCols.length > 0 && !whtMetaCols.includes('meta_json')) {
        await db.runAsync('ALTER TABLE withholding_taxes ADD COLUMN meta_json TEXT');
    }
    const compBrandingCols = (await db.allAsync('PRAGMA table_info(companies)')).map(c => c.name);
    if (compBrandingCols.length > 0 && !compBrandingCols.includes('branding_json')) {
        await db.runAsync('ALTER TABLE companies ADD COLUMN branding_json TEXT');
    }

    // 8. Auto-migrate channel_orders columns (รองรับ line_user_id)
    const chOrderCols = await db.allAsync("PRAGMA table_info(channel_orders)");
    if (chOrderCols.length > 0) {
        const chColNames = chOrderCols.map(c => c.name);
        if (!chColNames.includes('line_user_id')) {
            await db.runAsync("ALTER TABLE channel_orders ADD COLUMN line_user_id TEXT");
        }
    }

    // 9. Auto-migrate expenses & expense_items columns (รองรับ FlowAccount Advance Expense Flow)
    const expTableDef = await db.getAsync("SELECT sql FROM sqlite_master WHERE type='table' AND name='expenses'");
    if (expTableDef && expTableDef.sql && expTableDef.sql.includes("CHECK(payment_status IN")) {
        console.log('Migrating expenses table to allow FlowAccount Advance statuses...');
        const existingCols = (await db.allAsync('PRAGMA table_info(expenses)')).map(c => c.name);
        await db.runAsync('PRAGMA foreign_keys = OFF;');
        await db.runAsync('DROP TABLE IF EXISTS expenses_v2;');
        await db.runAsync(`
            CREATE TABLE expenses_v2 (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER NOT NULL DEFAULT 1,
                doc_number TEXT UNIQUE NOT NULL,
                transaction_date TEXT NOT NULL,
                due_date TEXT,
                credit_days INTEGER DEFAULT 0,
                ref_doc_number TEXT,
                ref_po_number TEXT,
                project_name TEXT,
                currency TEXT DEFAULT 'THB',
                vendor_name TEXT NOT NULL,
                vendor_tax_id TEXT,
                vendor_branch TEXT DEFAULT 'สำนักงานใหญ่',
                vendor_address TEXT,
                category TEXT NOT NULL,
                payment_status TEXT DEFAULT 'UNPAID',
                payment_method TEXT,
                paid_amount REAL DEFAULT 0,
                balance_due REAL DEFAULT 0,
                paid_date TEXT,
                payment_ref TEXT,
                subtotal REAL NOT NULL DEFAULT 0,
                discount_type TEXT DEFAULT 'percent',
                discount_value REAL DEFAULT 0,
                discount_amount REAL DEFAULT 0,
                vat_type TEXT DEFAULT 'exclude',
                vat_rate REAL DEFAULT 7,
                vat_amount REAL DEFAULT 0,
                wht_type TEXT DEFAULT '0',
                wht_rate REAL DEFAULT 0,
                wht_amount REAL DEFAULT 0,
                net_total REAL NOT NULL DEFAULT 0,
                tax_invoice_no TEXT,
                tax_invoice_date TEXT,
                tax_invoice_form TEXT DEFAULT 'ภ.พ.30',
                tax_invoice_url TEXT,
                wht_cert_id INTEGER,
                slip_url TEXT,
                attachments_json TEXT,
                per_line_settings_json TEXT,
                remarks TEXT,
                internal_notes TEXT,
                updated_at DATETIME,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(company_id) REFERENCES companies(id)
            );
        `);
        const newCols = (await db.allAsync('PRAGMA table_info(expenses_v2)')).map(c => c.name);
        const commonCols = existingCols.filter(c => newCols.includes(c));
        const colList = commonCols.join(', ');
        await db.runAsync(`INSERT INTO expenses_v2 (${colList}) SELECT ${colList} FROM expenses;`);
        await db.runAsync('DROP TABLE expenses;');
        await db.runAsync('ALTER TABLE expenses_v2 RENAME TO expenses;');
        await db.runAsync('PRAGMA foreign_keys = ON;');
    }

    const expCols = await db.allAsync("PRAGMA table_info(expenses)");
    if (expCols.length > 0) {
        const expColNames = expCols.map(c => c.name);
        if (!expColNames.includes('credit_days')) await db.runAsync("ALTER TABLE expenses ADD COLUMN credit_days INTEGER DEFAULT 0");
        if (!expColNames.includes('project_name')) await db.runAsync("ALTER TABLE expenses ADD COLUMN project_name TEXT");
        if (!expColNames.includes('paid_amount')) await db.runAsync("ALTER TABLE expenses ADD COLUMN paid_amount REAL DEFAULT 0");
        if (!expColNames.includes('balance_due')) await db.runAsync("ALTER TABLE expenses ADD COLUMN balance_due REAL DEFAULT 0");
        if (!expColNames.includes('paid_date')) await db.runAsync("ALTER TABLE expenses ADD COLUMN paid_date TEXT");
        if (!expColNames.includes('payment_ref')) await db.runAsync("ALTER TABLE expenses ADD COLUMN payment_ref TEXT");
        if (!expColNames.includes('tax_invoice_no')) await db.runAsync("ALTER TABLE expenses ADD COLUMN tax_invoice_no TEXT");
        if (!expColNames.includes('tax_invoice_date')) await db.runAsync("ALTER TABLE expenses ADD COLUMN tax_invoice_date TEXT");
        if (!expColNames.includes('tax_invoice_form')) await db.runAsync("ALTER TABLE expenses ADD COLUMN tax_invoice_form TEXT DEFAULT 'ภ.พ.30'");
        if (!expColNames.includes('tax_invoice_url')) await db.runAsync("ALTER TABLE expenses ADD COLUMN tax_invoice_url TEXT");
        if (!expColNames.includes('wht_cert_id')) await db.runAsync("ALTER TABLE expenses ADD COLUMN wht_cert_id INTEGER");
        if (!expColNames.includes('updated_at')) await db.runAsync("ALTER TABLE expenses ADD COLUMN updated_at DATETIME");
        if (!expColNames.includes('currency')) await db.runAsync("ALTER TABLE expenses ADD COLUMN currency TEXT DEFAULT 'THB'");
        if (!expColNames.includes('discount_type')) await db.runAsync("ALTER TABLE expenses ADD COLUMN discount_type TEXT DEFAULT 'percent'");
        if (!expColNames.includes('discount_value')) await db.runAsync("ALTER TABLE expenses ADD COLUMN discount_value REAL DEFAULT 0");
        if (!expColNames.includes('discount_amount')) await db.runAsync("ALTER TABLE expenses ADD COLUMN discount_amount REAL DEFAULT 0");
        if (!expColNames.includes('internal_notes')) await db.runAsync("ALTER TABLE expenses ADD COLUMN internal_notes TEXT");
        if (!expColNames.includes('attachments_json')) await db.runAsync("ALTER TABLE expenses ADD COLUMN attachments_json TEXT");
        if (!expColNames.includes('per_line_settings_json')) await db.runAsync("ALTER TABLE expenses ADD COLUMN per_line_settings_json TEXT");
        if (!expColNames.includes('ref_po_number')) await db.runAsync("ALTER TABLE expenses ADD COLUMN ref_po_number TEXT");
        // Backfill balance_due for existing unpaid expenses
        await db.runAsync("UPDATE expenses SET balance_due = CASE WHEN payment_status = 'PAID' THEN 0 ELSE MAX(0, net_total - COALESCE(paid_amount, 0)) END WHERE balance_due IS NULL OR (balance_due = 0 AND payment_status != 'PAID' AND net_total > COALESCE(paid_amount, 0))");
    }

    const expItemCols = await db.allAsync("PRAGMA table_info(expense_items)");
    if (expItemCols.length > 0) {
        const expItemColNames = expItemCols.map(c => c.name);
        if (!expItemColNames.includes('quantity')) await db.runAsync("ALTER TABLE expense_items ADD COLUMN quantity REAL DEFAULT 1");
        if (!expItemColNames.includes('unit')) await db.runAsync("ALTER TABLE expense_items ADD COLUMN unit TEXT DEFAULT 'รายการ'");
        if (!expItemColNames.includes('unit_price')) await db.runAsync("ALTER TABLE expense_items ADD COLUMN unit_price REAL DEFAULT 0");
    }
}

module.exports = {
    migrateDocumentsTable,
    runColumnMigrations
};
