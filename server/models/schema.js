/**
 * Database Schema Definitions (DDL)
 * กำหนดโครงสร้างตารางทั้งหมด 13 ตารางในระบบ
 */

const { createPayrollTables } = require('./payroll-schema');

function documentsTableSql(tableName = 'documents') {
    return `
        CREATE TABLE IF NOT EXISTS ${tableName} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            doc_type TEXT CHECK(doc_type IN ('QUOTATION', 'BILLING_NOTE', 'TAX_INVOICE', 'RECEIPT', 'CASH_SALE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'PURCHASE_ORDER')) NOT NULL,
            doc_number TEXT UNIQUE,
            issue_date TEXT NOT NULL,
            due_date TEXT,
            ref_doc_number TEXT,
            customer_id INTEGER,
            customer_name TEXT NOT NULL,
            customer_tax_id TEXT,
            customer_branch TEXT,
            customer_address TEXT,
            customer_phone TEXT,
            customer_contact TEXT,
            salesperson TEXT,
            subtotal REAL NOT NULL DEFAULT 0,
            discount_type TEXT DEFAULT 'fixed',
            discount_value REAL DEFAULT 0,
            discount_amount REAL DEFAULT 0,
            vat_type TEXT DEFAULT 'exclude',
            vat_amount REAL DEFAULT 0,
            wht_type TEXT DEFAULT '0',
            wht_rate REAL DEFAULT 0,
            wht_amount REAL DEFAULT 0,
            grand_total REAL NOT NULL DEFAULT 0,
            status TEXT CHECK(status IN ('DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'ISSUED', 'PARTIAL_PAID', 'PAID', 'REFUNDED', 'COMPLETED', 'REJECTED', 'CANCELLED')) DEFAULT 'DRAFT',
            remarks TEXT,
            terms TEXT,
            is_tax_invoice INTEGER DEFAULT 0,
            valid_until TEXT,
            credit_days INTEGER DEFAULT 30,
            credit_terms TEXT DEFAULT 'เครดิต 30 วัน',
            project_name TEXT,
            paid_amount REAL DEFAULT 0,
            balance_due REAL DEFAULT 0,
            seller_snapshot TEXT,
            reason_code TEXT,
            reason_text TEXT,
            original_doc_total REAL DEFAULT 0,
            adjustment_type TEXT,
            adjustment_amount REAL DEFAULT 0,
            currency TEXT DEFAULT 'THB',
            warehouse_name TEXT DEFAULT 'คลังสินค้า',
            show_signature INTEGER DEFAULT 1,
            per_line_settings_json TEXT,
            attachments_json TEXT,
            created_by INTEGER,
            approved_by INTEGER,
            issued_at DATETIME,
            approved_at DATETIME,
            paid_at DATETIME,
            cancelled_at DATETIME,
            cancel_reason TEXT,
            updated_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id),
            FOREIGN KEY(customer_id) REFERENCES customers(id)
        );
    `;
}

