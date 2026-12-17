/**
 * FlowAccount Advance - Backend REST API Server (Node.js & Express)
 * Main Server Entry Point (Production Security Hardened)
 */

require('./config/env');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Fail-fast on missing JWT_SECRET in production
const { getJwtSecret } = require('./utils/jwt');
if (IS_PRODUCTION) {
    getJwtSecret();
}

const express = require('express');
const cors = require('cors');
const path = require('path');
const { initDatabase } = require('./database');
const { publicRegistry } = require('./document-types');
const {
    requireAuth,
    requireRole,
    optionalAuth,
    requireAuthOrIntegrationKey
} = require('./middleware/auth.middleware');
const {
    securityHeaders,
    buildCorsOptions,
    createRateLimiter
} = require('./middleware/security.middleware');

// นำเข้า Routing Modules ทั้งหมด
const companyRoutes = require('./routes/company.routes');
const customerRoutes = require('./routes/customers.routes');
const vendorRoutes = require('./routes/vendors.routes');
const productRoutes = require('./routes/products.routes');
const documentRoutes = require('./routes/documents.routes');
const expenseRoutes = require('./routes/expenses.routes');
const paymentVoucherRoutes = require('./routes/payment-vouchers.routes');
const withholdingTaxRoutes = require('./routes/withholding-taxes.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/users.routes');
const inventoryRoutes = require('./routes/inventory.routes');
const giftSetRoutes = require('./routes/gift-sets.routes');
const emailRoutes = require('./routes/email.routes');
const uploadRoutes = require('./routes/upload.routes');
const bankingRoutes = require('./routes/banking.routes');
const channelOrdersRoutes = require('./routes/channel-orders.routes');
const shopeeRoutes = require('./routes/shopee.routes');
const lineRoutes = require('./routes/line.routes');
const chatRoutes = require('./routes/chat.routes');
const reportsRoutes = require('./routes/reports.routes');
const importRoutes = require('./routes/import.routes');
const payrollRoutes = require('./routes/payrolls.routes');
const publicDocumentsRoutes = require('./routes/public-documents.routes');
const { processEmailQueueBatch } = require('./services/email-queue.service');
const { getDetailedHealth, runWatchdogCheck } = require('./services/ops-watchdog.service');
const {
    checkStorageHealth,
    getStorageObject,
    isAllowedBucket,
    isPublicBucket,
    sanitizeObjectKey
} = require('./services/storage.service');
const { releaseExpiredReservations } = require('./services/omnichannel-stock.service');
const { scheduleStockBroadcast } = require('./services/stock-broadcaster.service');

const app = express();
const PORT = process.env.PORT || 3000;

// Security & Reverse Proxy configuration (จำเป็นมากเมื่อรันหลัง Caddy/Nginx HTTPS)
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(securityHeaders);
app.use(cors(buildCorsOptions()));

// เก็บ rawBody สำหรับตรวจสอบ Webhook HMAC Signature ของ Shopee, LINE และ Meta
app.use(express.json({
    limit: '25mb',
    verify: (req, _res, buf) => {
        req.rawBody = buf ? buf.toString('utf8') : '';
    }
}));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

// Rate Limiter ทั่วไปสำหรับ API (ยกเว้น Webhooks ภายนอก)
const generalApiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: Number(process.env.API_RATE_LIMIT_PER_MIN) || 300,
    message: 'ส่งคำขอไปยัง API ถี่เกินกำหนด กรุณารอสักครู่',
    skip: (req) => (
        req.path === '/health' ||
        req.path.endsWith('/webhook')
    )
});
app.use('/api', generalApiLimiter);

