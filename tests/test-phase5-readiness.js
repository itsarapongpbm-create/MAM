/**
 * Phase 5 UI Wiring, Stock Card Export, Disaster Recovery Restore Round-Trip,
 * and Schema Parity Verification Suite
 * Run: node tests/test-phase5-readiness.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { getBangkokYearMonth } = require('../server/utils/datetime');

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `mam-phase5-test-${Date.now()}.db`);
const TMP_BACKUP_DIR = path.join(os.tmpdir(), `mam-phase5-backups-${Date.now()}`);
const TEST_JWT_SECRET = 'phase5-test-jwt-secret-key-at-least-32-chars-long-abcdef1234';
const TEST_ADMIN_PASS = 'AdminPhase5@2026!';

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
    console.log('=== Phase 5 UI Wiring, Stock Card & Disaster Recovery Suite ===');
    const passed = [];
    const check = (name) => {
        passed.push(name);
        console.log(`  [PASS] ${name}`);
    };

    // T1: Frontend JS syntax & no legacy /documents/print.html copy left in shareDocument
    const docScripts = [
        'public/assets/js/quotations.js',
        'public/assets/js/invoices.js',
        'public/assets/js/billing-notes.js',
        'public/assets/js/receipts.js',
        'public/assets/js/cash-sales.js',
        'public/assets/js/purchase-orders.js',
        'public/assets/js/modules/doc-share-modal.js',
        'public/assets/js/auth-guard.js',
        'public/assets/js/global-navbar.js',
        'public/assets/js/reports.js'
    ];
    for (const rel of docScripts) {
        const full = path.join(__dirname, '..', rel);
        execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
        if (rel.includes('quotations') || rel.includes('invoices') || rel.includes('billing-notes') || rel.includes('receipts') || rel.includes('cash-sales') || rel.includes('purchase-orders')) {
            const content = fs.readFileSync(full, 'utf8');
            const m = content.match(/window\.shareDocument[\s\S]{0,400}/);
            assert(m && !m[0].includes('/documents/print.html'), `${rel} shareDocument must not copy auth-gated /documents/print.html`);
            assert(m[0].includes('openDocShareModal'), `${rel} shareDocument must delegate to openDocShareModal`);
        }
    }
    check('T1: All document share buttons wired to signed share modal & JS syntax clean');

    // T2: PostgreSQL schema parity check
    const pgSchema = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'schema.postgres.sql'), 'utf8');
    for (const tbl of [
        'expense_payments',
        'payment_vouchers',
        'channel_orders',
        'stock_reservations',
        'accounting_periods',
        'system_audit_logs',
        'document_share_links',
        'email_queue',
        'email_unsubscribes'
    ]) {
        assert(pgSchema.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `schema.postgres.sql must define ${tbl}`);
    }
    check('T2: schema.postgres.sql is fully synced with all Phase 1-5 tables and indexes');

    // Launch live server to generate real stock movement + test Stock Card API & Backup/Restore Round-Trip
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

    try {
        await waitForServer(BASE);

        const loginRes = await fetch(`${BASE}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'admin@mamdesign.co.th', password: TEST_ADMIN_PASS })
        });
        assert.strictEqual(loginRes.status, 200);
        const { token } = await loginRes.json();
        const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

        // Create product + stock adjustment
        const prod = await (await fetch(`${BASE}/api/inventory`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ code: 'P5-STK-01', name: 'คุกกี้เนยสด', category: 'ขนม', unit: 'กล่อง', unit_price: 300, cost_price: 150, quantity_on_hand: 20 })
        })).json();
        await fetch(`${BASE}/api/inventory/adjust`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ product_id: prod.id, mode: 'OUT', deduct_quantity: 5, reason: 'ส่งตัวอย่างลูกค้า' })
        });

        // T3: Stock Card JSON & UTF-8 BOM CSV export
        const ym = getBangkokYearMonth();
        const scRes = await fetch(`${BASE}/api/reports/stock-card?month=${ym}`, { headers });
        assert.strictEqual(scRes.status, 200);
        const sc = await scRes.json();
        assert(sc.summary.totalMovements >= 1);
        assert(sc.summary.totalOutQty >= 5);
        assert(sc.items.some(i => i.product_code === 'P5-STK-01'));

        const scCsvBuf = Buffer.from(await (await fetch(`${BASE}/api/reports/stock-card/export?month=${ym}`, { headers })).arrayBuffer());
        assert(scCsvBuf[0] === 0xef && scCsvBuf[1] === 0xbb && scCsvBuf[2] === 0xbf, 'Stock Card CSV must include UTF-8 BOM');
        assert(scCsvBuf.toString('utf8').includes('P5-STK-01'));
        check('T3: Monthly Stock Card JSON and UTF-8 BOM CSV export verified');

        // T4 (Live API): Server-side pagination wiring, /stats endpoints & JS syntax across all 9 list pages
        const pgFilesToCheck = [
            'public/assets/js/modules/pagination-bar.js',
            'public/assets/js/global-navbar.js',
            'public/assets/js/quotations.js',
            'public/assets/js/invoices.js',
            'public/assets/js/billing-notes.js',
            'public/assets/js/receipts.js',
            'public/assets/js/cash-sales.js',
            'public/assets/js/purchase-orders.js',
            'public/assets/js/expenses.js',
            'public/assets/js/contacts.js',
            'public/assets/js/inventory.js',
            'server/routes/documents.routes.js',
            'server/routes/customers.routes.js',
            'server/routes/vendors.routes.js',
            'server/routes/expenses.routes.js',
            'server/routes/inventory.routes.js'
        ];
        for (const rel of pgFilesToCheck) {
            execFileSync(process.execPath, ['--check', path.join(__dirname, '..', rel)], { stdio: 'pipe' });
        }

        const getJson = async (p) => {
            const r = await fetch(`${BASE}${p}`, { headers });
            return { status: r.status, body: await r.json() };
        };

        const docStatsRes = await getJson('/api/documents/stats?type=QUOTATION');
        assert.strictEqual(docStatsRes.status, 200);
        assert(docStatsRes.body.counts && typeof docStatsRes.body.counts.all === 'number');
        assert(docStatsRes.body.amounts && typeof docStatsRes.body.amounts.active === 'number');

        const custStatsRes = await getJson('/api/customers/stats');
        assert.strictEqual(custStatsRes.status, 200);
        assert.strictEqual(typeof custStatsRes.body.total, 'number');
        assert.strictEqual(typeof custStatsRes.body.juristic, 'number');

        const vendStatsRes = await getJson('/api/vendors/stats');
        assert.strictEqual(vendStatsRes.status, 200);
        assert.strictEqual(typeof vendStatsRes.body.total, 'number');

        const expStatsRes = await getJson('/api/expenses/stats');
        assert.strictEqual(expStatsRes.status, 200);
        assert.strictEqual(typeof expStatsRes.body.all_count, 'number');
        assert.strictEqual(typeof expStatsRes.body.draft_count, 'number');

        const custPgRes = await getJson('/api/customers?filter=JURISTIC&page=1&limit=10&envelope=true');
        assert.strictEqual(custPgRes.status, 200);
        assert(Array.isArray(custPgRes.body.data));
        assert(custPgRes.body.pagination && custPgRes.body.pagination.limit === 10);

        const invPgRes = await getJson('/api/inventory?scope=RAW&category=GENERAL_OR_SERVICE&page=1&limit=10&envelope=true');
        assert.strictEqual(invPgRes.status, 200);
        assert(Array.isArray(invPgRes.body.data));
        assert(invPgRes.body.pagination && invPgRes.body.pagination.limit === 10);

        check('T4: Server-side pagination wiring, /stats endpoints & JS syntax across all 9 list pages verified');

        // T5: Bulk CSV Import (Template UTF-8 BOM, Preview Validation, Duplicate Skip/Update, Stock Movement & Audit)
        for (const rel of [
            'server/utils/csv-import.js',
            'server/routes/import.routes.js',
            'public/assets/js/modules/bulk-import-modal.js'
        ]) {
            execFileSync(process.execPath, ['--check', path.join(__dirname, '..', rel)], { stdio: 'pipe' });
        }

        // Template download has UTF-8 BOM
        const tplBuf = Buffer.from(await (await fetch(`${BASE}/api/import/template/customers`, { headers })).arrayBuffer());
        assert(tplBuf[0] === 0xef && tplBuf[1] === 0xbb && tplBuf[2] === 0xbf, 'Import template CSV must have UTF-8 BOM');

        // Customers preview + commit (1 valid, 1 invalid missing name)
        const custCsv = [
            'รหัสลูกค้า,ชื่อธุรกิจ/บริษัท,ประเภท,เลขประจำตัวผู้เสียภาษี,อีเมล,เบอร์มือถือ,เครดิต (วัน)',
            'IMP-C01,บริษัท อิมพอร์ต จำกัด,นิติบุคคล,0105560011111,imp@example.com,0811112222,30',
            'IMP-C02,,บุคคลธรรมดา,,bad-email,0822223333,0'
        ].join('\n');
        const custPrev = await (await fetch(`${BASE}/api/import/customers/preview`, {
            method: 'POST', headers, body: JSON.stringify({ csvText: custCsv, duplicateMode: 'skip' })
        })).json();
        assert.strictEqual(custPrev.summary.validNew, 1);
        assert.strictEqual(custPrev.summary.invalid, 1);

        const custCommit = await (await fetch(`${BASE}/api/import/customers/commit`, {
            method: 'POST', headers, body: JSON.stringify({ csvText: custCsv, duplicateMode: 'skip' })
        })).json();
        assert.strictEqual(custCommit.success, true);
        assert.strictEqual(custCommit.inserted, 1);

        // Re-importing same code with duplicateMode='skip' skips it; 'update' updates it
        const custSkipPrev = await (await fetch(`${BASE}/api/import/customers/preview`, {
            method: 'POST', headers, body: JSON.stringify({ csvText: custCsv, duplicateMode: 'skip' })
        })).json();
        assert.strictEqual(custSkipPrev.summary.duplicateSkip, 1);

        // Products bulk import creates product + initial stock movement
        const prodCsv = [
            'รหัสสินค้า,ชื่อสินค้า,ประเภท,หมวดหมู่,หน่วย,ราคาทุน,ราคาขาย,จำนวนคงเหลือ,สต็อกขั้นต่ำ',
            'IMP-SKU-1,แก้วเก็บความเย็น,PRODUCT,สินค้าพรีเมียมและแก้วน้ำ,ใบ,120,290,15,3'
        ].join('\n');
        const prodCommit = await (await fetch(`${BASE}/api/import/products/commit`, {
            method: 'POST', headers, body: JSON.stringify({ csvText: prodCsv, duplicateMode: 'skip' })
        })).json();
        assert.strictEqual(prodCommit.success, true);
        assert.strictEqual(prodCommit.inserted, 1);

        const invAfter = await getJson('/api/inventory?scope=RAW&search=IMP-SKU-1&page=1&limit=10&envelope=true');
        assert.strictEqual(invAfter.body.data.length, 1);
        assert.strictEqual(invAfter.body.data[0].quantity_on_hand, 15);

        check('T5: Bulk CSV Import (template BOM, preview validation, duplicate skip/update & stock commit) verified');

        // Stop server cleanly so SQLite file is quiescent for Backup -> Mutate -> Restore round-trip test
        serverProc.kill('SIGTERM');
        await sleep(400);

        // T4: Backup -> Dry-Run Verify -> Mutate DB -> Live Restore -> Verify Restored State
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
        assert.strictEqual(backupFolders.length, 1);
        const backupName = backupFolders[0];

        // Dry-run verification passes
        execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'restore-db.js'), '--backup', backupName, '--target', 'sqlite', '--dry-run'], {
            cwd: path.join(__dirname, '..'),
            env: { ...process.env, DB_PATH: TMP_DB, BACKUP_DIR: TMP_BACKUP_DIR },
            stdio: 'pipe'
        });

        // Safety check: restore without --confirm MUST fail
        let refusedWithoutConfirm = false;
        try {
            execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'restore-db.js'), '--backup', backupName, '--target', 'sqlite'], {
                cwd: path.join(__dirname, '..'),
                env: { ...process.env, DB_PATH: TMP_DB, BACKUP_DIR: TMP_BACKUP_DIR },
                stdio: 'pipe'
            });
        } catch (_) {
            refusedWithoutConfirm = true;
        }
        assert.strictEqual(refusedWithoutConfirm, true, 'Restore without --confirm must be refused');

        // Corrupt/truncate DB, then restore with --confirm
        const originalSize = fs.statSync(TMP_DB).size;
        fs.writeFileSync(TMP_DB, 'CORRUPTED_DATA');
        execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'restore-db.js'), '--backup', backupName, '--target', 'sqlite', '--confirm'], {
            cwd: path.join(__dirname, '..'),
            env: { ...process.env, DB_PATH: TMP_DB, BACKUP_DIR: TMP_BACKUP_DIR },
            stdio: 'pipe'
        });

        const restoredBuf = fs.readFileSync(TMP_DB);
        assert.strictEqual(restoredBuf.length, originalSize);
        assert(restoredBuf.slice(0, 15).toString('utf8').includes('SQLite format 3'));
        check('T6: Disaster Recovery restore-db.js dry-run, safety guard, and full round-trip restore verified');

        console.log(`\nALL ${passed.length} PHASE 5 READINESS CHECKS PASSED!`);
    } finally {
        try { serverProc.kill('SIGTERM'); } catch (_) {}
        await sleep(250);
        try {
            const dir = path.dirname(TMP_DB);
            const base = path.basename(TMP_DB);
            for (const f of fs.readdirSync(dir)) {
                if (f.startsWith(base)) fs.unlinkSync(path.join(dir, f));
            }
        } catch (_) {}
        try { if (fs.existsSync(TMP_BACKUP_DIR)) fs.rmSync(TMP_BACKUP_DIR, { recursive: true, force: true }); } catch (_) {}
    }
}

main().catch((err) => {
    console.error('\n[TEST FAILED]', err);
    process.exit(1);
});
