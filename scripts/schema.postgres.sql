-- ==============================================================================
-- Giftory PostgreSQL Schema (Modern Relational Architecture)
-- Target: PostgreSQL 16+ on Docker (giftory_db)
-- ==============================================================================

-- Drop existing tables in reverse dependency order if recreating
DROP TABLE IF EXISTS hamper_batch_orders CASCADE;
DROP TABLE IF EXISTS internal_transfers CASCADE;
DROP TABLE IF EXISTS bank_transactions CASCADE;
DROP TABLE IF EXISTS bank_accounts CASCADE;
DROP TABLE IF EXISTS email_campaign_logs CASCADE;
DROP TABLE IF EXISTS email_inbox_cache CASCADE;
DROP TABLE IF EXISTS gift_set_items CASCADE;
DROP TABLE IF EXISTS gift_sets CASCADE;
DROP TABLE IF EXISTS document_status_logs CASCADE;
DROP TABLE IF EXISTS document_payments CASCADE;
DROP TABLE IF EXISTS document_links CASCADE;
DROP TABLE IF EXISTS document_sequences CASCADE;
DROP TABLE IF EXISTS document_items CASCADE;
DROP TABLE IF EXISTS documents CASCADE;
DROP TABLE IF EXISTS stock_movements CASCADE;
DROP TABLE IF EXISTS inventory_movements CASCADE;
DROP TABLE IF EXISTS withholding_taxes CASCADE;
DROP TABLE IF EXISTS expense_items CASCADE;
DROP TABLE IF EXISTS expenses CASCADE;
DROP TABLE IF EXISTS products CASCADE;
DROP TABLE IF EXISTS customers CASCADE;
DROP TABLE IF EXISTS users CASCADE;
DROP TABLE IF EXISTS companies CASCADE;

-- 1. ตารางบริษัท/กิจการ (Companies)
CREATE TABLE companies (
    id SERIAL PRIMARY KEY,
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    name_en VARCHAR(255),
    logo_url TEXT,
    tax_id VARCHAR(20) NOT NULL,
    branch VARCHAR(100) DEFAULT 'สำนักงานใหญ่',
    address TEXT NOT NULL,
    phone VARCHAR(50),
    email VARCHAR(100),
    website VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 2. ตารางผู้ใช้งานระบบ (Users)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    username VARCHAR(100) UNIQUE,
    email VARCHAR(255) UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'SALES' CHECK(role IN ('ADMIN', 'ACCOUNTANT', 'SALES', 'CUSTOMER')),
    requested_role VARCHAR(20),
    phone VARCHAR(50),
    avatar TEXT,
    avatar_url TEXT,
    status VARCHAR(20) DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'INACTIVE', 'PENDING', 'REJECTED')),
    approval_token TEXT,
    last_login TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 3. ตารางลูกค้าและคู่ค้า (Customers & Vendors)
