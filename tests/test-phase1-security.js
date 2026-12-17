/**
 * Phase 1 Security & Go-Live Hardening End-to-End Verification Suite
 * Run: node tests/test-phase1-security.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 3991;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_DB = path.join(os.tmpdir(), `mam-phase1-test-${Date.now()}.db`);
const TEST_JWT_SECRET = 'phase1-test-jwt-secret-key-at-least-32-chars-long-0123456789';
const TEST_ADMIN_PASS = 'AdminTest@2026!';
const TEST_INT_KEY = 'phase1-test-integration-key-abcdef';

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

function runSubprocessCheck(envOverrides, timeoutMs = 6000) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
            cwd: path.join(__dirname, '..'),
            env: {
                ...process.env,
                PORT: String(PORT + 1),
                ...envOverrides
            },
            stdio: ['ignore', 'pipe', 'pipe']
        });

        let stderr = '';
        let stdout = '';
        child.stdout.on('data', d => { stdout += d.toString(); });
        child.stderr.on('data', d => { stderr += d.toString(); });

        const timer = setTimeout(() => {
            child.kill('SIGTERM');
            resolve({ code: null, timedOut: true, stdout, stderr });
        }, timeoutMs);

        child.on('exit', (code) => {
            clearTimeout(timer);
            resolve({ code, timedOut: false, stdout, stderr });
        });
    });
}

async function main() {
    console.log('=== Phase 1 Security Verification Suite ===');

    // Launch isolated test server (dev mode with SQLite temp DB)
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
            MAM_INTEGRATION_API_KEY: TEST_INT_KEY,
            LOGIN_RATE_LIMIT_MAX: '6',
            SHOPEE_PARTNER_KEY: '',
            LINE_CHANNEL_SECRET: '',
            META_APP_SECRET: '',
            SMTP_USER: '',
            SMTP_PASS: ''
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverErr = '';
    serverProc.stderr.on('data', d => { serverErr += d.toString(); });

    const passed = [];
    const check = (name) => {
        passed.push(name);
        console.log(`  [PASS] ${name}`);
    };

    try {
        await waitForServer(BASE);

        // T1: Security headers & X-Powered-By removed
        const healthAnon = await fetch(`${BASE}/api/health`);
        assert.strictEqual(healthAnon.status, 200);
        assert.strictEqual(healthAnon.headers.get('x-content-type-options'), 'nosniff');
        assert.strictEqual(healthAnon.headers.get('x-frame-options'), 'SAMEORIGIN');
        assert.strictEqual(healthAnon.headers.get('x-powered-by'), null);
        const healthAnonBody = await healthAnon.json();
        assert.strictEqual(healthAnonBody.database, undefined, 'Public /api/health must not leak DB details');
        check('T1: Security headers present, X-Powered-By absent, public /api/health redacted');

        // T2: Unauthenticated requests to protected APIs blocked with 401
        const protectedUrls = [
            '/api/users',
            '/api/banking/accounts',
            '/api/documents',
            '/api/company',
            '/api/customers',
            '/api/expenses',
            '/api/dashboard/metrics',
            '/api/withholding-taxes',
            '/api/shopee/status',
            '/api/line/status',
            '/api/chat/conversations',
            '/api/channel-orders'
        ];
        for (const u of protectedUrls) {
            const r = await fetch(`${BASE}${u}`);
            assert.strictEqual(r.status, 401, `Expected 401 on unauthenticated GET ${u}, got ${r.status}`);
        }
        check('T2: All 12 protected API route groups return 401 when unauthenticated');

        // T3: Old forged token rejected
        const forgedRes = await fetch(`${BASE}/api/users`, {
            headers: { Authorization: 'Bearer flow-token-1-1700000000000' }
        });
        assert.strictEqual(forgedRes.status, 401);
        check('T3: Legacy/forged flow-token rejected with 401');

        // T4: Admin login returns signed HS256 JWT + HttpOnly cookie
        const loginRes = await fetch(`${BASE}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'admin@mamdesign.co.th', password: TEST_ADMIN_PASS })
        });
        assert.strictEqual(loginRes.status, 200, `Admin login failed: ${serverErr}`);
        const setCookie = loginRes.headers.get('set-cookie') || '';
        assert(setCookie.includes('mam_token='), 'Must set mam_token cookie');
        assert(setCookie.includes('HttpOnly'), 'Cookie must be HttpOnly');
        assert(setCookie.includes('SameSite=Lax'), 'Cookie must be SameSite=Lax');
        const loginData = await loginRes.json();
        assert.strictEqual(loginData.token.split('.').length, 3, 'Token must be 3-part JWT');
        const adminToken = loginData.token;
        const adminCookie = setCookie.split(';')[0];

        // Authenticated /api/auth/me works via Cookie AND Bearer
        const meCookie = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: adminCookie } });
        assert.strictEqual(meCookie.status, 200);
        const healthAuth = await fetch(`${BASE}/api/health`, { headers: { Authorization: `Bearer ${adminToken}` } });
        const healthAuthBody = await healthAuth.json();
        assert(healthAuthBody.database && healthAuthBody.database.connected, 'Authenticated /api/health returns DB details');
        check('T4: Admin login issues real HS256 JWT + HttpOnly cookie & /api/auth/me works');

        // T5: Register does NOT leak approval_token
        const regRes = await fetch(`${BASE}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                fullName: 'Attacker User',
                email: 'attacker@example.com',
                role: 'ADMIN',
                password: 'StrongPassword123'
            })
        });
        assert.strictEqual(regRes.status, 201);
        const regData = await regRes.json();
        assert.strictEqual(regData.approval_token, undefined, 'Register must NEVER return approval_token');
        const pendingLogin = await fetch(`${BASE}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'attacker@example.com', password: 'StrongPassword123' })
        });
        assert.strictEqual(pendingLogin.status, 403);
        check('T5: Registration hides approval_token and blocks unapproved login (403)');

        // T6: RBAC enforcement (SALES vs ACCOUNTANT vs ADMIN)
        const createUser = async (name, email, role, password) => {
            const r = await fetch(`${BASE}/api/users`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
                body: JSON.stringify({ name, email, role, password })
            });
            assert.strictEqual(r.status, 201, `Failed to create ${role}: ${await r.clone().text()}`);
            return r.json();
        };
        await createUser('Sales Staff', 'sales@mamdesign.co.th', 'SALES', 'SalesPass@123');
        await createUser('Accountant Staff', 'acc@mamdesign.co.th', 'ACCOUNTANT', 'AccPass@1234');

        const loginAs = async (email, password) => {
            const r = await fetch(`${BASE}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            assert.strictEqual(r.status, 200);
            return (await r.json()).token;
        };
        const salesToken = await loginAs('sales@mamdesign.co.th', 'SalesPass@123');
        const accToken = await loginAs('acc@mamdesign.co.th', 'AccPass@1234');

        // SALES blocked on financial/admin endpoints
        for (const [method, u] of [
            ['GET', '/api/users'],
            ['GET', '/api/banking/accounts'],
            ['GET', '/api/expenses'],
            ['GET', '/api/withholding-taxes'],
            ['GET', '/api/shopee/status'],
            ['PUT', '/api/company']
        ]) {
            const r = await fetch(`${BASE}${u}`, {
                method,
                headers: { Authorization: `Bearer ${salesToken}`, 'Content-Type': 'application/json' },
                body: method === 'PUT' ? JSON.stringify({ name: 'Hacked' }) : undefined
            });
            assert.strictEqual(r.status, 403, `SALES should get 403 on ${method} ${u}, got ${r.status}`);
        }
        // SALES allowed on dashboard, but sensitive financial figures redacted server-side
        const salesDash = await fetch(`${BASE}/api/dashboard/metrics`, {
            headers: { Authorization: `Bearer ${salesToken}` }
        });
        assert.strictEqual(salesDash.status, 200);
        const salesDashJson = await salesDash.json();
        assert.strictEqual(salesDashJson.restricted, true);
        assert.strictEqual(salesDashJson.profit.total, null);
        assert.strictEqual(salesDashJson.expenses.total, null);
        assert.strictEqual(salesDashJson.cashAndBank.totalCash, null);

        // ACCOUNTANT allowed on banking/expenses, blocked on users & company update
        assert.strictEqual((await fetch(`${BASE}/api/banking/accounts`, { headers: { Authorization: `Bearer ${accToken}` } })).status, 200);
        assert.strictEqual((await fetch(`${BASE}/api/users`, { headers: { Authorization: `Bearer ${accToken}` } })).status, 403);
        assert.strictEqual((await fetch(`${BASE}/api/company`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${accToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Hacked' })
        })).status, 403);
        check('T6: Server-side RBAC enforced for ADMIN, ACCOUNTANT, SALES + dashboard redaction');

        // T7: Forgot-password & Reset-password real flow + token_version revocation
        const fpUnknown = await fetch(`${BASE}/api/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'doesnotexist@example.com' })
        });
        assert.strictEqual(fpUnknown.status, 200, 'Forgot-password must not leak whether email exists');

        const fpReal = await fetch(`${BASE}/api/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'sales@mamdesign.co.th' })
        });
        assert.strictEqual(fpReal.status, 200);

        // Extract reset token from dev log file
        const logContent = fs.readFileSync(path.join(__dirname, '..', 'server', 'sent-emails.log'), 'utf8');
        const matches = [...logContent.matchAll(/reset-password\.html\?token=([a-f0-9]+)/g)];
        assert(matches.length > 0, 'Reset token should be logged in dev mode');
        const resetToken = matches[matches.length - 1][1];

        const resetRes = await fetch(`${BASE}/api/auth/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: resetToken, password: 'NewSalesPass@999' })
        });
        assert.strictEqual(resetRes.status, 200);

        // Old salesToken must immediately be revoked (401)
        const revokedCheck = await fetch(`${BASE}/api/auth/me`, {
            headers: { Authorization: `Bearer ${salesToken}` }
        });
        assert.strictEqual(revokedCheck.status, 401, 'Old JWT must be revoked after password reset');

        // Reusing reset token must fail (400)
        const reuseReset = await fetch(`${BASE}/api/auth/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: resetToken, password: 'AnotherPass@999' })
        });
        assert.strictEqual(reuseReset.status, 400);

        // New password works
        const newSalesToken = await loginAs('sales@mamdesign.co.th', 'NewSalesPass@999');
        assert(newSalesToken.length > 20);
        check('T7: Real forgot-password & reset-password flow works and revokes old JWTs');

        // T8: Storage path traversal, private buckets & file upload validation
        const trav1 = await fetch(`${BASE}/api/storage/giftory-products/..%2f..%2f.env`);
        assert([400, 403].includes(trav1.status), `Path traversal must be blocked, got ${trav1.status}`);
        const badBucket = await fetch(`${BASE}/api/storage/not-a-bucket/file.txt`);
        assert.strictEqual(badBucket.status, 403);
        const directUploads = await fetch(`${BASE}/assets/uploads/giftory-slips/test.jpg`);
        assert.strictEqual(directUploads.status, 403);

        // Upload dangerous HTML -> rejected (400)
        const badForm = new FormData();
        badForm.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'xss.html');
        const badUpload = await fetch(`${BASE}/api/upload`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${adminToken}` },
            body: badForm
        });
        assert.strictEqual(badUpload.status, 400, 'HTML upload must be rejected');

        // Upload SVG to inventory base64 endpoint -> rejected (400)
        const svgUpload = await fetch(`${BASE}/api/inventory/upload-image`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', filename: 'x.svg' })
        });
        assert.strictEqual(svgUpload.status, 400, 'SVG base64 upload must be rejected');

        // Upload valid PNG to private bucket (giftory-slips) -> unauth 401, auth 200 with nosniff + CSP
        const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
        const okForm = new FormData();
        okForm.append('bucket', 'giftory-slips');
        okForm.append('prefix', 'test-slips');
        okForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'slip.png');
        const okUpload = await fetch(`${BASE}/api/upload`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${adminToken}` },
            body: okForm
        });
        assert.strictEqual(okUpload.status, 201, `Valid slip upload failed: ${await okUpload.clone().text()}`);
        const slipMeta = await okUpload.json();

        const slipAnon = await fetch(`${BASE}${slipMeta.url}`);
        assert.strictEqual(slipAnon.status, 401, 'Private slip bucket must require auth');

        const slipAuth = await fetch(`${BASE}${slipMeta.url}`, { headers: { Cookie: adminCookie } });
        assert.strictEqual(slipAuth.status, 200, 'Authenticated user can access private slip');
        assert.strictEqual(slipAuth.headers.get('x-content-type-options'), 'nosniff');
        assert((slipAuth.headers.get('content-security-policy') || '').includes('sandbox'));
        assert((slipAuth.headers.get('cache-control') || '').includes('private'));

        const slipApiKey = await fetch(`${BASE}${slipMeta.url}`, { headers: { 'x-api-key': TEST_INT_KEY } });
        assert.strictEqual(slipApiKey.status, 200, 'Integration API key can access private slip');

        // Clean up uploaded test slip
        await fetch(`${BASE}/api/upload`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ bucket: 'giftory-slips', key: slipMeta.key })
        });
        check('T8: Path traversal blocked, HTML/SVG rejected, private buckets enforce auth & sandbox headers');

        // T9: Fail-closed webhooks (Shopee, LINE, Meta)
        for (const wh of ['/api/shopee/webhook', '/api/line/webhook', '/api/chat/meta/webhook']) {
            const r = await fetch(`${BASE}${wh}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ test: true })
            });
            assert.strictEqual(r.status, 503, `Unconfigured webhook ${wh} must fail closed with 503, got ${r.status}`);
        }
        check('T9: Shopee, LINE, and Meta webhooks fail closed (503) when secrets are missing');

        // T10: Rate limiter on /api/auth/login returns 429
        let got429 = false;
        for (let i = 0; i < 8; i++) {
            const r = await fetch(`${BASE}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'admin@mamdesign.co.th', password: 'wrong-password' })
            });
            if (r.status === 429) {
                got429 = true;
                break;
            }
        }
        assert.strictEqual(got429, true, 'Login rate limiter must trigger HTTP 429');
        check('T10: Login rate limiter triggers HTTP 429 on repeated failures');

        // T11: Production fail-fast checks (missing JWT_SECRET & strict Postgres no SQLite fallback)
        const noSecretProd = await runSubprocessCheck({
            NODE_ENV: 'production',
            JWT_SECRET: '',
            MAM_JWT_SECRET: '',
            SESSION_SECRET: '',
            DATABASE_URL: ''
        });
        assert(noSecretProd.code !== 0 && !noSecretProd.timedOut, 'Production without JWT_SECRET must refuse to boot');

        const strictPgProd = await runSubprocessCheck({
            NODE_ENV: 'production',
            JWT_SECRET: TEST_JWT_SECRET,
            DATABASE_URL: 'postgresql://user:pass@127.0.0.1:59999/nonexistent_db',
            ALLOW_SQLITE_FALLBACK: 'false'
        });
        assert(strictPgProd.code !== 0 && !strictPgProd.timedOut, 'Production with unreachable Postgres must NOT fall back to SQLite');
        check('T11: Production refuses boot without JWT_SECRET and disables SQLite auto-fallback');

        console.log(`\nALL ${passed.length} PHASE 1 SECURITY CHECKS PASSED!`);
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
