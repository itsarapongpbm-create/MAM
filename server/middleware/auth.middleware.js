/**
 * Authentication & Role-Based Access Control (RBAC) Middleware
 * ตรวจสอบตัวตนจาก JWT (Authorization: Bearer หรือ HttpOnly Cookie: mam_token)
 * พร้อมตรวจสอบสถานะบัญชีและ token_version กับฐานข้อมูลจริงทุกคำขอ
 */

const crypto = require('crypto');
const db = require('../config/db');
const { verifyJwt } = require('../utils/jwt');

const AUTH_COOKIE_NAME = 'mam_token';
const COOKIE_MAX_AGE_SECONDS = Number(process.env.JWT_EXPIRES_IN_SECONDS) || 12 * 60 * 60;

function parseCookies(cookieHeader = '') {
    const cookies = {};
    if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;

    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
        const idx = pair.indexOf('=');
        if (idx === -1) continue;
        const key = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        if (key) {
            try {
                cookies[key] = decodeURIComponent(val);
            } catch (_) {
                cookies[key] = val;
            }
        }
    }
    return cookies;
}

function extractToken(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.toLowerCase().startsWith('bearer ')) {
        const bearerToken = authHeader.slice(7).trim();
        if (bearerToken) {
            return { token: bearerToken, source: 'header' };
        }
    }

    const cookies = parseCookies(req.headers.cookie);
    if (cookies[AUTH_COOKIE_NAME]) {
        return { token: cookies[AUTH_COOKIE_NAME], source: 'cookie' };
    }

    return { token: null, source: null };
}

function isHttpsRequest(req) {
    if (req.secure) return true;
    const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return forwarded === 'https';
}

