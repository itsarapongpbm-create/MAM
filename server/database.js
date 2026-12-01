/**
 * Database Module Facade
 * รวมศูนย์การเชื่อมต่อฐานข้อมูล ตาราง ไมเกรชัน การรันเลขที่เอกสาร และข้อมูลเริ่มต้น
 * รองรับทั้ง PostgreSQL (Engine หลัก) และ SQLite (Auto-Fallback)
 */

const db = require('./config/db');
const { createTables } = require('./models/schema');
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
            `);

            await syncDocumentSequences(db);
            return;
        } catch (err) {
            console.warn(`[NOTICE] PostgreSQL on Docker is starting or paused (${err.code || err.message}).`);
            console.log(`[INFO] Auto-switched to SQLite fallback mode so the system stays 100% online.`);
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