// Serve frontend static files from public directory
// บล็อกไม่ให้เข้าถึงโฟลเดอร์ fallback uploads ตรงๆ โดยไม่ผ่าน /api/storage (ซึ่งตรวจสิทธิ์ Private Bucket)
app.use('/assets/uploads', (_req, res) => {
    res.status(403).json({ error: 'Direct access to uploads is forbidden. Use /api/storage instead.' });
});
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/dashboard/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/inventory/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/documents/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/email/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/banking/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/orders/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/channels/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
app.use('/reports/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));

// ==========================================================================
// Health Check Endpoint (ซ่อนรายละเอียดภายในหากไม่ได้เข้าสู่ระบบ)
// ==========================================================================
app.get('/api/health', optionalAuth, async (req, res) => {
    try {
        const db = require('./config/db');
        const healthSql = db.isPostgres()
            ? 'SELECT NOW() as now, current_database() as db'
            : "SELECT datetime('now') as now, 'sqlite' as db";
        const dbCheck = await db.getAsync(healthSql);

        if (!req.user) {
            return res.json({
                status: dbCheck ? 'HEALTHY' : 'DEGRADED',
                timestamp: new Date().toISOString()
            });
        }

        const detailed = await getDetailedHealth();
        res.json(detailed);
    } catch (err) {
        res.status(503).json({ status: 'UNHEALTHY', error: IS_PRODUCTION ? 'Service unavailable' : err.message });
    }
});

// ==========================================================================
// API Routes Registration (บังคับ Auth + Role-Based Access Control ทุกเส้นทาง)
// ==========================================================================
// Public / Self-protected Auth & Integration Routes
app.use('/api/public', publicDocumentsRoutes);   // Token-authenticated doc viewer/approval & PDPA unsubscribe
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);               // ADMIN only (enforced inside route)
app.use('/api/company', companyRoutes);          // GET=Auth, PUT/POST=ADMIN (enforced inside route)
app.use('/api/channel-orders', channelOrdersRoutes); // /public/*=API Key, internal=Auth
app.use('/api/shopee', shopeeRoutes);            // /webhook=HMAC fail-closed, internal=ADMIN/ACCOUNTANT
app.use('/api/line', lineRoutes);                // /webhook=HMAC fail-closed, internal=ADMIN/ACCOUNTANT
app.use('/api/chat', chatRoutes);                // /meta/webhook=HMAC fail-closed, internal=Auth

// Financial & Accounting Routes (ADMIN + ACCOUNTANT เท่านั้น)
app.use('/api/banking', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), bankingRoutes);
app.use('/api/expenses', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), expenseRoutes);
app.use('/api/payment-vouchers', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), paymentVoucherRoutes);
app.use('/api/withholding-taxes', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), withholdingTaxRoutes);
app.use('/api/reports', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), reportsRoutes);
app.use('/api/import', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), importRoutes);
app.use('/api/payrolls', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), payrollRoutes);

// Operational Routes (ADMIN + ACCOUNTANT + SALES)
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/customers', requireAuth, customerRoutes);
app.use('/api/vendors', requireAuth, vendorRoutes);
app.use('/api/products', requireAuth, productRoutes);
app.use('/api/documents', requireAuth, documentRoutes);
app.get('/api/document-types', requireAuth, (_req, res) => res.json(publicRegistry()));
app.use('/api/inventory', requireAuth, inventoryRoutes);
app.use('/api/gift-sets', requireAuth, giftSetRoutes);
app.use('/api/email', requireAuth, emailRoutes);
app.use('/api/upload', requireAuth, uploadRoutes);