function setAuthCookie(res, req, token) {
    const isSecure = process.env.COOKIE_SECURE === 'true' || isHttpsRequest(req);
    const parts = [
        `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${COOKIE_MAX_AGE_SECONDS}`
    ];
    if (isSecure) {
        parts.push('Secure');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res, req) {
    const isSecure = process.env.COOKIE_SECURE === 'true' || isHttpsRequest(req);
    const parts = [
        `${AUTH_COOKIE_NAME}=`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        'Max-Age=0',
        'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
    ];
    if (isSecure) {
        parts.push('Secure');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * ตรวจสอบ Integration API Key (สำหรับระบบเชื่อมต่อภายในเช่น giftoryth-web)
 */
function hasValidIntegrationKey(req) {
    const expectedKey = String(process.env.MAM_INTEGRATION_API_KEY || '').trim();
    if (!expectedKey) return false;

    const headerKey = String(req.headers['x-api-key'] || '').trim();
    if (!headerKey) return false;

    const a = Buffer.from(expectedKey, 'utf8');
    const b = Buffer.from(headerKey, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * ป้องกัน CSRF สำหรับคำขอเปลี่ยนสถานะที่ใช้ Cookie อย่างเดียว (ตรวจสอบ Origin / Referer)
 */
function passesCookieCsrfCheck(req) {
    const method = String(req.method || 'GET').toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;

    const origin = String(req.headers.origin || '').trim();
    const referer = String(req.headers.referer || '').trim();
    const host = String(req.get('host') || '').trim().toLowerCase();

    if (!origin && !referer) {
        // ยอมรับเฉพาะคำขอ same-origin ที่ส่งจาก fetch ปกติหรือไม่มี origin header (เช่น curl/same-site)
        // แต่ถ้ามี Sec-Fetch-Site ต้องเป็น same-origin หรือ same-site
        const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
        if (secFetchSite && !['same-origin', 'same-site', 'none'].includes(secFetchSite)) {
            return false;
        }
        return true;
    }

    const candidateUrl = origin || referer;
    try {
        const parsed = new URL(candidateUrl);
        if (parsed.host.toLowerCase() === host) return true;

        const allowedList = String(process.env.ALLOWED_ORIGINS || '')
            .split(',')
            .map(s => s.trim().toLowerCase())
            .filter(Boolean);
        if (allowedList.includes(parsed.origin.toLowerCase())) return true;
    } catch (_) {
        return false;
    }

    return false;
}

/**
 * โหลดข้อมูลผู้ใช้จาก token และตรวจสอบกับ DB
 */
async function resolveAuthenticatedUser(req) {
    const { token, source } = extractToken(req);
    if (!token) return { user: null, source: null, reason: 'missing_token' };

    const payload = verifyJwt(token);
    if (!payload || !payload.sub) {
        return { user: null, source, reason: 'invalid_or_expired_token' };
    }

    if (source === 'cookie' && !passesCookieCsrfCheck(req)) {
        return { user: null, source, reason: 'csrf_origin_mismatch' };
    }

    const userRow = await db.getAsync(`
        SELECT id, username, email, name, role, phone, avatar, avatar_url, status,
               COALESCE(token_version, 0) as token_version
        FROM users
        WHERE id = ?
    `, [payload.sub]);

    if (!userRow) {
        return { user: null, source, reason: 'user_not_found' };
    }
    if (String(userRow.status || '').toUpperCase() !== 'ACTIVE') {
        return { user: null, source, reason: 'user_inactive' };
    }

    const dbTokenVersion = Number(userRow.token_version) || 0;
    const jwtTokenVersion = Number(payload.tv) || 0;
    if (jwtTokenVersion !== dbTokenVersion) {
        return { user: null, source, reason: 'token_revoked' };
    }

    const prefix = userRow.email && userRow.email.includes('@') ? userRow.email.split('@')[0] : (userRow.username || 'user');
    return {
        source,
        reason: null,
        user: {
            id: userRow.id,
            username: userRow.username || prefix,
            email: userRow.email,
            name: userRow.name,
            role: String(userRow.role || 'SALES').toUpperCase(),
            avatar: userRow.avatar || userRow.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(userRow.name || 'User')}&background=7D0A0A&color=fff&size=128`,
            phone: userRow.phone || '',
            status: userRow.status
        }
    };
}

/**
 * Middleware: บังคับต้องเข้าสู่ระบบก่อนใช้งาน API
 */
async function requireAuth(req, res, next) {
    try {
        const result = await resolveAuthenticatedUser(req);
        if (!result.user) {
            if (result.reason === 'csrf_origin_mismatch') {
                return res.status(403).json({ error: 'ไม่อนุญาตคำขอข้ามโดเมน (CSRF Origin Mismatch)', code: 'CSRF_BLOCKED' });
            }
            return res.status(401).json({
                error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ (Unauthorized)',
                code: 'UNAUTHORIZED'
            });
        }
        req.user = result.user;
        req.authSource = result.source;
        return next();
    } catch (err) {
        console.error('[AuthMiddleware] Error:', err.message);
        return res.status(500).json({ error: 'ไม่สามารถตรวจสอบสิทธิ์ผู้ใช้งานได้' });
    }
}

/**
 * Middleware: ตรวจสอบบทบาท (Role-Based Access Control)
 * ใช้คู่กับ requireAuth หรือเรียกเดี่ยวก็ได้ (จะตรวจสอบ auth ให้อัตโนมัติหากยังไม่ได้ตรวจ)
 */
function requireRole(...allowedRoles) {
    const normalized = allowedRoles.flat().map(r => String(r).toUpperCase());
    return async (req, res, next) => {
        if (!req.user) {
            return requireAuth(req, res, () => {
                if (!normalized.includes(req.user.role)) {
                    return res.status(403).json({
                        error: `ไม่มีสิทธิ์เข้าถึงส่วนนี้ (ต้องการสิทธิ์: ${normalized.join(', ')})`,
                        code: 'FORBIDDEN'
                    });
                }
                return next();
            });
        }

        if (!normalized.includes(req.user.role)) {
            return res.status(403).json({
                error: `ไม่มีสิทธิ์เข้าถึงส่วนนี้ (ต้องการสิทธิ์: ${normalized.join(', ')})`,
                code: 'FORBIDDEN'
            });
        }
        return next();
    };
}

/**
 * Middleware: แนบ req.user หากมี token ที่ถูกต้อง (ไม่บังคับ)
 */
async function optionalAuth(req, _res, next) {
    try {
        const result = await resolveAuthenticatedUser(req);
        if (result.user) {
            req.user = result.user;
            req.authSource = result.source;
        }
    } catch (_) {}
    return next();
}

/**
 * Middleware: ยอมรับได้ทั้ง User JWT หรือ Integration API Key (เช่นสำหรับ /api/storage private buckets)
 */
async function requireAuthOrIntegrationKey(req, res, next) {
    if (hasValidIntegrationKey(req)) {
        req.integrationAuthorized = true;
        return next();
    }
    return requireAuth(req, res, next);
}

module.exports = {
    AUTH_COOKIE_NAME,
    parseCookies,
    extractToken,
    setAuthCookie,
    clearAuthCookie,
    hasValidIntegrationKey,
    requireAuth,
    requireRole,
    optionalAuth,
    requireAuthOrIntegrationKey
};