CREATE TABLE customers (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    code VARCHAR(50) UNIQUE,
    name VARCHAR(255) NOT NULL,
    contact_type VARCHAR(20) DEFAULT 'CUSTOMER',
    entity_type VARCHAR(20) DEFAULT 'JURISTIC',
    credit_days INTEGER DEFAULT 30,
    credit_terms VARCHAR(100) DEFAULT 'เครดิต 30 วัน',
    business_location VARCHAR(10) DEFAULT 'TH',
    tax_id VARCHAR(20),
    branch VARCHAR(100) DEFAULT 'สำนักงานใหญ่',
    address TEXT,
    postal_code VARCHAR(20),
    shipping_address TEXT,
    office_phone VARCHAR(50),
    phone VARCHAR(50),
    mobile_phone VARCHAR(50),
    fax VARCHAR(50),
    website VARCHAR(255),
    contact_person VARCHAR(255),
    email VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 4. ตารางสินค้าและบริการ (Products & Services)
CREATE TABLE products (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    code VARCHAR(100) UNIQUE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) DEFAULT 'SERVICE' CHECK(type IN ('PRODUCT', 'SERVICE')),
    category VARCHAR(100) DEFAULT 'ทั่วไป',
    description TEXT,
    unit VARCHAR(50) DEFAULT 'ชิ้น',
    unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
    cost_price NUMERIC(14, 2) DEFAULT 0,
    quantity_on_hand NUMERIC(14, 2) DEFAULT 0,
    stock_quantity NUMERIC(14, 2) DEFAULT 0,
    min_stock_level NUMERIC(14, 2) DEFAULT 5,
    min_stock NUMERIC(14, 2) DEFAULT 5,
    image_url TEXT,
    vat_rate NUMERIC(5, 2) DEFAULT 7,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 5. ตารางชุดกระเช้าของขวัญ (Gift Sets & Hampers)
CREATE TABLE gift_sets (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    theme VARCHAR(100),
    selling_price NUMERIC(14, 2) DEFAULT 0,
    cost_price NUMERIC(14, 2) DEFAULT 0,
    packaging_desc TEXT,
    ribbon_desc TEXT,
    image_url TEXT,
    status VARCHAR(20) DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 6. ตารางสูตรส่วนประกอบในชุดกระเช้า (Gift Set Items / Recipe / BOM)
CREATE TABLE gift_set_items (
    id SERIAL PRIMARY KEY,
    gift_set_id INTEGER NOT NULL REFERENCES gift_sets(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    item_name VARCHAR(255) NOT NULL,
    quantity NUMERIC(14, 2) DEFAULT 1,
    unit_cost NUMERIC(14, 2) DEFAULT 0,
    unit_price NUMERIC(14, 2) DEFAULT 0,
    notes TEXT
);

-- 7. ตารางเอกสารบัญชี (Documents - QT, INV, RE, BL, PO, etc.)
CREATE TABLE documents (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    doc_type VARCHAR(30) NOT NULL,
    doc_number VARCHAR(50) UNIQUE,
    issue_date VARCHAR(20) NOT NULL,
    due_date VARCHAR(20),
    ref_doc_number VARCHAR(50),
    customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
    customer_name VARCHAR(255) NOT NULL,
    customer_tax_id VARCHAR(20),
    customer_branch VARCHAR(100),
    customer_address TEXT,
    customer_phone VARCHAR(50),
    customer_contact VARCHAR(255),
    salesperson VARCHAR(100),
    subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount_type VARCHAR(20) DEFAULT 'fixed',
    discount_value NUMERIC(14, 2) DEFAULT 0,
    discount_amount NUMERIC(14, 2) DEFAULT 0,
    vat_type VARCHAR(20) DEFAULT 'exclude',
    vat_amount NUMERIC(14, 2) DEFAULT 0,
    wht_type VARCHAR(20) DEFAULT '0',
    wht_rate NUMERIC(5, 2) DEFAULT 0,
    wht_amount NUMERIC(14, 2) DEFAULT 0,
    grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    status VARCHAR(30) DEFAULT 'DRAFT',
    remarks TEXT,
    terms TEXT,
    is_tax_invoice SMALLINT DEFAULT 0,
    valid_until VARCHAR(20),
    credit_days INTEGER DEFAULT 30,
    credit_terms VARCHAR(100) DEFAULT 'เครดิต 30 วัน',
    project_name VARCHAR(255),
    paid_amount NUMERIC(14, 2) DEFAULT 0,
    balance_due NUMERIC(14, 2) DEFAULT 0,
    seller_snapshot TEXT,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    issued_at TIMESTAMPTZ,
    approved_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    updated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 8. ตารางรายการสินค้าในเอกสาร (Document Items)
CREATE TABLE document_items (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    row_order INTEGER DEFAULT 1,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    source_item_id INTEGER,
    item_name VARCHAR(255) NOT NULL,
    description TEXT,
    quantity NUMERIC(14, 2) NOT NULL DEFAULT 1,
    unit VARCHAR(50) DEFAULT 'ชิ้น',
    unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount NUMERIC(14, 2) DEFAULT 0,
    vat_rate NUMERIC(5, 2) DEFAULT 7,
    total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0
);

-- 9. ตารางตัวนับรันเลขที่เอกสาร (Document Sequences)
CREATE TABLE document_sequences (
    company_id INTEGER NOT NULL,
    doc_type VARCHAR(30) NOT NULL,
    period VARCHAR(20) NOT NULL,
    last_no INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (company_id, doc_type, period)
);

-- 10. ตารางความเชื่อมโยงระหว่างเอกสาร (Document Links เช่น QT -> INV -> RE)
CREATE TABLE document_links (
    id SERIAL PRIMARY KEY,
    source_doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    target_doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    link_type VARCHAR(30) NOT NULL,
    amount NUMERIC(14, 2) DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_doc_id, target_doc_id)
);

-- 11. ตารางประวัติการรับชำระเงิน (Document Payments)
CREATE TABLE document_payments (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    paid_date VARCHAR(20) NOT NULL,
    method VARCHAR(30) NOT NULL DEFAULT 'TRANSFER',
    bank_name VARCHAR(100),
    ref_no VARCHAR(100),
    amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    wht_amount NUMERIC(14, 2) DEFAULT 0,
    slip_url TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 12. ตารางประวัติการเปลี่ยนสถานะเอกสาร Audit Log (Document Status Logs)
CREATE TABLE document_status_logs (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    action VARCHAR(50) NOT NULL,
    from_status VARCHAR(30),
    to_status VARCHAR(30),
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 13. ตารางค่าใช้จ่าย (Expenses)
CREATE TABLE expenses (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    doc_number VARCHAR(50) UNIQUE NOT NULL,
    transaction_date VARCHAR(20) NOT NULL,
    due_date VARCHAR(20),
    ref_doc_number VARCHAR(50),
    vendor_name VARCHAR(255) NOT NULL,
    vendor_tax_id VARCHAR(20),
    vendor_branch VARCHAR(100) DEFAULT 'สำนักงานใหญ่',
    vendor_address TEXT,
    category VARCHAR(100) NOT NULL,
    payment_status VARCHAR(20) DEFAULT 'PAID',
    payment_method VARCHAR(50),
    subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    vat_type VARCHAR(20) DEFAULT 'exclude',
    vat_rate NUMERIC(5, 2) DEFAULT 7,
    vat_amount NUMERIC(14, 2) DEFAULT 0,
    wht_type VARCHAR(20) DEFAULT '0',
    wht_rate NUMERIC(5, 2) DEFAULT 0,
    wht_amount NUMERIC(14, 2) DEFAULT 0,
    net_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    slip_url TEXT,
    remarks TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 14. ตารางรายการย่อยในค่าใช้จ่าย (Expense Items)
CREATE TABLE expense_items (
    id SERIAL PRIMARY KEY,
    expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
    row_order INTEGER DEFAULT 1,
    description TEXT NOT NULL,
    category VARCHAR(100),
    amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    vat_rate NUMERIC(5, 2) DEFAULT 7,
    wht_rate NUMERIC(5, 2) DEFAULT 0,
    total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0
);

-- 15. ตารางภาษีหัก ณ ที่จ่าย 50 ทวิ (Withholding Taxes)
CREATE TABLE withholding_taxes (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    doc_number VARCHAR(50) UNIQUE NOT NULL,
    book_number VARCHAR(50) DEFAULT '01',
    doc_date VARCHAR(20) NOT NULL,
    form_type VARCHAR(20) DEFAULT 'ภ.ง.ด.53',
    sequence_no VARCHAR(20) DEFAULT '1',
    payer_tax_id VARCHAR(20) NOT NULL DEFAULT '0105565160161',
    payer_name VARCHAR(255) NOT NULL DEFAULT 'บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด',
    payer_address TEXT NOT NULL,
    payee_type VARCHAR(20) DEFAULT 'juristic',
    payee_tax_id VARCHAR(20) NOT NULL,
    payee_name VARCHAR(255) NOT NULL,
    payee_address TEXT NOT NULL,
    income_type VARCHAR(255) NOT NULL,
    payment_date VARCHAR(20) NOT NULL,
    income_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 3,
    tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax_condition VARCHAR(50) DEFAULT 'withheld',
    ref_expense_number VARCHAR(50),
    items_json TEXT,
    status VARCHAR(20) DEFAULT 'COMPLETED',
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    updated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 16. ตารางบัตรคุมสต็อกสินค้า (Stock Movements / Stock Card)
CREATE TABLE stock_movements (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    movement_type VARCHAR(30) NOT NULL,
    change_qty NUMERIC(14, 2) NOT NULL,
    balance_after NUMERIC(14, 2) NOT NULL,
    unit_cost NUMERIC(14, 2) DEFAULT 0,
    ref_doc_type VARCHAR(30),
    ref_doc_number VARCHAR(50),
    remarks TEXT,
    created_by VARCHAR(100) DEFAULT 'Admin',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 17. ตารางประวัติอีเมล (Email Logs)
CREATE TABLE email_inbox_cache (
    uid BIGINT PRIMARY KEY,
    seq INTEGER,
    subject TEXT,
    from_address VARCHAR(255),
    from_name VARCHAR(255),
    to_address VARCHAR(255),
    date VARCHAR(100),
    unread SMALLINT DEFAULT 0,
    snippet TEXT,
    html_body TEXT,
    text_body TEXT,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE email_campaign_logs (
    id SERIAL PRIMARY KEY,
    campaign_name VARCHAR(255),
    recipient_email VARCHAR(255) NOT NULL,
    recipient_company VARCHAR(255),
    recipient_contact VARCHAR(255),
    subject TEXT,
    status VARCHAR(50) DEFAULT 'SENT',
    error_message TEXT,
    file_name VARCHAR(255),
    sent_by VARCHAR(100),
    sent_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 18. ตารางบัญชีธนาคารและเงินสด (Bank Accounts & Petty Cash)
CREATE TABLE bank_accounts (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    account_code VARCHAR(50) UNIQUE,
    account_name VARCHAR(255) NOT NULL,
    bank_code VARCHAR(30) NOT NULL,
    account_number VARCHAR(50),
    branch_name VARCHAR(150),
    account_type VARCHAR(30) DEFAULT 'SAVINGS' CHECK(account_type IN ('SAVINGS', 'CURRENT', 'PETTY_CASH', 'PROMPTPAY', 'OTHER')),
    opening_balance NUMERIC(14, 2) DEFAULT 0,
    current_balance NUMERIC(14, 2) DEFAULT 0,
    promptpay_id VARCHAR(50),
    is_default SMALLINT DEFAULT 0,
    color VARCHAR(30),
    status VARCHAR(20) DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'INACTIVE')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 19. ตารางรายการเคลื่อนไหวเงินเข้า-ออก (Bank & Cash Transactions Ledger)
CREATE TABLE bank_transactions (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
    transaction_date VARCHAR(20) NOT NULL,
    transaction_time VARCHAR(20),
    type VARCHAR(30) NOT NULL CHECK(type IN ('INCOME', 'EXPENSE', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUST')),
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

-- 20. ตารางบันทึกการโอนเงินระหว่างบัญชีภายใน (Internal Fund Transfers)
CREATE TABLE internal_transfers (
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

-- 21. ตารางใบสั่งจัดกระเช้าและรวมซื้อวัตถุดิบ (Hamper Batch Orders & Consolidated Sourcing)
CREATE TABLE hamper_batch_orders (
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

-- 22. ตารางประวัติการชำระเงินค่าใช้จ่าย & ใบสำคัญจ่าย (Phase 1-3 Parity)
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

-- 23. Omnichannel Orders, Stock Reservations & Channel Sync
CREATE TABLE IF NOT EXISTS channel_orders (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    order_number VARCHAR(60) UNIQUE NOT NULL,
    channel VARCHAR(30) NOT NULL DEFAULT 'WEB',
    external_order_id VARCHAR(120),
    customer_name VARCHAR(255),
    customer_phone VARCHAR(50),
    customer_email VARCHAR(255),
    shipping_address TEXT,
    subtotal NUMERIC(14, 2) DEFAULT 0,
    shipping_fee NUMERIC(14, 2) DEFAULT 0,
    discount_amount NUMERIC(14, 2) DEFAULT 0,
    grand_total NUMERIC(14, 2) DEFAULT 0,
    status VARCHAR(40) NOT NULL DEFAULT 'PENDING_PAYMENT',
    slip_url TEXT,
    slip_uploaded_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    reservation_expires_at TIMESTAMPTZ,
    linked_document_id INTEGER,
    tracking_number VARCHAR(120),
    notes TEXT,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS channel_order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES channel_orders(id) ON DELETE CASCADE,
    sku VARCHAR(80),
    product_id INTEGER,
    gift_set_id INTEGER,
    item_name VARCHAR(255) NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    unit_price NUMERIC(14, 2) DEFAULT 0,
    total_amount NUMERIC(14, 2) DEFAULT 0
);

CREATE TABLE IF NOT EXISTS stock_reservations (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES channel_orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    reserved_qty INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS channel_connections (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    channel VARCHAR(30) UNIQUE NOT NULL,
    shop_id VARCHAR(120),
    shop_name VARCHAR(255),
    access_token TEXT,
    refresh_token TEXT,
    token_expires_at TIMESTAMPTZ,
    status VARCHAR(30) DEFAULT 'DISCONNECTED',
    last_sync_at TIMESTAMPTZ,
    last_error TEXT,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS channel_sku_mappings (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL DEFAULT 1 REFERENCES companies(id) ON DELETE RESTRICT,
    channel VARCHAR(30) NOT NULL DEFAULT 'SHOPEE',
    mam_sku VARCHAR(100) NOT NULL,
    external_item_id VARCHAR(120) NOT NULL,
    external_model_id VARCHAR(120) DEFAULT '0',
    external_title VARCHAR(255),
    stock_mode VARCHAR(40) NOT NULL DEFAULT 'ASSEMBLED_PLUS_BOM',
    buffer_stock INTEGER NOT NULL DEFAULT 0,
    sync_enabled SMALLINT NOT NULL DEFAULT 1,
    last_synced_stock INTEGER,
    last_synced_at TIMESTAMPTZ,
    last_sync_error TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(channel, external_item_id, external_model_id)
);

CREATE TABLE IF NOT EXISTS stock_sync_logs (
    id SERIAL PRIMARY KEY,
    channel VARCHAR(30) NOT NULL,
    direction VARCHAR(20) NOT NULL DEFAULT 'OUTBOUND',
    mam_sku VARCHAR(100),
    external_ref VARCHAR(150),
    pushed_stock INTEGER,
    status VARCHAR(30) NOT NULL DEFAULT 'SUCCESS',
    message TEXT,
    payload_json TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 24. Accounting Period Lock & System Audit Logs (Phase 3)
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

-- 25. Document Share Links, Persistent Email Queue & PDPA Unsubscribes (Phase 4)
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

-- Indexes for optimal performance
CREATE INDEX IF NOT EXISTS idx_products_code ON products(code);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_gift_sets_code ON gift_sets(code);
CREATE INDEX IF NOT EXISTS idx_gift_set_items_set_id ON gift_set_items(gift_set_id);
CREATE INDEX IF NOT EXISTS idx_documents_doc_number ON documents(doc_number);
CREATE INDEX IF NOT EXISTS idx_documents_type_status ON documents(doc_type, status);
CREATE INDEX IF NOT EXISTS idx_docs_issue_date ON documents(issue_date);
CREATE INDEX IF NOT EXISTS idx_docs_due_date ON documents(due_date);
CREATE INDEX IF NOT EXISTS idx_docs_customer_name ON documents(customer_name);
CREATE INDEX IF NOT EXISTS idx_document_items_doc_id ON document_items(document_id);
CREATE INDEX IF NOT EXISTS idx_exp_tx_date ON expenses(transaction_date);
CREATE INDEX IF NOT EXISTS idx_exp_due_date ON expenses(due_date);
CREATE INDEX IF NOT EXISTS idx_exp_status ON expenses(payment_status);
CREATE INDEX IF NOT EXISTS idx_wht_pay_date ON withholding_taxes(payment_date);
CREATE INDEX IF NOT EXISTS idx_stock_movements_prod_id ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_hamper_batch_orders_no ON hamper_batch_orders(order_number);
CREATE INDEX IF NOT EXISTS idx_system_audit_created ON system_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_doc_share_doc ON document_share_links(document_id);
CREATE INDEX IF NOT EXISTS idx_email_queue_status ON email_queue(status, next_attempt_at);