// ==========================================================================
// Hardened Storage Proxy Route (/api/storage/:bucket/:key...)
// - ตรวจสอบ Bucket Allowlist และป้องกัน Path Traversal
// - Private Buckets (giftory-documents, giftory-slips) บังคับ Auth หรือ Integration API Key
// - ตั้ง Header ป้องกัน Stored XSS (nosniff + sandbox CSP)
// ==========================================================================
async function handleStorageProxy(req, res) {
    try {
        const cleanPath = req.path.replace(/^\/+/, '');
        const parts = cleanPath.split('/');
        let bucket = '';
        let key = '';
        try {
            bucket = decodeURIComponent(parts[0] || '').trim();
            key = parts.slice(1).map(p => decodeURIComponent(p)).join('/');
        } catch (_) {
            return res.status(400).json({ error: 'Invalid URL encoding in storage path' });
        }

        if (!bucket || !key) {
            return res.status(400).json({ error: 'Bucket and key are required' });
        }
        if (!isAllowedBucket(bucket)) {
            return res.status(403).json({ error: 'Access to requested storage bucket is forbidden' });
        }
        const safeKey = sanitizeObjectKey(key);
        if (!safeKey) {
            return res.status(400).json({ error: 'Invalid storage object key' });
        }

        const serveObject = async () => {
            const obj = await getStorageObject({ bucket, key: safeKey });
            const contentType = obj.contentType || 'application/octet-stream';
            res.setHeader('Content-Type', contentType);
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
            if (obj.contentLength) {
                res.setHeader('Content-Length', String(obj.contentLength));
            }
            if (isPublicBucket(bucket)) {
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else {
                res.setHeader('Cache-Control', 'private, no-store, max-age=0');
            }

            if (obj.stream && typeof obj.stream.pipe === 'function') {
                obj.stream.on('error', () => {
                    if (!res.headersSent) res.status(404).end();
                });
                obj.stream.pipe(res);
            } else if (obj.stream && typeof obj.stream.transformToByteArray === 'function') {
                const bytes = await obj.stream.transformToByteArray();
                res.send(Buffer.from(bytes));
            } else {
                res.status(404).json({ error: 'Object stream unavailable' });
            }
        };

        if (isPublicBucket(bucket)) {
            return await serveObject();
        }

        // Private Bucket: ต้องผ่าน requireAuthOrIntegrationKey
        return requireAuthOrIntegrationKey(req, res, () => {
            serveObject().catch((err) => {
                if (!res.headersSent) {
                    const status = err.statusCode || 404;
                    res.status(status).json({ error: 'File not found' });
                }
            });
        });
    } catch (err) {
        const status = err.statusCode || 404;
        res.status(status).json({ error: status === 400 ? err.message : 'File not found' });
    }
}
app.use('/api/storage', handleStorageProxy);

// Auto-redirect incorrect nested paths
app.use('/dashboard/inventory', (req, res) => {
    res.redirect(`/inventory${req.url}`);
});
app.use('/dashboard/banking', (req, res) => {
    res.redirect(`/banking${req.url}`);
});

// 404 handler for API endpoints
app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

// Global Error Handler (รวมถึง CORS error)
app.use((err, _req, res, next) => {
    if (!err) return next();
    const status = err.statusCode || 500;
    if (status >= 500) {
        console.error('[Server Error]', err.message);
    }
    if (res.headersSent) return;
    res.status(status).json({
        error: status === 500 && IS_PRODUCTION ? 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' : (err.message || 'Server error')
    });
});

// Fallback route (Express 5 compatible)
app.use((_req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

let httpServer = null;

function gracefulShutdown(signal, exitCode = 0) {
    console.error(`[SERVER] Shutting down due to ${signal}...`);
    if (httpServer) {
        httpServer.close(() => process.exit(exitCode));
        const forceTimer = setTimeout(() => process.exit(exitCode), 5000);
        if (typeof forceTimer.unref === 'function') forceTimer.unref();
    } else {
        process.exit(exitCode);
    }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM', 0));
process.on('SIGINT', () => gracefulShutdown('SIGINT', 0));

process.on('uncaughtException', (err) => {
    console.error('[FATAL] Uncaught Exception:', err?.stack || err);
    if (IS_PRODUCTION) {
        gracefulShutdown('uncaughtException', 1);
    }
});

process.on('unhandledRejection', (reason) => {
    console.error('[ERROR] Unhandled Promise Rejection:', reason?.stack || reason);
});

// เริ่มต้นฐานข้อมูลและเปิดเซิร์ฟเวอร์
initDatabase().then(() => {
    // ปล่อยสต็อกที่หมดเวลาจองอัตโนมัติทุก 2 นาที และกระจายอัปเดตไปยังช่องทางภายนอก
    const reservationSweepTimer = setInterval(async () => {
        try {
            const swept = await releaseExpiredReservations();
            if (swept && swept.expiredCount > 0 && Array.isArray(swept.affectedSkus) && swept.affectedSkus.length > 0) {
                scheduleStockBroadcast(swept.affectedSkus, 'reservation_expired');
            }
        } catch (err) {
            console.warn('[ReservationSweep] Warning:', err.message);
        }
    }, 2 * 60 * 1000);
    if (typeof reservationSweepTimer.unref === 'function') {
        reservationSweepTimer.unref();
    }

    // ประมวลผลคิวส่งอีเมลพร้อมระบบ Retry อัตโนมัติทุก 30 วินาที
    const emailQueueTimer = setInterval(async () => {
        try {
            await processEmailQueueBatch(10);
        } catch (err) {
            console.warn('[EmailQueueWorker] Warning:', err.message);
        }
    }, 30 * 1000);
    if (typeof emailQueueTimer.unref === 'function') {
        emailQueueTimer.unref();
    }

    // Ops Watchdog ตรวจสอบ Token / Low Stock / Overdue AR ทุก 60 นาที (ส่ง LINE เมื่อตั้ง ENABLE_OPS_ALERTS=true)
    const watchdogTimer = setInterval(async () => {
        try {
            await runWatchdogCheck({ notify: true });
        } catch (err) {
            console.warn('[OpsWatchdog] Warning:', err.message);
        }
    }, 60 * 60 * 1000);
    if (typeof watchdogTimer.unref === 'function') {
        watchdogTimer.unref();
    }

    httpServer = app.listen(PORT, () => {
        const db = require('./config/db');
        console.log(`=======================================================`);
        console.log(`Giftory Platform Server running on http://localhost:${PORT}`);
        console.log(`Mode:     ${IS_PRODUCTION ? 'PRODUCTION (Hardened)' : 'DEVELOPMENT'}`);
        console.log(`Database: ${db.isPostgres() ? 'PostgreSQL 16' : 'SQLite 3 (Dev Fallback)'}`);
        console.log(`Storage:  MinIO S3 (Public: products | Private: documents, slips)`);
        console.log(`API URL:  http://localhost:${PORT}/api`);
        console.log(`Health:   http://localhost:${PORT}/api/health`);
        console.log(`=======================================================`);
    });
}).catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
});
