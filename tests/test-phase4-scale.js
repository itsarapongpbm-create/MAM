/**
 * Phase 4 Scale, Pagination, Document Share & Online Approval,
 * Email Queue + PDPA Unsubscribe, Ops Watchdog & Change Password Verification Suite
 * Run: node tests/test-phase4-scale.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3997;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `mam-phase4-test-${Date.now()}.db`);
const TEST_JWT_SECRET = 'phase4-test-jwt-secret-key-at-least-32-chars-long-5566778899';
const TEST_ADMIN_PASS = 'AdminPhase4@2026!';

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
    console.log('=== Phase 4 Scale, Share Links, Email Queue & Ops Watchdog Suite ===');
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
            API_RATE_LIMIT_PER_MIN: '1000',
            RESEND_API_KEY: '',
            SMTP_USER: '',
            SMTP_PASS: ''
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
        let { token } = await loginRes.json();
        const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });

        // T1: Backward-compatible Server-Side Pagination on documents & customers
        for (let i = 1; i <= 7; i++) {
            await fetch(`${BASE}/api/customers`, {
                method: 'POST',
                headers: headers(),
                body: JSON.stringify({ name: `ลูกค้าทดสอบ ${i}`, contact_type: 'CUSTOMER', email: `cust${i}@example.com` })
            });
        }
        // Without ?page -> returns full array + X-Total-Count header
        const custAllRes = await fetch(`${BASE}/api/customers`, { headers: headers() });
        const custAll = await custAllRes.json();
        assert(Array.isArray(custAll) && custAll.length >= 7);
        assert(Number(custAllRes.headers.get('x-total-count')) >= 7);

        // With ?page=2&limit=3&envelope=true -> returns exact slice + pagination metadata
        const custPage2Res = await fetch(`${BASE}/api/customers?page=2&limit=3&envelope=true`, { headers: headers() });
        const custPage2 = await custPage2Res.json();
        assert.strictEqual(custPage2.data.length, 3);
        assert.strictEqual(custPage2.pagination.page, 2);
        assert.strictEqual(custPage2.pagination.limit, 3);
        assert(custPage2.pagination.total >= 7);
        assert(custPage2.pagination.totalPages >= 3);
        check('T1: Backward-compatible server-side pagination works with headers & envelope mode');

        // T2: Document Share Link -> Public View -> Customer Online Quotation Approval -> Revoke
        const qtRes = await fetch(`${BASE}/api/documents`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({
                doc_type: 'QUOTATION',
                status: 'WAITING_APPROVAL',
                customer_name: 'บจก. ลูกค้าออนไลน์',
                issue_date: '2026-12-14',
                subtotal: 15000,
                vat_type: 'exclude',
                vat_amount: 1050,
                grand_total: 16050,
                items: [{ item_name: 'กระเช้าพรีเมียม 15 ชุด', quantity: 15, unit_price: 1000 }]
            })
        });
        assert.strictEqual(qtRes.status, 201);
        const qt = await qtRes.json();

        // Create share link (authenticated)
        const shareRes = await fetch(`${BASE}/api/documents/${qt.id}/share`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ expires_days: 14 })
        });
        assert.strictEqual(shareRes.status, 201);
        const shareData = await shareRes.json();
        assert(shareData.token && shareData.share_url.includes('/documents/shared.html?token='));

        // Public customer views document WITHOUT login
        const pubView = await fetch(`${BASE}/api/public/documents/${encodeURIComponent(shareData.token)}`);
        assert.strictEqual(pubView.status, 200);
        const pubJson = await pubView.json();
        assert.strictEqual(pubJson.document.customer_name, 'บจก. ลูกค้าออนไลน์');
        assert.strictEqual(pubJson.share.can_approve, true);
        assert.strictEqual(pubJson.share.view_count, 1);

        // Public customer approves quotation online
        const approveRes = await fetch(`${BASE}/api/public/documents/${encodeURIComponent(shareData.token)}/approve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ approver_name: 'คุณวิภา ผู้จัดการจัดซื้อ', note: 'อนุมัติสั่งผลิตได้เลย' })
        });
        assert.strictEqual(approveRes.status, 200);
        const approveJson = await approveRes.json();
        assert.strictEqual(approveJson.status, 'APPROVED');

        // Confirm document status updated in internal API
        const qtAfter = await (await fetch(`${BASE}/api/documents/${qt.id}`, { headers: headers() })).json();
        assert.strictEqual(qtAfter.status, 'APPROVED');

        // Revoke share link -> public access returns 410 Gone
        await fetch(`${BASE}/api/documents/${qt.id}/shares/${shareData.id}`, {
            method: 'DELETE',
            headers: headers()
        });
        const revokedView = await fetch(`${BASE}/api/public/documents/${encodeURIComponent(shareData.token)}`);
        assert.strictEqual(revokedView.status, 410, 'Revoked share link must return 410 Gone');

        // Send document via Email endpoint (dev simulated delivery)
        const sendDocRes = await fetch(`${BASE}/api/documents/${qt.id}/send`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ email: 'buyer@customer.co.th', message: 'ส่งใบเสนอราคาครับ' })
        });
        assert.strictEqual(sendDocRes.status, 200);
        const sendDocJson = await sendDocRes.json();
        assert(sendDocJson.share_url && sendDocJson.deliveries.email);
        check('T2: Public document share, customer online approval, link revocation & send endpoint verified');

        // T3: Email Queue + Processing + PDPA Unsubscribe Enforcement
        const qAddRes = await fetch(`${BASE}/api/email/queue`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({
                campaign_name: 'NewYear2027',
                subject: 'แคตตาล็อกกระเช้าปีใหม่',
                htmlBody: '<p>สวัสดีครับ</p>',
                items: [
                    { to: 'alice@example.com', company: 'Alice Co' },
                    { to: 'bob@example.com', company: 'Bob Co' }
                ]
            })
        });
        assert.strictEqual(qAddRes.status, 201);
        const qAdd = await qAddRes.json();
        assert.strictEqual(qAdd.queued, 2);

        const procRes = await fetch(`${BASE}/api/email/queue/process`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ limit: 10 })
        });
        assert.strictEqual(procRes.status, 200);
        const procJson = await procRes.json();
        assert.strictEqual(procJson.sent, 2);

        // Generate valid PDPA unsubscribe token and trigger public GET /api/public/unsubscribe
        process.env.JWT_SECRET = TEST_JWT_SECRET;
        const { generateUnsubscribeToken } = require('../server/services/email-queue.service');
        const unsubToken = generateUnsubscribeToken('bob@example.com');
        const badUnsub = await fetch(`${BASE}/api/public/unsubscribe?email=bob@example.com&token=invalid`);
        assert.strictEqual(badUnsub.status, 400);

        const okUnsub = await fetch(`${BASE}/api/public/unsubscribe?email=bob@example.com&token=${unsubToken}`);
        assert.strictEqual(okUnsub.status, 200);

        // Enqueuing bob@example.com again MUST mark SKIPPED_UNSUBSCRIBED & send-single MUST block (400)
        const qBobRes = await fetch(`${BASE}/api/email/queue`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ to: 'bob@example.com', subject: 'Test', htmlBody: '<p>Hi</p>' })
        });
        const qBob = await qBobRes.json();
        assert.strictEqual(qBob.skipped_unsubscribed, 1);

        const singleBob = await fetch(`${BASE}/api/email/send-single`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ to: 'bob@example.com', subject: 'Test', htmlBody: '<p>Hi</p>' })
        });
        assert.strictEqual(singleBob.status, 400, 'Unsubscribed recipient must be blocked from campaign email');
        check('T3: Persistent email queue processes batch and enforces HMAC-verified PDPA unsubscribe');

        // T4: Ops Health Diagnostics & Watchdog Check
        const healthAuth = await (await fetch(`${BASE}/api/health`, { headers: headers() })).json();
        assert.strictEqual(healthAuth.status, 'HEALTHY');
        assert(typeof healthAuth.database.latencyMs === 'number');
        assert(healthAuth.memoryMb && healthAuth.memoryMb.rss > 0);
        assert(healthAuth.operations && healthAuth.operations.emailQueue);

        const wdRes = await fetch(`${BASE}/api/reports/ops-watchdog/run`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ notify: false })
        });
        assert.strictEqual(wdRes.status, 200);
        const wd = await wdRes.json();
        assert(Array.isArray(wd.alerts) && wd.health);
        check('T4: Detailed ops health diagnostics (DB latency, memory, queue) & watchdog endpoint verified');

        // T5: Self-Service Change Password rotates token_version & revokes old JWT
        const oldToken = token;
        const chgRes = await fetch(`${BASE}/api/auth/change-password`, {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ currentPassword: TEST_ADMIN_PASS, newPassword: 'BrandNewPass@2027!' })
        });
        assert.strictEqual(chgRes.status, 200);
        const chgJson = await chgRes.json();
        assert(chgJson.token && chgJson.token !== oldToken);

        const oldMe = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${oldToken}` } });
        assert.strictEqual(oldMe.status, 401, 'Old JWT must be revoked after change-password');
        const newMe = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${chgJson.token}` } });
        assert.strictEqual(newMe.status, 200, 'New JWT from change-password must work immediately');
        check('T5: Self-service change-password revokes old JWT and issues fresh working token');

        console.log(`\nALL ${passed.length} PHASE 4 SCALE & OPS CHECKS PASSED!`);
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
