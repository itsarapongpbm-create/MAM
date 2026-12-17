/**
 * Security Hardening Middlewares (Zero External Dependencies)
 * - Security Headers (เทียบเท่า Helmet)
 * - Strict CORS Origin Allowlist
 * - In-Memory Rate Limiter (กัน Brute-force Login / Spam Email / Abuse)
 */

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/**
 * ตั้งค่า Security Headers พื้นฐานทุก HTTP Response
 */
function securityHeaders(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (req.secure || forwardedProto === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
}

/**
 * สร้าง CORS options delegate แบบจำกัดโดเมนที่อนุญาต (Origin Allowlist + Same-Origin)
 */
function buildCorsOptions() {
    const envOrigins = String(process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map(o => o.trim().replace(/\/+$/, ''))
        .filter(Boolean);

    const publicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    if (publicUrl && !envOrigins.includes(publicUrl)) {
        envOrigins.push(publicUrl);
    }

    const webDomain = String(process.env.WEB_DOMAIN || '').trim();
    if (webDomain) {
        const webOrigin = webDomain.startsWith('http') ? webDomain : `https://${webDomain}`;
        if (!envOrigins.includes(webOrigin)) envOrigins.push(webOrigin);
    }

    const apiDomain = String(process.env.API_DOMAIN || '').trim();
    if (apiDomain) {
        const apiOrigin = apiDomain.startsWith('http') ? apiDomain : `https://${apiDomain}`;
        if (!envOrigins.includes(apiOrigin)) envOrigins.push(apiOrigin);
    }

    const allowSet = new Set(envOrigins.map(o => o.toLowerCase()));

    return function corsOptionsDelegate(req, callback) {
        const origin = String(req.headers.origin || '').trim();
        const baseOpts = {
            credentials: true,
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
            allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Requested-With']
        };

        if (!origin) {
            return callback(null, { ...baseOpts, origin: true });
        }

        const normalized = origin.replace(/\/+$/, '').toLowerCase();

        // 1. อนุญาต Same-Origin เสมอ (เช่น หน้าเว็บ MAM เรียก API บน host เดียวกัน)
        const host = String(req.get('host') || '').trim().toLowerCase();
        try {
            const parsedOrigin = new URL(normalized);
            if (host && parsedOrigin.host.toLowerCase() === host) {
                return callback(null, { ...baseOpts, origin: true });
            }
        } catch (_) {}

        // 2. ตรวจสอบ Allowlist จาก Environment
        if (allowSet.has(normalized)) {
            return callback(null, { ...baseOpts, origin: true });
        }

        // 3. โหมดพัฒนา อนุญาต localhost / LAN IP
        if (!IS_PRODUCTION) {
            if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/i.test(normalized)) {
                return callback(null, { ...baseOpts, origin: true });
            }
        }

        const err = new Error(`Origin ${origin} is not allowed by CORS policy`);
        err.statusCode = 403;
        return callback(err, { ...baseOpts, origin: false });
    };
}

/**
 * สร้าง Rate Limiter แบบ Fixed Window (In-Memory พร้อมล้าง Bucket หมดอายุอัตโนมัติ)
 */
function createRateLimiter({
    windowMs = 15 * 60 * 1000,
    max = 100,
    message = 'ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
    keyGenerator = null,
    skip = null
} = {}) {
    const store = new Map();

    const cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [k, entry] of store.entries()) {
            if (entry.resetAt <= now) {
                store.delete(k);
            }
        }
    }, Math.min(windowMs, 5 * 60 * 1000));

    if (typeof cleanupTimer.unref === 'function') {
        cleanupTimer.unref();
    }

    return function rateLimiter(req, res, next) {
        if (typeof skip === 'function' && skip(req)) {
            return next();
        }

        const now = Date.now();
        const ip = req.ip || req.socket?.remoteAddress || 'unknown';
        const key = typeof keyGenerator === 'function' ? keyGenerator(req, ip) : ip;

        let entry = store.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            store.set(key, entry);
        }

        entry.count += 1;

        const remaining = Math.max(0, max - entry.count);
        const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(remaining));
        res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

        if (entry.count > max) {
            res.setHeader('Retry-After', String(retryAfterSec));
            return res.status(429).json({
                error: message,
                retryAfterSeconds: retryAfterSec
            });
        }

        return next();
    };
}

module.exports = {
    securityHeaders,
    buildCorsOptions,
    createRateLimiter
};