async function createTables(db) {
    // 1. ตารางข้อมูลบริษัท (Companies)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS companies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            name_en TEXT,
            logo_url TEXT,
            tax_id TEXT NOT NULL,
            branch TEXT DEFAULT 'สำนักงานใหญ่',
            address TEXT NOT NULL,
            phone TEXT,
            email TEXT,
            website TEXT,
            branding_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 2. ตารางลูกค้าและคู่ค้า (Customers & Vendors)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            code TEXT UNIQUE,
            name TEXT NOT NULL,
            contact_type TEXT DEFAULT 'CUSTOMER',
            entity_type TEXT DEFAULT 'JURISTIC',
            credit_days INTEGER DEFAULT 30,
            credit_terms TEXT DEFAULT 'เครดิต 30 วัน',
            business_location TEXT DEFAULT 'TH',
            tax_id TEXT,
            branch TEXT DEFAULT 'สำนักงานใหญ่',
            address TEXT,
            postal_code TEXT,
            shipping_address TEXT,
            office_phone TEXT,
            fax TEXT,
            website TEXT,
            contact_person TEXT,
            email TEXT,
            phone TEXT,
            mobile_phone TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 3. ตารางสินค้าและบริการ (Products & Services)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            code TEXT UNIQUE,
            name TEXT NOT NULL,
            type TEXT CHECK(type IN ('PRODUCT', 'SERVICE')) DEFAULT 'SERVICE',
            category TEXT DEFAULT 'ทั่วไป',
            description TEXT,
            unit TEXT DEFAULT 'ชิ้น',
            unit_price REAL NOT NULL DEFAULT 0,
            cost_price REAL DEFAULT 0,
            quantity_on_hand REAL DEFAULT 0,
            stock_quantity REAL DEFAULT 0,
            min_stock_level REAL DEFAULT 5,
            min_stock REAL DEFAULT 5,
            image_url TEXT,
            vat_rate REAL DEFAULT 7,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 4. ตารางรายการสินค้าในเอกสาร (Document Items)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_id INTEGER NOT NULL,
            row_order INTEGER DEFAULT 1,
            product_id INTEGER,
            source_item_id INTEGER,
            item_name TEXT NOT NULL,
            description TEXT,
            quantity REAL NOT NULL DEFAULT 1,
            unit TEXT DEFAULT 'ชิ้น',
            unit_price REAL NOT NULL DEFAULT 0,
            discount REAL DEFAULT 0,
            vat_rate REAL DEFAULT 7,
            total_amount REAL NOT NULL DEFAULT 0,
            FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE,
            FOREIGN KEY(product_id) REFERENCES products(id)
        );
    `);

    // 5. ตารางตัวนับรันเลขที่เอกสาร (Document Sequences)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_sequences (
            company_id INTEGER NOT NULL,
            doc_type TEXT NOT NULL,
            period TEXT NOT NULL,
            last_no INTEGER NOT NULL DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (company_id, doc_type, period)
        );
    `);

    // 6. ตารางความเชื่อมโยงระหว่างเอกสาร (Document Links เช่น QT -> INV -> RE)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_doc_id INTEGER NOT NULL,
            target_doc_id INTEGER NOT NULL,
            link_type TEXT CHECK(link_type IN ('CONVERT', 'GROUP', 'PAYMENT')) NOT NULL,
            amount REAL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(source_doc_id) REFERENCES documents(id) ON DELETE CASCADE,
            FOREIGN KEY(target_doc_id) REFERENCES documents(id) ON DELETE CASCADE,
            UNIQUE(source_doc_id, target_doc_id)
        );
    `);

    // 7. ตารางประวัติการรับชำระเงิน (Document Payments — รองรับหลายช่องทางแบบ FlowAccount)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_payments (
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

    // 8. ตารางประวัติการเปลี่ยนสถานะเอกสาร Audit Log (Document Status Logs)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_status_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            from_status TEXT,
            to_status TEXT,
            user_id INTEGER,
            reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
        );
    `);

    // 9. ตารางบันทึกค่าใช้จ่าย (Expenses — รองรับ FlowAccount Advance Lifecycle)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS expenses (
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

    // 9.1 ตารางประวัติการชำระเงินค่าใช้จ่าย (Expense Payments — หลายช่องทาง/แบ่งจ่าย)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS expense_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_id INTEGER NOT NULL,
            payment_voucher_id INTEGER,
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
            under_over_amount REAL DEFAULT 0,
            under_over_reason TEXT,
            channels_json TEXT,
            slip_url TEXT,
            attachments_json TEXT,
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(expense_id) REFERENCES expenses(id) ON DELETE CASCADE
        );
    `);

    // 9.2 ตารางประวัติสถานะค่าใช้จ่าย (Expense Status Audit Logs)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS expense_status_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            from_status TEXT,
            to_status TEXT,
            user_id INTEGER,
            reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(expense_id) REFERENCES expenses(id) ON DELETE CASCADE
        );
    `);

    // 9.3 ตารางใบเตรียมจ่าย / ใบสำคัญจ่าย (Payment Vouchers / Payment Slips)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payment_vouchers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            doc_number TEXT UNIQUE NOT NULL,
            issue_date TEXT NOT NULL,
            pay_before_date TEXT,
            vendor_name TEXT NOT NULL,
            vendor_tax_id TEXT,
            vendor_branch TEXT DEFAULT 'สำนักงานใหญ่',
            vendor_address TEXT,
            total_amount REAL NOT NULL DEFAULT 0,
            wht_amount REAL DEFAULT 0,
            net_pay_amount REAL NOT NULL DEFAULT 0,
            paid_amount REAL DEFAULT 0,
            status TEXT DEFAULT 'WAITING',
            payment_method TEXT,
            bank_account_id INTEGER,
            paid_date TEXT,
            payment_ref TEXT,
            channels_json TEXT,
            slip_url TEXT,
            remarks TEXT,
            updated_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 9.4 รายการค่าใช้จ่ายภายในใบเตรียมจ่าย (Payment Voucher Items)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS payment_voucher_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            voucher_id INTEGER NOT NULL,
            expense_id INTEGER NOT NULL,
            expense_doc_number TEXT,
            pay_amount REAL NOT NULL DEFAULT 0,
            wht_amount REAL DEFAULT 0,
            FOREIGN KEY(voucher_id) REFERENCES payment_vouchers(id) ON DELETE CASCADE,
            FOREIGN KEY(expense_id) REFERENCES expenses(id) ON DELETE CASCADE
        );
    `);

    // 10. ตารางรายการย่อยในค่าใช้จ่าย (Expense Items)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS expense_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            expense_id INTEGER NOT NULL,
            row_order INTEGER DEFAULT 1,
            description TEXT NOT NULL,
            category TEXT,
            amount REAL NOT NULL DEFAULT 0,
            vat_rate REAL DEFAULT 7,
            wht_rate REAL DEFAULT 0,
            total_amount REAL NOT NULL DEFAULT 0,
            FOREIGN KEY(expense_id) REFERENCES expenses(id) ON DELETE CASCADE
        );
    `);

    // 11. ตารางภาษีหัก ณ ที่จ่าย 50 ทวิ (Withholding Taxes)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS withholding_taxes (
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

    // 12. ตารางบัตรคุมสต็อกสินค้า (Stock Movements / Stock Card)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS stock_movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            product_id INTEGER NOT NULL,
            movement_type TEXT CHECK(movement_type IN ('IN_PURCHASE', 'OUT_SALE', 'ADJUST_COUNT', 'RETURN', 'DAMAGE')) NOT NULL,
            change_qty REAL NOT NULL,
            balance_after REAL NOT NULL,
            unit_cost REAL DEFAULT 0,
            ref_doc_type TEXT,
            ref_doc_number TEXT,
            remarks TEXT,
            created_by TEXT DEFAULT 'Admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 13. ตารางผู้ใช้งานระบบ (Users)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            username TEXT UNIQUE,
            email TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            name TEXT NOT NULL,
            role TEXT CHECK(role IN ('ADMIN', 'ACCOUNTANT', 'SALES')) NOT NULL DEFAULT 'SALES',
            requested_role TEXT,
            phone TEXT,
            avatar TEXT,
            avatar_url TEXT,
            status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE', 'PENDING', 'REJECTED')) DEFAULT 'ACTIVE',
            approval_token TEXT,
            token_version INTEGER NOT NULL DEFAULT 0,
            reset_token_hash TEXT,
            reset_token_expires_at DATETIME,
            last_login DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 14. ตารางชุดกระเช้าของขวัญสำเร็จรูป (Gift Sets & Hampers)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS gift_sets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            theme TEXT,
            selling_price REAL DEFAULT 0,
            cost_price REAL DEFAULT 0,
            packaging_desc TEXT,
            ribbon_desc TEXT,
            image_url TEXT,
            status TEXT DEFAULT 'ACTIVE',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 15. ตารางรายการสินค้าในชุดกระเช้า (Gift Set Items / Recipe / BOM)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS gift_set_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gift_set_id INTEGER NOT NULL,
            product_id INTEGER,
            item_name TEXT NOT NULL,
            quantity REAL DEFAULT 1,
            unit_cost REAL DEFAULT 0,
            unit_price REAL DEFAULT 0,
            notes TEXT,
            FOREIGN KEY(gift_set_id) REFERENCES gift_sets(id) ON DELETE CASCADE,
            FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE SET NULL
        );
    `);

    // 16. ตารางแคชกล่องจดหมายขาเข้า (Email Inbox Fast Cache)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS email_inbox_cache (
            uid INTEGER PRIMARY KEY,
            seq INTEGER,
            subject TEXT,
            from_address TEXT,
            from_name TEXT,
            to_address TEXT,
            date TEXT,
            unread INTEGER DEFAULT 0,
            snippet TEXT,
            html_body TEXT,
            text_body TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 17. ตารางประวัติการส่งอีเมลแคมเปญและตอบกลับ (Email Campaign Logs)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS email_campaign_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_name TEXT,
            recipient_email TEXT NOT NULL,
            recipient_company TEXT,
            recipient_contact TEXT,
            subject TEXT,
            status TEXT DEFAULT 'SENT',
            error_message TEXT,
            file_name TEXT,
            sent_by TEXT,
            sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 18. ตารางบัญชีธนาคารและเงินสด (Bank Accounts & Petty Cash)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS bank_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            account_code TEXT UNIQUE,
            account_name TEXT NOT NULL,
            bank_code TEXT NOT NULL,
            account_number TEXT,
            branch_name TEXT,
            account_type TEXT CHECK(account_type IN ('SAVINGS', 'CURRENT', 'PETTY_CASH', 'PROMPTPAY', 'OTHER')) DEFAULT 'SAVINGS',
            opening_balance REAL DEFAULT 0,
            current_balance REAL DEFAULT 0,
            promptpay_id TEXT,
            is_default INTEGER DEFAULT 0,
            color TEXT,
            status TEXT CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE',
            notes TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 19. ตารางรายการเคลื่อนไหวเงินเข้า-ออก (Bank & Cash Transactions Ledger)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS bank_transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            account_id INTEGER NOT NULL,
            transaction_date TEXT NOT NULL,
            transaction_time TEXT,
            type TEXT CHECK(type IN ('INCOME', 'EXPENSE', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUST')) NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            fee REAL DEFAULT 0,
            balance_after REAL DEFAULT 0,
            channel TEXT DEFAULT 'TRANSFER',
            ref_doc_type TEXT,
            ref_doc_id INTEGER,
            ref_number TEXT,
            payer_payee_name TEXT,
            description TEXT,
            slip_url TEXT,
            is_reconciled INTEGER DEFAULT 0,
            reconciled_at DATETIME,
            created_by TEXT DEFAULT 'Admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id),
            FOREIGN KEY(account_id) REFERENCES bank_accounts(id) ON DELETE CASCADE
        );
    `);

    // 20. ตารางบันทึกการโอนเงินระหว่างบัญชีภายใน (Internal Fund Transfers)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS internal_transfers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            transfer_number TEXT UNIQUE NOT NULL,
            from_account_id INTEGER NOT NULL,
            to_account_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            fee REAL DEFAULT 0,
            transfer_date TEXT NOT NULL,
            transfer_time TEXT,
            slip_url TEXT,
            note TEXT,
            created_by TEXT DEFAULT 'Admin',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id),
            FOREIGN KEY(from_account_id) REFERENCES bank_accounts(id),
            FOREIGN KEY(to_account_id) REFERENCES bank_accounts(id)
        );
    `);

    // 21. ตารางใบสั่งจัดกระเช้าและรวมซื้อวัตถุดิบ (Hamper Batch Orders & Consolidated Sourcing)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS hamper_batch_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            order_number TEXT UNIQUE NOT NULL,
            customer_name TEXT,
            event_name TEXT,
            order_date TEXT,
            due_date TEXT,
            status TEXT DEFAULT 'PENDING',
            total_hampers INTEGER DEFAULT 0,
            total_sales REAL DEFAULT 0,
            total_cost REAL DEFAULT 0,
            items_json TEXT,
            sourcing_json TEXT,
            remarks TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 22. ตารางคำสั่งซื้อออนไลน์ทุกช่องทาง (Omnichannel Orders: WEB / LINE / SHOPEE)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS channel_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            order_number TEXT UNIQUE NOT NULL,
            channel TEXT NOT NULL DEFAULT 'WEB',
            external_order_id TEXT,
            status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
            payment_method TEXT NOT NULL DEFAULT 'PROMPTPAY_MANUAL',
            payment_provider TEXT NOT NULL DEFAULT 'MANUAL_TRANSFER',
            payment_status TEXT NOT NULL DEFAULT 'UNPAID',
            slip_url TEXT,
            slip_uploaded_at TEXT,
            reserved_until TEXT,
            customer_name TEXT NOT NULL,
            customer_phone TEXT,
            customer_email TEXT,
            delivery_method TEXT DEFAULT 'delivery',
            recipient_name TEXT,
            recipient_phone TEXT,
            shipping_address TEXT,
            pinned_lat REAL,
            pinned_lng REAL,
            delivery_date TEXT,
            delivery_time_slot TEXT,
            delivery_instructions TEXT,
            greeting_card_json TEXT,
            need_tax_invoice INTEGER DEFAULT 0,
            tax_invoice_json TEXT,
            coupon_code TEXT,
            subtotal REAL NOT NULL DEFAULT 0,
            discount_amount REAL NOT NULL DEFAULT 0,
            shipping_fee REAL NOT NULL DEFAULT 0,
            grand_total REAL NOT NULL DEFAULT 0,
            linked_document_id INTEGER,
            linked_bank_tx_id INTEGER,
            tracking_number TEXT,
            delivery_note TEXT,
            verified_by TEXT,
            verified_at TEXT,
            paid_at TEXT,
            cancel_reason TEXT,
            line_user_id TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 23. ตารางรายการสินค้าในคำสั่งซื้อออนไลน์ (Channel Order Items)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS channel_order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER NOT NULL,
            sku TEXT,
            external_product_id TEXT,
            product_name TEXT NOT NULL,
            stock_mode TEXT NOT NULL DEFAULT 'PREORDER',
            quantity REAL NOT NULL DEFAULT 1,
            unit_price REAL NOT NULL DEFAULT 0,
            total_price REAL NOT NULL DEFAULT 0,
            deduction_plan_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(order_id) REFERENCES channel_orders(id) ON DELETE CASCADE
        );
    `);

    // 24. ตารางจองสต็อกชั่วคราว (Stock Reservations - ป้องกัน Overselling ทุกช่องทาง)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS stock_reservations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            sku TEXT,
            qty REAL NOT NULL DEFAULT 0,
            reservation_type TEXT NOT NULL DEFAULT 'ASSEMBLED',
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            expires_at TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(order_id) REFERENCES channel_orders(id) ON DELETE CASCADE,
            FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
        );
    `);

    // 25. ตารางการเชื่อมต่อช่องทางขาย (Shopee / LINE OA / Lazada OAuth & Config)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS channel_connections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            channel TEXT UNIQUE NOT NULL,
            shop_id TEXT,
            shop_name TEXT,
            status TEXT NOT NULL DEFAULT 'DISCONNECTED',
            access_token TEXT,
            refresh_token TEXT,
            token_expires_at TEXT,
            refresh_expires_at TEXT,
            config_json TEXT,
            last_sync_at TEXT,
            last_error TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 26. ตารางผูก SKU ระหว่าง MAM กับแพลตฟอร์มภายนอก (Shopee Item/Model ID <-> MAM SKU)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS channel_sku_mappings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            channel TEXT NOT NULL DEFAULT 'SHOPEE',
            mam_sku TEXT NOT NULL,
            external_item_id TEXT NOT NULL,
            external_model_id TEXT DEFAULT '0',
            external_title TEXT,
            stock_mode TEXT NOT NULL DEFAULT 'ASSEMBLED_PLUS_BOM',
            buffer_stock INTEGER NOT NULL DEFAULT 0,
            sync_enabled INTEGER NOT NULL DEFAULT 1,
            last_synced_stock INTEGER,
            last_synced_at TEXT,
            last_sync_error TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(channel, external_item_id, external_model_id),
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 27. ตารางประวัติการ Sync สต็อกและ Webhook Log (Stock Sync & Webhook Audit)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS stock_sync_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            channel TEXT NOT NULL,
            direction TEXT NOT NULL DEFAULT 'OUTBOUND',
            mam_sku TEXT,
            external_ref TEXT,
            pushed_stock INTEGER,
            status TEXT NOT NULL DEFAULT 'SUCCESS',
            message TEXT,
            payload_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 28. ตารางปิดงวดบัญชี (Accounting Period Lock)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS accounting_periods (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            period TEXT NOT NULL,
            status TEXT CHECK(status IN ('OPEN', 'LOCKED')) NOT NULL DEFAULT 'OPEN',
            locked_by INTEGER,
            locked_by_name TEXT,
            locked_at DATETIME,
            unlocked_by INTEGER,
            unlocked_by_name TEXT,
            unlocked_at DATETIME,
            notes TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(company_id, period),
            FOREIGN KEY(company_id) REFERENCES companies(id)
        );
    `);

    // 29. ตารางบันทึกประวัติการใช้งานระดับระบบ (Centralized System Audit Logs)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS system_audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            user_id INTEGER,
            user_name TEXT,
            user_role TEXT,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT,
            entity_ref TEXT,
            summary TEXT,
            details_json TEXT,
            ip_address TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 30. ตารางลิงก์แชร์เอกสารออนไลน์สำหรับลูกค้า (Document Share Links)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS document_share_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_id INTEGER NOT NULL,
            token_hash TEXT UNIQUE NOT NULL,
            expires_at DATETIME NOT NULL,
            revoked_at DATETIME,
            created_by INTEGER,
            created_by_name TEXT,
            view_count INTEGER NOT NULL DEFAULT 0,
            last_viewed_at DATETIME,
            customer_approved_at DATETIME,
            customer_approver_name TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
        );
    `);

    // 31. ตารางคิวส่งอีเมลพร้อมระบบ Retry (Persistent Email Queue)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS email_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_id INTEGER NOT NULL DEFAULT 1,
            campaign_name TEXT,
            to_email TEXT NOT NULL,
            recipient_company TEXT,
            recipient_contact TEXT,
            subject TEXT NOT NULL,
            html_body TEXT NOT NULL,
            attachments_json TEXT,
            status TEXT NOT NULL DEFAULT 'PENDING',
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 3,
            next_attempt_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_error TEXT,
            provider TEXT,
            created_by TEXT,
            sent_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // 32. ตารางรายชื่อผู้ขอยกเลิกรับอีเมล (PDPA Unsubscribes)
    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS email_unsubscribes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT UNIQUE NOT NULL,
            reason TEXT,
            unsubscribed_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Indexes สำหรับเพิ่มความเร็วค้นหา/แบ่งหน้าในระยะยาว
    const indexSqls = [
        'CREATE INDEX IF NOT EXISTS idx_docs_type_status ON documents(doc_type, status)',
        'CREATE INDEX IF NOT EXISTS idx_docs_issue_date ON documents(issue_date)',
        'CREATE INDEX IF NOT EXISTS idx_docs_due_date ON documents(due_date)',
        'CREATE INDEX IF NOT EXISTS idx_docs_customer_name ON documents(customer_name)',
        'CREATE INDEX IF NOT EXISTS idx_exp_tx_date ON expenses(transaction_date)',
        'CREATE INDEX IF NOT EXISTS idx_exp_due_date ON expenses(due_date)',
        'CREATE INDEX IF NOT EXISTS idx_exp_status ON expenses(payment_status)',
        'CREATE INDEX IF NOT EXISTS idx_wht_pay_date ON withholding_taxes(payment_date)',
        'CREATE INDEX IF NOT EXISTS idx_cust_name ON customers(name)',
        'CREATE INDEX IF NOT EXISTS idx_doc_share_doc ON document_share_links(document_id)',
        'CREATE INDEX IF NOT EXISTS idx_email_queue_status ON email_queue(status, next_attempt_at)'
    ];
    for (const idxSql of indexSqls) {
        try { await db.runAsync(idxSql); } catch (_) {}
    }

    await createPayrollTables(db);
}

module.exports = {
    documentsTableSql,
    createTables
};
