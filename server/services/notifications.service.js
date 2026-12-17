/**
 * Notification Center Aggregation Service
 * Aggregates actionable, role-aware alerts across Documents, Online Orders,
 * Inventory, Expenses, Payrolls, Social Security/Tax deadlines, and Email Queue.
 */

const db = require('../config/db');
const { getBangkokDateString, getBangkokDateOffset } = require('../utils/datetime');

function fmtMoney(n) {
    return (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function daysBetween(dateStrA, dateStrB) {
    if (!dateStrA || !dateStrB) return null;
    const a = new Date(`${dateStrA.slice(0, 10)}T00:00:00Z`).getTime();
    const b = new Date(`${dateStrB.slice(0, 10)}T00:00:00Z`).getTime();
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return Math.round((a - b) / 86400000);
}

async function getNotificationsForUser(user = {}) {
    const role = String(user.role || 'SALES').toUpperCase();
    const isFinanceAllowed = role === 'ADMIN' || role === 'ACCOUNTANT';
    const todayStr = getBangkokDateString();
    const in3DaysStr = getBangkokDateOffset(3);
    const items = [];

    // 1. Overdue & Due-soon Receivables (TAX_INVOICE / BILLING_NOTE)
    try {
        const docs = await db.allAsync(`
            SELECT id, doc_type, doc_number, customer_name, due_date, grand_total, COALESCE(paid_amount, 0) as paid_amount, status
            FROM documents
            WHERE doc_type IN ('TAX_INVOICE', 'BILLING_NOTE')
              AND status NOT IN ('PAID', 'CANCELLED', 'VOID', 'DRAFT', 'REFUNDED')
              AND due_date IS NOT NULL AND due_date != '' AND due_date <= ?
            ORDER BY due_date ASC
            LIMIT 8
        `, [in3DaysStr]);

        for (const d of docs) {
            const diff = daysBetween(d.due_date, todayStr);
            const balance = Math.max(0, (Number(d.grand_total) || 0) - (Number(d.paid_amount) || 0));
            const isOverdue = diff !== null && diff < 0;
            const href = d.doc_type === 'BILLING_NOTE' ? '/documents/billing-notes.html' : '/documents/invoices.html';
            items.push({
                id: `doc-due-${d.id}-${d.due_date}`,
                category: 'DOCUMENTS',
                severity: isOverdue ? 'danger' : 'warning',
                title: isOverdue
                    ? `เกินกำหนดรับชำระ ${Math.abs(diff)} วัน (${d.doc_number})`
                    : (diff === 0 ? `ครบกำหนดรับชำระวันนี้ (${d.doc_number})` : `ใกล้ครบกำหนดใน ${diff} วัน (${d.doc_number})`),
                message: `${d.customer_name || '-'} • ค้างชำระ ฿${fmtMoney(balance)}`,
                href,
                date: d.due_date
            });
        }
    } catch (_) {}

    // 2. Pending Approval Quotations & Purchase Orders
    try {
        const pendingDocs = await db.allAsync(`
            SELECT doc_type, COUNT(*) as cnt
            FROM documents
            WHERE doc_type IN ('QUOTATION', 'PURCHASE_ORDER')
              AND status IN ('DRAFT', 'WAITING', 'PENDING', 'ISSUED')
            GROUP BY doc_type
        `);
        for (const row of pendingDocs) {
            const cnt = Number(row.cnt) || 0;
            if (cnt <= 0) continue;
            if (row.doc_type === 'QUOTATION') {
                items.push({
                    id: `doc-pending-qt-${cnt}`,
                    category: 'DOCUMENTS',
                    severity: 'info',
                    title: `ใบเสนอราคารอดำเนินการ ${cnt} รายการ`,
                    message: 'ตรวจสอบสถานะการอนุมัติหรือออกใบวางบิล/ใบกำกับภาษี',
                    href: '/documents/quotations.html',
                    date: todayStr
                });
            } else if (row.doc_type === 'PURCHASE_ORDER') {
                items.push({
                    id: `doc-pending-po-${cnt}`,
                    category: 'DOCUMENTS',
                    severity: 'info',
                    title: `ใบสั่งซื้อ (PO) รอดำเนินการ ${cnt} รายการ`,
                    message: 'ตรวจสอบและยืนยันรายการสั่งซื้อกับผู้จำหน่าย',
                    href: '/documents/purchase-orders.html',
                    date: todayStr
                });
            }
        }
    } catch (_) {}

    // 3. Online Channel Orders waiting for slip verification
    try {
        const slipOrders = await db.allAsync(`
            SELECT id, order_number, customer_name, grand_total, slip_uploaded_at
            FROM channel_orders
            WHERE status = 'SLIP_UPLOADED'
            ORDER BY id DESC
            LIMIT 5
        `);
        for (const o of slipOrders) {
            items.push({
                id: `order-slip-${o.id}`,
                category: 'ORDERS',
                severity: 'warning',
                title: `ออเดอร์รอตรวจสลิป (${o.order_number})`,
                message: `${o.customer_name || 'ลูกค้าออนไลน์'} • ยอดโอน ฿${fmtMoney(o.grand_total)}`,
                href: '/orders/index.html',
                date: (o.slip_uploaded_at || todayStr).slice(0, 10)
            });
        }
    } catch (_) {}

    // 4. Inventory Low Stock & Out of Stock Alerts
    try {
        const stockRow = await db.getAsync(`
            SELECT
                SUM(CASE WHEN COALESCE(quantity_on_hand, 0) <= 0 THEN 1 ELSE 0 END) as out_cnt,
                SUM(CASE WHEN COALESCE(quantity_on_hand, 0) > 0 AND COALESCE(quantity_on_hand, 0) <= COALESCE(min_stock_level, 5) THEN 1 ELSE 0 END) as low_cnt
            FROM products
            WHERE type = 'PRODUCT'
        `);
        const outCnt = Number(stockRow?.out_cnt) || 0;
        const lowCnt = Number(stockRow?.low_cnt) || 0;
        if (outCnt > 0) {
            items.push({
                id: `stock-out-${outCnt}`,
                category: 'INVENTORY',
                severity: 'danger',
                title: `สินค้าหมดสต็อก ${outCnt} รายการ`,
                message: 'คลิกเพื่อตรวจสอบและสั่งซื้อเติมสต็อกสินค้า',
                href: '/inventory/inventory.html',
                date: todayStr
            });
        }
        if (lowCnt > 0) {
            items.push({
                id: `stock-low-${lowCnt}`,
                category: 'INVENTORY',
                severity: 'warning',
                title: `สินค้าใกล้หมดสต็อก ${lowCnt} รายการ`,
                message: 'คงเหลือต่ำกว่าเกณฑ์ขั้นต่ำที่กำหนดไว้',
                href: '/inventory/inventory.html',
                date: todayStr
            });
        }
    } catch (_) {}

    // 5. Finance, Expenses, Payrolls & Tax Deadlines (ADMIN / ACCOUNTANT only)
    if (isFinanceAllowed) {
        try {
            const exps = await db.allAsync(`
                SELECT id, doc_number, vendor_name, due_date, grand_total, COALESCE(paid_amount, 0) as paid_amount
                FROM expenses
                WHERE payment_status NOT IN ('PAID', 'CANCELLED', 'VOID')
                  AND due_date IS NOT NULL AND due_date != '' AND due_date <= ?
                ORDER BY due_date ASC
                LIMIT 5
            `, [in3DaysStr]);

            for (const ex of exps) {
                const diff = daysBetween(ex.due_date, todayStr);
                const bal = Math.max(0, (Number(ex.grand_total) || 0) - (Number(ex.paid_amount) || 0));
                const isOverdue = diff !== null && diff < 0;
                items.push({
                    id: `exp-due-${ex.id}-${ex.due_date}`,
                    category: 'FINANCE',
                    severity: isOverdue ? 'danger' : 'warning',
                    title: isOverdue
                        ? `บิลค่าใช้จ่ายเกินกำหนด ${Math.abs(diff)} วัน (${ex.doc_number})`
                        : `บิลค่าใช้จ่ายใกล้ครบกำหนด (${ex.doc_number})`,
                    message: `${ex.vendor_name || '-'} • ค้างจ่าย ฿${fmtMoney(bal)}`,
                    href: '/expenses/expenses.html',
                    date: ex.due_date
                });
            }
        } catch (_) {}

        try {
            const pendingPayrolls = await db.allAsync(`
                SELECT id, payroll_no, period_start, period_end, payment_date, total_net_pay, COALESCE(paid_amount, 0) as paid_amount, status
                FROM payrolls
                WHERE status IN ('PENDING', 'PARTIAL', 'DRAFT')
                ORDER BY payment_date ASC
                LIMIT 5
            `);
            for (const p of pendingPayrolls) {
                const rem = Math.max(0, (Number(p.total_net_pay) || 0) - (Number(p.paid_amount) || 0));
                items.push({
                    id: `payroll-pending-${p.id}-${p.status}`,
                    category: 'FINANCE',
                    severity: p.payment_date && p.payment_date <= todayStr ? 'danger' : 'warning',
                    title: `งวดเงินเดือนรอชำระ (${p.payroll_no})`,
                    message: `ยอดค้างจ่าย ฿${fmtMoney(rem)} • กำหนดจ่าย ${p.payment_date || '-'}`,
                    href: `/payrolls/index.html?id=${p.id}`,
                    date: p.payment_date || todayStr
                });
            }
        } catch (_) {}

        // Monthly SSO 1-10 & Tax filing reminder (days 1..15 of each month)
        const dayOfMonth = parseInt(todayStr.slice(8, 10), 10) || 1;
        if (dayOfMonth <= 15) {
            const daysLeft = 15 - dayOfMonth;
            items.push({
                id: `tax-sso-reminder-${todayStr.slice(0, 7)}`,
                category: 'FINANCE',
                severity: daysLeft <= 3 ? 'warning' : 'info',
                title: daysLeft === 0
                    ? 'ครบกำหนดยื่นประกันสังคม (สปส. 1-10) และ ภ.พ.30 วันนี้'
                    : `ใกล้กำหนดยื่น สปส. 1-10 / ภ.พ.30 (อีก ${daysLeft} วัน)`,
                message: 'ตรวจสอบแบบฟอร์มประกันสังคมและรายงานภาษีประจำเดือนก่อนวันที่ 15',
                href: '/payrolls/sso.html',
                date: `${todayStr.slice(0, 7)}-15`
            });
        }

        // Failed Email Queue alerts
        try {
            const failRow = await db.getAsync("SELECT COUNT(*) as cnt FROM email_queue WHERE status = 'FAILED'");
            const failCnt = Number(failRow?.cnt) || 0;
            if (failCnt > 0) {
                items.push({
                    id: `email-failed-${failCnt}`,
                    category: 'FINANCE',
                    severity: 'danger',
                    title: `อีเมลในคิวส่งไม่สำเร็จ ${failCnt} รายการ`,
                    message: 'ตรวจสอบการตั้งค่า SMTP หรือส่งซ้ำในหน้าแคมเปญอีเมล',
                    href: '/email/campaign.html',
                    date: todayStr
                });
            }
        } catch (_) {}
    }

    const severityRank = { danger: 0, warning: 1, info: 2, success: 3 };
    items.sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));

    const countsByCategory = { ALL: items.length, DOCUMENTS: 0, ORDERS: 0, INVENTORY: 0, FINANCE: 0 };
    for (const it of items) {
        if (countsByCategory[it.category] !== undefined) {
            countsByCategory[it.category]++;
        }
    }

    return {
        total: items.length,
        countsByCategory,
        isFinanceAllowed,
        items
    };
}

module.exports = {
    getNotificationsForUser
};
