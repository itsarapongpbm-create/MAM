/**
 * Phase 3 Accounting, Thai Tax Reports (PP30 / PND3-53 RD Prep / P&L / AR-AP Aging),
 * Dashboard Formula Accuracy, Period Lock (423), and System Audit Log Verification Suite
 * Run: node tests/test-phase3-accounting.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { getBangkokYearMonth, getBangkokDateString } = require('../server/utils/datetime');

const PORT = 3995;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `mam-phase3-test-${Date.now()}.db`);
const TEST_JWT_SECRET = 'phase3-test-jwt-secret-key-at-least-32-chars-long-1122334455';
const TEST_ADMIN_PASS = 'AdminPhase3@2026!';

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await fetch(`${url}/api/health`);
            if (res.ok) return;
        } catch (_) {}
        await sleep(250);
    }
    throw new Error('Server did not become healthy in time');
}

async function main() {
    console.log('=== Phase 3 Accounting & Thai Tax Reports Verification Suite ===');
    const passed = [];
    const check = (name) => {
        passed.push(name);
        console.log(`  [PASS] ${name}`);
    };

    const serverProc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
        cwd: path.join(__dirname, '..'),
        env: {
            ...process.env,
            NODE_ENV: 'development',
            PORT: String(PORT),
            DB_PATH: TMP_DB,
            DATABASE_URL: '',
            JWT_SECRET: TEST_JWT_SECRET,
            ADMIN_INITIAL_PASSWORD: TEST_ADMIN_PASS,
            API_RATE_LIMIT_PER_MIN: '1000'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverErr = '';
    serverProc.stderr.on('data', d => { serverErr += d.toString(); });

    try {
        await waitForServer(BASE);

        const login = async (email, password) => {
            const r = await fetch(`${BASE}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            assert.strictEqual(r.status, 200, `Login failed for ${email}: ${serverErr}`);
            return r.json();
        };

        const adminLogin = await login('admin@mamdesign.co.th', TEST_ADMIN_PASS);
        const adminHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminLogin.token}` };

        // Create ACCOUNTANT and SALES users
        await fetch(`${BASE}/api/users`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({ name: 'Accountant A', email: 'acc3@mam.co.th', role: 'ACCOUNTANT', password: 'AccPassword@123' })
        });
        await fetch(`${BASE}/api/users`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({ name: 'Sales S', email: 'sales3@mam.co.th', role: 'SALES', password: 'SalesPassword@123' })
        });
        const accToken = (await login('acc3@mam.co.th', 'AccPassword@123')).token;
        const salesToken = (await login('sales3@mam.co.th', 'SalesPassword@123')).token;
        const accHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${accToken}` };
        const salesHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${salesToken}` };

        // T1: RBAC on /api/reports/*
        for (const ep of ['/api/reports/vat', '/api/reports/wht', '/api/reports/pnl', '/api/reports/aging', '/api/reports/periods', '/api/reports/audit-logs']) {
            const rSales = await fetch(`${BASE}${ep}`, { headers: salesHeaders });
            assert.strictEqual(rSales.status, 403, `SALES must get 403 on ${ep}`);
            const rAcc = await fetch(`${BASE}${ep}`, { headers: accHeaders });
            assert.strictEqual(rAcc.status, 200, `ACCOUNTANT must get 200 on ${ep}`);
        }
        check('T1: /api/reports/* RBAC enforced (ADMIN/ACCOUNTANT allowed, SALES blocked with 403)');

        // T2: PP30 Output VAT & Input VAT (with DN +, CN -, Quotation ignored, Cancelled Expense ignored)
        const postDoc = async (payload) => {
            const r = await fetch(`${BASE}/api/documents`, { method: 'POST', headers: adminHeaders, body: JSON.stringify(payload) });
            assert.strictEqual(r.status, 201, `Create doc failed: ${await r.clone().text()}`);
            return r.json();
        };

        await postDoc({
            doc_type: 'TAX_INVOICE', status: 'ISSUED', issue_date: '2026-11-10', due_date: '2026-11-25',
            customer_name: 'บจก. ลูกค้าหนึ่ง', customer_tax_id: '0105560000001',
            subtotal: 10000, vat_type: 'exclude', vat_amount: 700, grand_total: 10700,
            items: [{ item_name: 'กระเช้าปีใหม่', quantity: 10, unit_price: 1000 }]
        });
        await postDoc({
            doc_type: 'DEBIT_NOTE', status: 'ISSUED', issue_date: '2026-11-12', due_date: '2026-11-25',
            customer_name: 'บจก. ลูกค้าหนึ่ง', customer_tax_id: '0105560000001',
            subtotal: 1000, vat_type: 'exclude', vat_amount: 70, grand_total: 1070,
            items: [{ item_name: 'เพิ่มค่าจัดส่ง', quantity: 1, unit_price: 1000 }]
        });
        await postDoc({
            doc_type: 'CREDIT_NOTE', status: 'ISSUED', issue_date: '2026-11-18',
            customer_name: 'บจก. ลูกค้าหนึ่ง', customer_tax_id: '0105560000001',
            subtotal: 2000, vat_type: 'exclude', vat_amount: 140, grand_total: 2140,
            items: [{ item_name: 'ลดหนี้สินค้าชำรุด', quantity: 2, unit_price: 1000 }]
        });
        // Quotation MUST NOT appear in VAT or P&L
        await postDoc({
            doc_type: 'QUOTATION', status: 'APPROVED', issue_date: '2026-11-15',
            customer_name: 'บจก. แค่เสนอราคา', subtotal: 50000, vat_type: 'exclude', vat_amount: 3500, grand_total: 53500,
            items: [{ item_name: 'เสนอราคา', quantity: 1, unit_price: 50000 }]
        });

        // Expense with VAT 7% + WHT 3%
        const exp1Res = await fetch(`${BASE}/api/expenses`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                vendor_name: 'บจก. กล่องสวย', vendor_tax_id: '0105560000099',
                category: 'บรรจุภัณฑ์', transaction_date: '2026-11-14', due_date: '2026-11-20',
                subtotal: 4000, vat_type: 'exclude', wht_rate: 3, payment_status: 'UNPAID'
            })
        });
        assert.strictEqual(exp1Res.status, 201);
        // Cancelled expense MUST NOT be counted
        await fetch(`${BASE}/api/expenses`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                vendor_name: 'บิลยกเลิก', category: 'ทั่วไป', transaction_date: '2026-11-16',
                subtotal: 9999, vat_type: 'exclude', payment_status: 'CANCELLED'
            })
        });

        const vatRes = await fetch(`${BASE}/api/reports/vat?month=2026-11`, { headers: accHeaders });
        assert.strictEqual(vatRes.status, 200);
        const vat = await vatRes.json();
        assert.strictEqual(vat.summary.outputBase, 9000);
        assert.strictEqual(vat.summary.outputVat, 630);
        assert.strictEqual(vat.summary.inputBase, 4000);
        assert.strictEqual(vat.summary.inputVat, 280);
        assert.strictEqual(vat.summary.netVat, 350);
        assert.strictEqual(vat.summary.vatPayable, 350);

        const vatCsvBuf = Buffer.from(await (await fetch(`${BASE}/api/reports/vat/export?month=2026-11&side=all`, { headers: accHeaders })).arrayBuffer());
        assert(vatCsvBuf[0] === 0xef && vatCsvBuf[1] === 0xbb && vatCsvBuf[2] === 0xbf, 'VAT CSV must start with UTF-8 BOM bytes (EF BB BF)');
        const vatCsv = vatCsvBuf.toString('utf8');
        assert(vatCsv.includes('บจก. ลูกค้าหนึ่ง') && vatCsv.includes('บจก. กล่องสวย'));
        check('T2: PP30 Output/Input VAT calculates DN(+), CN(-), ignores QT/CANCELLED & exports UTF-8 BOM CSV');

        // T3: WHT PND3/53 Summary + RD Prep (.txt pipe-delimited with Buddhist Era date)
        const createWht = async (payload) => {
            const r = await fetch(`${BASE}/api/withholding-taxes`, { method: 'POST', headers: accHeaders, body: JSON.stringify(payload) });
            assert.strictEqual(r.status, 201, `Create WHT failed: ${await r.clone().text()}`);
            return r.json();
        };
        await createWht({
            form_type: 'ภ.ง.ด.53', doc_date: '2026-11-15', payment_date: '2026-11-15',
            payee_type: 'juristic', payee_name: 'บจก. ขนส่งไว', payee_tax_id: '0105561234567',
            payee_address: '123 กทม 10110', income_type: 'ค่าบริการ', income_amount: 10000, tax_rate: 3
        });
        await createWht({
            form_type: 'ภ.ง.ด.3', doc_date: '2026-11-20', payment_date: '2026-11-20',
            payee_type: 'individual', payee_name: 'นายสมชาย ฟรีแลนซ์', payee_tax_id: '1100100123456',
            payee_address: '456 นนทบุรี 11000', income_type: 'ค่าออกแบบ', income_amount: 5000, tax_rate: 3
        });

        const whtJson = await (await fetch(`${BASE}/api/reports/wht?month=2026-11`, { headers: accHeaders })).json();
        assert.strictEqual(whtJson.summary.totalCount, 2);
        assert.strictEqual(whtJson.summary.totalIncome, 15000);
        assert.strictEqual(whtJson.summary.totalTax, 450);

        const rdPrepTxt = await (await fetch(`${BASE}/api/reports/wht/export?month=2026-11&form_type=${encodeURIComponent('ภ.ง.ด.53')}&format=rdprep`, { headers: accHeaders })).text();
        assert(rdPrepTxt.includes('|0105561234567|00000|'), 'RD Prep must contain 13-digit tax ID and 00000 branch');
        assert(rdPrepTxt.includes('|15/11/2569|'), 'RD Prep must convert 2026-11-15 to Buddhist Era 15/11/2569');
        assert(rdPrepTxt.includes('|10000.00|300.00|1'), 'RD Prep must include income, tax, and condition code 1');
        check('T3: WHT PND3/53 summary and RD Prep pipe-delimited export with Buddhist Era dates verified');

        // T4: P&L & Dashboard pre-VAT + CN + COGS math accuracy
        const pnlNov = await (await fetch(`${BASE}/api/reports/pnl?month=2026-11`, { headers: accHeaders })).json();
        assert.strictEqual(pnlNov.revenue.netRevenue, 9000);
        assert.strictEqual(pnlNov.operatingExpenses.total, 4000);
        assert.strictEqual(pnlNov.netProfit, 5000);

        // Current Bangkok month Dashboard check (with COGS from inventory)
        const todayStr = getBangkokDateString();
        const curYm = getBangkokYearMonth();
        const prod = await (await fetch(`${BASE}/api/inventory`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ code: 'P3-COGS-01', name: 'สินค้าต้นทุน200', category: 'สินค้า', unit: 'ชิ้น', unit_price: 500, cost_price: 200, quantity_on_hand: 10 })
        })).json();
        await postDoc({
            doc_type: 'TAX_INVOICE', status: 'ISSUED', issue_date: todayStr, due_date: todayStr,
            customer_name: 'ลูกค้าเดือนนี้', subtotal: 1000, vat_type: 'exclude', vat_amount: 70, grand_total: 1070,
            items: [{ product_id: prod.id, item_name: 'สินค้าต้นทุน200', quantity: 2, unit_price: 500 }]
        });
        await postDoc({
            doc_type: 'CREDIT_NOTE', status: 'ISSUED', issue_date: todayStr,
            customer_name: 'ลูกค้าเดือนนี้', subtotal: 100, vat_type: 'exclude', vat_amount: 7, grand_total: 107,
            items: [{ item_name: 'ส่วนลดหลังการขาย', quantity: 1, unit_price: 100 }]
        });
        await fetch(`${BASE}/api/expenses`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({
                vendor_name: 'ค่าไฟเดือนนี้', category: 'สาธารณูปโภค', transaction_date: todayStr,
                subtotal: 300, vat_type: 'exclude', wht_rate: 3, payment_status: 'PAID'
            })
        });

        const dash = await (await fetch(`${BASE}/api/dashboard/metrics?period=this_month`, { headers: accHeaders })).json();
        assert.strictEqual(dash.basis, 'EX_VAT');
        assert.strictEqual(dash.revenue.total, 900, `Expected pre-VAT net revenue 900, got ${dash.revenue.total}`);
        assert.strictEqual(dash.revenue.creditNotes, 100);
        assert.strictEqual(dash.cogs.total, 400, `Expected COGS 400 (2 x 200), got ${dash.cogs.total}`);
        assert.strictEqual(dash.expenses.total, 300, `Expected pre-VAT expense 300 (not 312), got ${dash.expenses.total}`);
        assert.strictEqual(dash.profit.grossTotal, 500);
        assert.strictEqual(dash.profit.total, 200);
        check('T4: Dashboard & P&L calculate exact pre-VAT revenue (net CN/DN), COGS, pre-VAT expenses & net profit');

        // T5: AR / AP Aging Buckets
        await postDoc({
            doc_type: 'TAX_INVOICE', status: 'ISSUED', issue_date: '2026-07-01', due_date: '2026-08-01',
            customer_name: 'ลูกหนี้ค้างนาน', subtotal: 5000, vat_type: 'none', vat_amount: 0, grand_total: 5000,
            items: [{ item_name: 'ค้างเกิน90วัน', quantity: 1, unit_price: 5000 }]
        });
        const aging = await (await fetch(`${BASE}/api/reports/aging?as_of=2026-12-14`, { headers: accHeaders })).json();
        assert.strictEqual(aging.ar.totals.d90_plus, 5000, 'Invoice due 2026-08-01 must fall in d90_plus');
        assert(aging.ar.totals.d1_30 >= 10700, 'Invoice due 2026-11-25 must fall in d1_30 (19 days overdue)');
        assert(aging.ap.totals.d1_30 >= 4160, 'Expense due 2026-11-20 must fall in AP d1_30');
        const agingCsvBuf = Buffer.from(await (await fetch(`${BASE}/api/reports/aging/export?type=ar&as_of=2026-12-14`, { headers: accHeaders })).arrayBuffer());
        assert(agingCsvBuf[0] === 0xef && agingCsvBuf[1] === 0xbb && agingCsvBuf[2] === 0xbf && agingCsvBuf.toString('utf8').includes('ลูกหนี้ค้างนาน'));
        check('T5: AR & AP Aging classifies overdue buckets accurately and exports CSV');

        // T6: Period Lock (423 Locked) + Admin-Only Unlock + System Audit Trail
        const lockRes = await fetch(`${BASE}/api/reports/periods/lock`, {
            method: 'POST', headers: accHeaders,
            body: JSON.stringify({ period: '2026-11', notes: 'ยื่น ภ.พ.30 เดือน พ.ย. 2569 แล้ว' })
        });
        assert.strictEqual(lockRes.status, 200);

        // Mutations in locked period 2026-11 MUST fail with 423 Locked
        const lockedDoc = await fetch(`${BASE}/api/documents`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ doc_type: 'TAX_INVOICE', status: 'ISSUED', issue_date: '2026-11-28', customer_name: 'ย้อนหลัง', subtotal: 100, grand_total: 100, items: [] })
        });
        assert.strictEqual(lockedDoc.status, 423, `Document in locked period must return 423, got ${lockedDoc.status}`);

        const lockedExp = await fetch(`${BASE}/api/expenses`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ vendor_name: 'ย้อนหลัง', category: 'ทั่วไป', transaction_date: '2026-11-28', subtotal: 100 })
        });
        assert.strictEqual(lockedExp.status, 423, `Expense in locked period must return 423, got ${lockedExp.status}`);

        const lockedWht = await fetch(`${BASE}/api/withholding-taxes`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ form_type: 'ภ.ง.ด.53', doc_date: '2026-11-28', payment_date: '2026-11-28', payee_name: 'X', payee_tax_id: '0105561234567', payee_address: 'BKK', income_type: 'ค่าบริการ', income_amount: 1000, tax_rate: 3 })
        });
        assert.strictEqual(lockedWht.status, 423, `WHT in locked period must return 423, got ${lockedWht.status}`);

        // Accountant CANNOT unlock -> 403
        const accUnlock = await fetch(`${BASE}/api/reports/periods/unlock`, {
            method: 'POST', headers: accHeaders,
            body: JSON.stringify({ period: '2026-11', reason: 'ขอแก้' })
        });
        assert.strictEqual(accUnlock.status, 403, 'ACCOUNTANT must be forbidden from unlocking a locked period');

        // Admin CANNOT unlock without reason -> 400
        const badUnlock = await fetch(`${BASE}/api/reports/periods/unlock`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ period: '2026-11', reason: '' })
        });
        assert.strictEqual(badUnlock.status, 400);

        // Admin unlocks WITH reason -> 200, then 2026-11 document succeeds again!
        const okUnlock = await fetch(`${BASE}/api/reports/periods/unlock`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ period: '2026-11', reason: 'ปรับปรุงใบกำกับภาษีตามคำแนะนำผู้สอบบัญชี' })
        });
        assert.strictEqual(okUnlock.status, 200);

        const afterUnlockDoc = await fetch(`${BASE}/api/documents`, {
            method: 'POST', headers: adminHeaders,
            body: JSON.stringify({ doc_type: 'TAX_INVOICE', status: 'DRAFT', issue_date: '2026-11-28', customer_name: 'หลังปลดล็อก', subtotal: 100, grand_total: 100, items: [] })
        });
        assert.strictEqual(afterUnlockDoc.status, 201);

        // Verify System Audit Logs captured lock & unlock with real actors
        await fetch(`${BASE}/api/company`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ website: 'https://www.giftoryth.com' }) });
        const auditRes = await (await fetch(`${BASE}/api/reports/audit-logs?limit=50`, { headers: accHeaders })).json();
        const actions = new Set((auditRes.logs || []).map(l => l.action));
        assert(actions.has('PERIOD_LOCKED'), 'Audit log must record PERIOD_LOCKED');
        assert(actions.has('PERIOD_UNLOCKED'), 'Audit log must record PERIOD_UNLOCKED');
        assert(actions.has('COMPANY_UPDATED'), 'Audit log must record COMPANY_UPDATED');
        check('T6: Period Lock blocks locked-month mutations (423), Admin-only unlock works, Audit Trail logged');

        console.log(`\nALL ${passed.length} PHASE 3 ACCOUNTING CHECKS PASSED!`);
    } finally {
        serverProc.kill('SIGTERM');
        await sleep(300);
        try { if (fs.existsSync(TMP_DB)) fs.unlinkSync(TMP_DB); } catch (_) {}
    }
}

main().catch((err) => {
    console.error('\n[TEST FAILED]', err);
    process.exit(1);
});
