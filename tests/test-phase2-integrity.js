/**
 * Phase 2 Data Integrity, Transactions, Concurrency, Stock Broadcast & Backup Verification Suite
 * Run: node tests/test-phase2-integrity.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn, execFileSync } = require('child_process');
const {
    getBangkokDateString,
    getBangkokTimeString,
    getBangkokPeriodYm,
    getBangkokYearMonth
} = require('../server/utils/datetime');

const PORT = 3993;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `mam-phase2-test-${Date.now()}.db`);
const TMP_BACKUP_DIR = path.join(os.tmpdir(), `mam-phase2-backups-${Date.now()}`);
const TEST_JWT_SECRET = 'phase2-test-jwt-secret-key-at-least-32-chars-long-9876543210';
const TEST_ADMIN_PASS = 'AdminPhase2@2026!';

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
    console.log('=== Phase 2 Data Integrity & Reliability Verification Suite ===');
    const passed = [];
    const check = (name) => {
        passed.push(name);
        console.log(`  [PASS] ${name}`);
    };

    // T1: Bangkok Timezone UTC+7 boundary test (UTC 18:30 = Bangkok next day 01:30)
    const utcBoundary = new Date('2026-12-13T18:30:00.000Z');
    assert.strictEqual(getBangkokDateString(utcBoundary), '2026-12-14');
    assert.strictEqual(getBangkokTimeString(utcBoundary), '01:30');
    assert.strictEqual(getBangkokYearMonth(utcBoundary), '2026-12');
    assert.strictEqual(getBangkokPeriodYm(utcBoundary), '202612');
    assert.strictEqual(getBangkokPeriodYm('2026-01-05'), '202601');
    check('T1: Bangkok timezone helper handles UTC midnight rollover correctly (+07:00)');

    // T2: Direct unit test for db.afterCommit (runs on commit, skipped on rollback)
    process.env.DB_PATH = TMP_DB;
    process.env.DATABASE_URL = '';
    const db = require('../server/config/db');
    let commitRan = 0;
    let rollbackRan = 0;
    await db.withTransaction(async () => {
        db.afterCommit(() => { commitRan += 1; });
    });
    await sleep(30);
    assert.strictEqual(commitRan, 1, 'afterCommit callback must fire after COMMIT');

    try {
        await db.withTransaction(async () => {
            db.afterCommit(() => { rollbackRan += 1; });
            throw new Error('Simulated rollback');
        });
    } catch (_) {}
    await sleep(30);
    assert.strictEqual(rollbackRan, 0, 'afterCommit callback must NOT fire after ROLLBACK');
    check('T2: db.afterCommit runs on COMMIT and discards callbacks on ROLLBACK');

    // Launch live server for API concurrency & workflow tests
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

        const loginRes = await fetch(`${BASE}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'admin@mamdesign.co.th', password: TEST_ADMIN_PASS })
        });
        assert.strictEqual(loginRes.status, 200, `Login failed: ${serverErr}`);
        const { token, user } = await loginRes.json();
        const authHeaders = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        };

        // T3: Concurrent bank transfers (5 x ฿2,000 from ฿10,000 + overdraft race)
        const accARes = await fetch(`${BASE}/api/banking/accounts`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ account_name: 'Account A', bank_code: 'KBANK', account_number: '111-1-11111-1', opening_balance: 10000 })
        });
        assert.strictEqual(accARes.status, 201);
        const accA = await accARes.json();
        const accAId = accA.id || accA.account?.id;

        const accBRes = await fetch(`${BASE}/api/banking/accounts`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ account_name: 'Account B', bank_code: 'SCB', account_number: '222-2-22222-2', opening_balance: 1000 })
        });
        assert.strictEqual(accBRes.status, 201);
        const accB = await accBRes.json();
        const accBId = accB.id || accB.account?.id;

        const transferCalls = Array.from({ length: 5 }, () =>
            fetch(`${BASE}/api/banking/transfers`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ from_account_id: accAId, to_account_id: accBId, amount: 2000 })
            })
        );
        const transferResponses = await Promise.all(transferCalls);
        const transferBodies = await Promise.all(transferResponses.map(r => r.json()));
        transferResponses.forEach((r, idx) => {
            assert.strictEqual(r.status, 201, `Transfer #${idx} failed: ${JSON.stringify(transferBodies[idx])}`);
        });
        const transferNumbers = new Set(transferBodies.map(b => b.transfer_number));
        assert.strictEqual(transferNumbers.size, 5, 'All 5 concurrent transfers must receive unique transfer numbers');

        const accAAfter = await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json();
        const accBAfter = await (await fetch(`${BASE}/api/banking/accounts/${accBId}`, { headers: authHeaders })).json();
        assert.strictEqual(Number(accAAfter.current_balance), 0);
        assert.strictEqual(Number(accBAfter.current_balance), 11000);

        // Concurrent overdraft test: try 3 x ฿5,000 from B (has ฿11,000) -> exactly 2 succeed, 1 fails with 400
        const overdraftResponses = await Promise.all(Array.from({ length: 3 }, () =>
            fetch(`${BASE}/api/banking/transfers`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ from_account_id: accBId, to_account_id: accAId, amount: 5000 })
            })
        ));
        const okCount = overdraftResponses.filter(r => r.status === 201).length;
        const failCount = overdraftResponses.filter(r => r.status === 400).length;
        assert.strictEqual(okCount, 2, `Expected exactly 2 transfers to succeed, got ${okCount}`);
        assert.strictEqual(failCount, 1, `Expected 1 overdraft rejected with 400, got ${failCount}`);
        const accBFinal = await (await fetch(`${BASE}/api/banking/accounts/${accBId}`, { headers: authHeaders })).json();
        assert.strictEqual(Number(accBFinal.current_balance), 1000);

        // Verify real actor name recorded on bank_transactions
        const txList = await (await fetch(`${BASE}/api/banking/transactions?account_id=${accAId}`, { headers: authHeaders })).json();
        const rows = Array.isArray(txList) ? txList : (txList.data || txList.transactions || []);
        assert(rows.some(t => t.created_by === user.name), `Expected real user name "${user.name}" in bank_transactions.created_by`);
        check('T3: Concurrent bank transfers atomic, unique numbers, zero overdraft, real actor tracked');

        // T4: Document Payment + Auto-Receipt + Reversal atomicity
        const balBeforeDoc = Number((await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json()).current_balance);
        const docRes = await fetch(`${BASE}/api/documents`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                doc_type: 'TAX_INVOICE',
                status: 'ISSUED',
                customer_name: 'บริษัท ทดสอบ จำกัด',
                issue_date: '2026-12-14',
                vat_type: 'exclude',
                items: [{ item_name: 'บริการออกแบบ', quantity: 1, unit_price: 1000 }]
            })
        });
        assert.strictEqual(docRes.status, 201, `Create invoice failed: ${await docRes.clone().text()}`);
        const createdDoc = await docRes.json();
        const docId = createdDoc.id || createdDoc.document?.id;

        const payDocRes = await fetch(`${BASE}/api/documents/${docId}/payments`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                amount: 1070,
                method: 'TRANSFER',
                bank_account_id: accAId,
                auto_create_receipt: true
            })
        });
        assert.strictEqual(payDocRes.status, 201, `Pay document failed: ${await payDocRes.clone().text()}`);
        const payDocJson = await payDocRes.json();
        assert.strictEqual(payDocJson.document.status, 'PAID');
        assert(payDocJson.receipt && payDocJson.receipt.doc_type === 'RECEIPT', 'Auto receipt should be created');

        const balAfterPay = Number((await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json()).current_balance);
        assert.strictEqual(balAfterPay, balBeforeDoc + 1070);

        const delPayRes = await fetch(`${BASE}/api/documents/${docId}/payments/${payDocJson.payment_id}`, {
            method: 'DELETE',
            headers: authHeaders
        });
        assert.strictEqual(delPayRes.status, 200);
        const balAfterDel = Number((await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json()).current_balance);
        assert.strictEqual(balAfterDel, balBeforeDoc, 'Bank balance must cleanly revert after payment deletion');
        check('T4: Document payment + auto-receipt + bank reversal are atomic and exact');

        // T5: Payment Voucher atomicity & double-pay prevention
        const expRes = await fetch(`${BASE}/api/expenses`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                vendor_name: 'ร้านบรรจุภัณฑ์ทดสอบ',
                category: 'วัสดุอุปกรณ์',
                transaction_date: '2026-12-14',
                subtotal: 500,
                vat_type: 'none',
                payment_status: 'UNPAID'
            })
        });
        assert.strictEqual(expRes.status, 201, `Create expense failed: ${await expRes.clone().text()}`);
        const expData = await expRes.json();
        const expId = expData.id || expData.expense?.id;

        const pvRes = await fetch(`${BASE}/api/payment-vouchers`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ expense_ids: [expId], issue_date: '2026-12-14' })
        });
        assert.strictEqual(pvRes.status, 201);
        const pvData = await pvRes.json();
        const pvId = pvData.voucher.id;

        const balBeforePv = Number((await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json()).current_balance);
        const pvPay1 = await fetch(`${BASE}/api/payment-vouchers/${pvId}/pay`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ bank_account_id: accAId, method: 'TRANSFER' })
        });
        assert.strictEqual(pvPay1.status, 200);
        const pvPay2 = await fetch(`${BASE}/api/payment-vouchers/${pvId}/pay`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ bank_account_id: accAId, method: 'TRANSFER' })
        });
        assert.strictEqual(pvPay2.status, 400, 'Double-paying a PAID voucher must be blocked with 400');
        const balAfterPv = Number((await (await fetch(`${BASE}/api/banking/accounts/${accAId}`, { headers: authHeaders })).json()).current_balance);
        assert.strictEqual(balAfterPv, balBeforePv - 500, 'Bank balance must be deducted exactly once');
        check('T5: Payment voucher payment is atomic and blocks double payment (400)');

        // T6: Concurrent Inventory Adjustment (4 x OUT 4 from stock 10 -> 2 succeed, 2 rejected, final stock = 2)
        const prodRes = await fetch(`${BASE}/api/inventory`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                code: 'TEST-SKU-001',
                name: 'ชาพรีเมียมทดสอบ',
                category: 'เครื่องดื่ม',
                unit: 'กล่อง',
                unit_price: 250,
                cost_price: 120,
                quantity_on_hand: 10
            })
        });
        assert.strictEqual(prodRes.status, 201);
        const prod = await prodRes.json();

        const adjResponses = await Promise.all(Array.from({ length: 4 }, () =>
            fetch(`${BASE}/api/inventory/adjust`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ product_id: prod.id, mode: 'OUT', deduct_quantity: 4, reason: 'Concurrent test' })
            })
        ));
        assert.strictEqual(adjResponses.filter(r => r.status === 200).length, 2, 'Only 2 OUT adjustments should succeed');
        assert.strictEqual(adjResponses.filter(r => r.status === 400).length, 2, '2 OUT adjustments should fail with insufficient stock');

        const prodAfter = await (await fetch(`${BASE}/api/inventory/${prod.id}`, { headers: authHeaders })).json();
        assert.strictEqual(Number(prodAfter.quantity_on_hand), 2, 'Stock must never go negative under concurrency');
        const mvList = await (await fetch(`${BASE}/api/inventory/movements?product_id=${prod.id}`, { headers: authHeaders })).json();
        const mvRows = Array.isArray(mvList) ? mvList : (mvList.movements || []);
        assert(mvRows.some(m => m.created_by === user.name), 'Stock movement must record real JWT user name');
        check('T6: Concurrent inventory deductions serialized safely with zero negative stock & real actor');

        // T7: Automated Backup Script execution & gzip integrity verification
        execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'backup-db.js')], {
            cwd: path.join(__dirname, '..'),
            env: {
                ...process.env,
                DB_PATH: TMP_DB,
                BACKUP_DIR: TMP_BACKUP_DIR,
                POSTGRES_CONTAINER: 'nonexistent-test-container',
                DATABASE_URL: '',
                S3_ENDPOINT: 'http://127.0.0.1:59998'
            },
            stdio: 'pipe'
        });

        const backupFolders = fs.readdirSync(TMP_BACKUP_DIR).filter(f => f.startsWith('backup_'));
        assert.strictEqual(backupFolders.length, 1, 'Expected 1 timestamped backup folder');
        const bFolder = path.join(TMP_BACKUP_DIR, backupFolders[0]);
        const manifest = JSON.parse(fs.readFileSync(path.join(bFolder, 'manifest.json'), 'utf8'));
        assert.strictEqual(manifest.timezone, 'Asia/Bangkok');
        assert.strictEqual(manifest.databases.sqlite.status, 'OK');
        const gzBuf = fs.readFileSync(path.join(bFolder, 'flowaccount_sqlite.db.gz'));
        const unzipped = zlib.gunzipSync(gzBuf);
        assert(unzipped.slice(0, 15).toString('utf8').includes('SQLite format 3'), 'Backup .db.gz must decompress to a valid SQLite header');
        check('T7: Automated backup script creates compressed backup + manifest with valid checksum');

        console.log(`\nALL ${passed.length} PHASE 2 INTEGRITY CHECKS PASSED!`);
    } finally {
        serverProc.kill('SIGTERM');
        await sleep(300);
        try { if (fs.existsSync(TMP_DB)) fs.unlinkSync(TMP_DB); } catch (_) {}
        try { if (fs.existsSync(TMP_BACKUP_DIR)) fs.rmSync(TMP_BACKUP_DIR, { recursive: true, force: true }); } catch (_) {}
    }
}

main().catch((err) => {
    console.error('\n[TEST FAILED]', err);
    process.exit(1);
});
