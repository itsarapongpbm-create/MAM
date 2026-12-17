/**
 * Database Module Facade
 * รวมศูนย์การเชื่อมต่อฐานข้อมูล ตาราง ไมเกรชัน การรันเลขที่เอกสาร และข้อมูลเริ่มต้น
 * รองรับทั้ง PostgreSQL (Engine หลัก) และ SQLite (Auto-Fallback)
 */

const db = require('./config/db');
const { createTables } = require('./models/schema');
const { createPayrollTables } = require('./models/payroll-schema');
const { migrateDocumentsTable, runColumnMigrations } = require('./models/migrations');
const { syncDocumentSequences, getNextDocNumber, peekNextDocNumber } = require('./models/sequences');
const { recordStatusLog } = require('./services/audit.service');
const { seedInitialData } = require('./models/seed');

// ฟังก์ชันหลักสำหรับเริ่มต้นฐานข้อมูลเมื่อเซิร์ฟเวอร์เปิดทำงาน
async function initDatabase() {
    if (db.pool) {
        try {
            const testRes = await db.pool.query('SELECT current_database() as db_name, version()');
            console.log(`Connected to PostgreSQL database: [${testRes.rows[0].db_name}]`);

            // Ensure essential tables/columns exist on PostgreSQL even if initialized from an older volume
            await db.pool.query(`
                CREATE TABLE IF NOT EXISTS hamper_batch_orders (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    order_number VARCHAR(50) UNIQUE NOT NULL,
                    customer_name VARCHAR(255),
                    event_name VARCHAR(255),
                    order_date VARCHAR(20),
                    due_date VARCHAR(20),
                    status VARCHAR(30) DEFAULT 'PENDING',
                    total_hampers INTEGER DEFAULT 0,
                    total_sales NUMERIC(14, 2) DEFAULT 0,
                    total_cost NUMERIC(14, 2) DEFAULT 0,
                    items_json TEXT,
                    sourcing_json TEXT,
                    remarks TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS bank_accounts (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    account_code VARCHAR(50) UNIQUE,
                    account_name VARCHAR(255) NOT NULL,
                    bank_code VARCHAR(30) NOT NULL,
                    account_number VARCHAR(50),
                    branch_name VARCHAR(150),
                    account_type VARCHAR(30) DEFAULT 'SAVINGS',
                    opening_balance NUMERIC(14, 2) DEFAULT 0,
                    current_balance NUMERIC(14, 2) DEFAULT 0,
                    promptpay_id VARCHAR(50),
                    is_default SMALLINT DEFAULT 0,
                    color VARCHAR(30),
                    status VARCHAR(20) DEFAULT 'ACTIVE',
                    notes TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS bank_transactions (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
                    transaction_date VARCHAR(20) NOT NULL,
                    transaction_time VARCHAR(20),
                    type VARCHAR(30) NOT NULL,
                    amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    fee NUMERIC(14, 2) DEFAULT 0,
                    balance_after NUMERIC(14, 2) DEFAULT 0,
                    channel VARCHAR(30) DEFAULT 'TRANSFER',
                    ref_doc_type VARCHAR(30),
                    ref_doc_id INTEGER,
                    ref_number VARCHAR(100),
                    payer_payee_name VARCHAR(255),
                    description TEXT,
                    slip_url TEXT,
                    is_reconciled SMALLINT DEFAULT 0,
                    reconciled_at TIMESTAMPTZ,
                    created_by VARCHAR(100) DEFAULT 'Admin',
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS internal_transfers (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    transfer_number VARCHAR(50) UNIQUE NOT NULL,
                    from_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
                    to_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
                    amount NUMERIC(14, 2) NOT NULL,
                    fee NUMERIC(14, 2) DEFAULT 0,
                    transfer_date VARCHAR(20) NOT NULL,
                    transfer_time VARCHAR(20),
                    slip_url TEXT,
                    note TEXT,
                    created_by VARCHAR(100) DEFAULT 'Admin',
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
                CREATE TABLE IF NOT EXISTS channel_orders (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    order_number VARCHAR(50) UNIQUE NOT NULL,
                    channel VARCHAR(30) NOT NULL DEFAULT 'WEB',
                    external_order_id VARCHAR(100),
                    status VARCHAR(30) NOT NULL DEFAULT 'PENDING_PAYMENT',
                    payment_method VARCHAR(40) NOT NULL DEFAULT 'PROMPTPAY_MANUAL',
                    payment_provider VARCHAR(40) NOT NULL DEFAULT 'MANUAL_TRANSFER',
                    payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
                    slip_url TEXT,
                    slip_uploaded_at VARCHAR(40),
                    reserved_until VARCHAR(40),
                    customer_name VARCHAR(255) NOT NULL,
                    customer_phone VARCHAR(50),
                    customer_email VARCHAR(255),
                    delivery_method VARCHAR(30) DEFAULT 'delivery',
                    recipient_name VARCHAR(255),
                    recipient_phone VARCHAR(50),
                    shipping_address TEXT,
                    pinned_lat DOUBLE PRECISION,
                    pinned_lng DOUBLE PRECISION,
                    delivery_date VARCHAR(40),
                    delivery_time_slot VARCHAR(100),
                    delivery_instructions TEXT,
                    greeting_card_json TEXT,
                    need_tax_invoice SMALLINT DEFAULT 0,
                    tax_invoice_json TEXT,
                    coupon_code VARCHAR(50),
                    subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    shipping_fee NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    linked_document_id INTEGER,
                    linked_bank_tx_id INTEGER,
                    tracking_number VARCHAR(120),
                    delivery_note TEXT,
                    verified_by VARCHAR(100),
                    verified_at VARCHAR(40),
                    paid_at VARCHAR(40),
                    cancel_reason TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS channel_order_items (
                    id SERIAL PRIMARY KEY,
                    order_id INTEGER NOT NULL REFERENCES channel_orders(id) ON DELETE CASCADE,
                    sku VARCHAR(80),
                    external_product_id VARCHAR(120),
                    product_name VARCHAR(255) NOT NULL,
                    stock_mode VARCHAR(30) NOT NULL DEFAULT 'PREORDER',
                    quantity NUMERIC(14, 2) NOT NULL DEFAULT 1,
                    unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    total_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    deduction_plan_json TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS stock_reservations (
                    id SERIAL PRIMARY KEY,
                    order_id INTEGER NOT NULL REFERENCES channel_orders(id) ON DELETE CASCADE,
                    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                    sku VARCHAR(80),
                    qty NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    reservation_type VARCHAR(30) NOT NULL DEFAULT 'ASSEMBLED',
                    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
                    expires_at VARCHAR(40),
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_stock_res_prod_status ON stock_reservations(product_id, status);
                CREATE INDEX IF NOT EXISTS idx_channel_orders_status ON channel_orders(status);
                CREATE INDEX IF NOT EXISTS idx_channel_orders_channel ON channel_orders(channel);
                ALTER TABLE channel_orders ADD COLUMN IF NOT EXISTS line_user_id VARCHAR(100);
                CREATE TABLE IF NOT EXISTS channel_connections (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    channel VARCHAR(30) UNIQUE NOT NULL,
                    shop_id VARCHAR(100),
                    shop_name VARCHAR(255),
                    status VARCHAR(30) NOT NULL DEFAULT 'DISCONNECTED',
                    access_token TEXT,
                    refresh_token TEXT,
                    token_expires_at VARCHAR(40),
                    refresh_expires_at VARCHAR(40),
                    config_json TEXT,
                    last_sync_at VARCHAR(40),
                    last_error TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS channel_sku_mappings (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    channel VARCHAR(30) NOT NULL DEFAULT 'SHOPEE',
                    mam_sku VARCHAR(80) NOT NULL,
                    external_item_id VARCHAR(100) NOT NULL,
                    external_model_id VARCHAR(100) DEFAULT '0',
                    external_title VARCHAR(255),
                    stock_mode VARCHAR(30) NOT NULL DEFAULT 'ASSEMBLED_PLUS_BOM',
                    buffer_stock INTEGER NOT NULL DEFAULT 0,
                    sync_enabled SMALLINT NOT NULL DEFAULT 1,
                    last_synced_stock INTEGER,
                    last_synced_at VARCHAR(40),
                    last_sync_error TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(channel, external_item_id, external_model_id)
                );
                CREATE TABLE IF NOT EXISTS stock_sync_logs (
                    id SERIAL PRIMARY KEY,
                    channel VARCHAR(30) NOT NULL,
                    direction VARCHAR(20) NOT NULL DEFAULT 'OUTBOUND',
                    mam_sku VARCHAR(80),
                    external_ref VARCHAR(120),
                    pushed_stock INTEGER,
                    status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
                    message TEXT,
                    payload_json TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_sku_map_mam_sku ON channel_sku_mappings(mam_sku);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS credit_days INTEGER DEFAULT 0;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS project_name VARCHAR(255);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_date VARCHAR(20);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_ref VARCHAR(150);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tax_invoice_no VARCHAR(100);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tax_invoice_date VARCHAR(20);
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tax_invoice_form VARCHAR(20) DEFAULT 'ภ.พ.30';
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tax_invoice_url TEXT;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS wht_cert_id INTEGER;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
                ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS quantity NUMERIC(14, 2) DEFAULT 1;
                ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS unit VARCHAR(50) DEFAULT 'รายการ';
                ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE withholding_taxes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
                ALTER TABLE withholding_taxes ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
                ALTER TABLE withholding_taxes ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
                ALTER TABLE withholding_taxes ADD COLUMN IF NOT EXISTS items_json TEXT;
                ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_doc_type_check;
                ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
                ALTER TABLE document_payments DROP CONSTRAINT IF EXISTS document_payments_method_check;
                ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_payment_status_check;
                ALTER TABLE withholding_taxes DROP CONSTRAINT IF EXISTS withholding_taxes_form_type_check;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS reason_code VARCHAR(80);
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS reason_text TEXT;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS original_doc_total NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS adjustment_type VARCHAR(80);
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS adjustment_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT 'THB';
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(120) DEFAULT 'คลังสินค้า';
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS show_signature SMALLINT DEFAULT 1;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS per_line_settings_json TEXT;
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS attachments_json TEXT;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS bank_account_id INTEGER;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS bank_tx_id INTEGER;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS fee_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS wht_rate NUMERIC(6, 2) DEFAULT 0;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS adjustment_type VARCHAR(80);
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS adjustment_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS under_over_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS under_over_reason TEXT;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS channels_json TEXT;
                ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS attachments_json TEXT;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS balance_due NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT 'THB';
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS discount_type VARCHAR(20) DEFAULT 'percent';
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS discount_value NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14, 2) DEFAULT 0;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS internal_notes TEXT;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS attachments_json TEXT;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS per_line_settings_json TEXT;
                ALTER TABLE expenses ADD COLUMN IF NOT EXISTS ref_po_number VARCHAR(100);
                ALTER TABLE withholding_taxes ADD COLUMN IF NOT EXISTS meta_json TEXT;
                ALTER TABLE companies ADD COLUMN IF NOT EXISTS branding_json TEXT;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_hash TEXT;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires_at TIMESTAMPTZ;
                CREATE TABLE IF NOT EXISTS expense_payments (
                    id SERIAL PRIMARY KEY,
                    expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
                    payment_voucher_id INTEGER,
                    paid_date VARCHAR(20) NOT NULL,
                    method VARCHAR(40) NOT NULL DEFAULT 'TRANSFER',
                    bank_account_id INTEGER,
                    bank_tx_id INTEGER,
                    bank_name VARCHAR(150),
                    ref_no VARCHAR(150),
                    amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    fee_amount NUMERIC(14, 2) DEFAULT 0,
                    wht_rate NUMERIC(6, 2) DEFAULT 0,
                    wht_amount NUMERIC(14, 2) DEFAULT 0,
                    under_over_amount NUMERIC(14, 2) DEFAULT 0,
                    under_over_reason TEXT,
                    channels_json TEXT,
                    slip_url TEXT,
                    attachments_json TEXT,
                    notes TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS expense_status_logs (
                    id SERIAL PRIMARY KEY,
                    expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
                    action VARCHAR(60) NOT NULL,
                    from_status VARCHAR(40),
                    to_status VARCHAR(40),
                    user_id INTEGER,
                    reason TEXT,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS payment_vouchers (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    doc_number VARCHAR(50) UNIQUE NOT NULL,
                    issue_date VARCHAR(20) NOT NULL,
                    pay_before_date VARCHAR(20),
                    vendor_name VARCHAR(255) NOT NULL,
                    vendor_tax_id VARCHAR(30),
                    vendor_branch VARCHAR(100) DEFAULT 'สำนักงานใหญ่',
                    vendor_address TEXT,
                    total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    wht_amount NUMERIC(14, 2) DEFAULT 0,
                    net_pay_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    paid_amount NUMERIC(14, 2) DEFAULT 0,
                    status VARCHAR(30) DEFAULT 'WAITING',
                    payment_method VARCHAR(60),
                    bank_account_id INTEGER,
                    paid_date VARCHAR(20),
                    payment_ref VARCHAR(150),
                    channels_json TEXT,
                    slip_url TEXT,
                    remarks TEXT,
                    updated_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS payment_voucher_items (
                    id SERIAL PRIMARY KEY,
                    voucher_id INTEGER NOT NULL REFERENCES payment_vouchers(id) ON DELETE CASCADE,
                    expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
                    expense_doc_number VARCHAR(60),
                    pay_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
                    wht_amount NUMERIC(14, 2) DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS accounting_periods (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
                    period VARCHAR(7) NOT NULL,
                    status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
                    locked_by INTEGER,
                    locked_by_name VARCHAR(150),
                    locked_at TIMESTAMPTZ,
                    unlocked_by INTEGER,
                    unlocked_by_name VARCHAR(150),
                    unlocked_at TIMESTAMPTZ,
                    notes TEXT,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(company_id, period)
                );
                CREATE TABLE IF NOT EXISTS system_audit_logs (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1,
                    user_id INTEGER,
                    user_name VARCHAR(150),
                    user_role VARCHAR(30),
                    action VARCHAR(80) NOT NULL,
                    entity_type VARCHAR(60) NOT NULL,
                    entity_id VARCHAR(60),
                    entity_ref VARCHAR(120),
                    summary TEXT,
                    details_json TEXT,
                    ip_address VARCHAR(80),
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_system_audit_created ON system_audit_logs(created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_system_audit_entity ON system_audit_logs(entity_type, action);
                CREATE TABLE IF NOT EXISTS document_share_links (
                    id SERIAL PRIMARY KEY,
                    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                    token_hash VARCHAR(128) UNIQUE NOT NULL,
                    expires_at TIMESTAMPTZ NOT NULL,
                    revoked_at TIMESTAMPTZ,
                    created_by INTEGER,
                    created_by_name VARCHAR(150),
                    view_count INTEGER NOT NULL DEFAULT 0,
                    last_viewed_at TIMESTAMPTZ,
                    customer_approved_at TIMESTAMPTZ,
                    customer_approver_name VARCHAR(200),
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS email_queue (
                    id SERIAL PRIMARY KEY,
                    company_id INTEGER NOT NULL DEFAULT 1,
                    campaign_name VARCHAR(255),
                    to_email VARCHAR(255) NOT NULL,
                    recipient_company VARCHAR(255),
                    recipient_contact VARCHAR(255),
                    subject TEXT NOT NULL,
                    html_body TEXT NOT NULL,
                    attachments_json TEXT,
                    status VARCHAR(40) NOT NULL DEFAULT 'PENDING',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL DEFAULT 3,
                    next_attempt_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                    last_error TEXT,
                    provider VARCHAR(40),
                    created_by VARCHAR(150),
                    sent_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS email_unsubscribes (
                    id SERIAL PRIMARY KEY,
                    email VARCHAR(255) UNIQUE NOT NULL,
                    reason TEXT,
                    unsubscribed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_docs_issue_date ON documents(issue_date);
                CREATE INDEX IF NOT EXISTS idx_docs_due_date ON documents(due_date);
                CREATE INDEX IF NOT EXISTS idx_docs_customer_name ON documents(customer_name);
                CREATE INDEX IF NOT EXISTS idx_exp_tx_date ON expenses(transaction_date);
                CREATE INDEX IF NOT EXISTS idx_exp_due_date ON expenses(due_date);
                CREATE INDEX IF NOT EXISTS idx_exp_status ON expenses(payment_status);
                CREATE INDEX IF NOT EXISTS idx_wht_pay_date ON withholding_taxes(payment_date);
                CREATE INDEX IF NOT EXISTS idx_doc_share_doc ON document_share_links(document_id);
                CREATE INDEX IF NOT EXISTS idx_email_queue_status ON email_queue(status, next_attempt_at);
            `);

            await createPayrollTables(db);
            await syncDocumentSequences(db);
            await seedInitialData(db);
            return;
        } catch (err) {
            if (db.isStrictPostgres && db.isStrictPostgres()) {
                console.error(`[CRITICAL] Cannot connect to PostgreSQL in production (${err.code || err.message}). SQLite fallback is disabled to prevent split-brain data loss.`);
                throw err;
            }
            console.warn(`[NOTICE] PostgreSQL on Docker is starting or paused (${err.code || err.message}).`);
            console.log(`[INFO] Auto-switched to SQLite fallback mode (Development Mode).`);
            db.switchToSqlite();
        }
    }

    // ทำงานบน SQLite
    await db.runAsync('PRAGMA foreign_keys = ON;');
    await createTables(db);
    await migrateDocumentsTable(db);
    await runColumnMigrations(db);
    await syncDocumentSequences(db);
    await seedInitialData(db);
}

module.exports = {
    db,
    initDatabase,
    getNextDocNumber,
    peekNextDocNumber,
    recordStatusLog
};
