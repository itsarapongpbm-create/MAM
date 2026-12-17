/**
 * Lightweight Standards-Compliant HS256 JWT Utility (Zero External Dependencies)
 * ใช้ Node.js crypto (HMAC-SHA256 + timingSafeEqual) สำหรับออกและตรวจสอบ Access Token
 */

const crypto = require('crypto');
require('../config/env');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// สร้าง fallback secret ชั่วคราวสำหรับโหมดพัฒนาเท่านั้น (ถ้าไม่ได้ตั้ง JWT_SECRET ใน .env)
let ephemeralDevSecret = null;

function getJwtSecret() {
    const configured = String(
        process.env.JWT_SECRET ||
        process.env.MAM_JWT_SECRET ||
        process.env.SESSION_SECRET ||
        ''
    ).trim();

    if (configured.length >= 16) {
        return configured;
    }

    if (IS_PRODUCTION) {
        throw new Error('CRITICAL SECURITY CONFIG: JWT_SECRET must be set (>= 16 characters) in production environment.');
    }

    if (!ephemeralDevSecret) {
        // ใช้ค่าคงที่ต่อเครื่องใน dev จาก .env หรือสุ่มต่อโปรเซส พร้อมแจ้งเตือนชัดเจน
        const fallbackSeed = process.env.MAM_INTEGRATION_API_KEY || crypto.randomBytes(32).toString('hex');
        ephemeralDevSecret = crypto.createHash('sha256').update(`mam-dev-jwt:${fallbackSeed}`).digest('hex');
        console.warn('[SECURITY WARNING] JWT_SECRET is not set in .env — using development fallback secret. Set a strong JWT_SECRET (>= 32 chars) before deploying to production.');
    }

    return ephemeralDevSecret;
}

function base64UrlEncode(input) {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
    const normalized = String(str).replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    return Buffer.from(normalized + '='.repeat(padLength), 'base64').toString('utf8');
}

/**
 * สร้าง HS256 JWT Token
 * @param {object} payload - ข้อมูลผู้ใช้ (sub, role, tv ฯลฯ)
 * @param {object} options - { expiresInSeconds } (ค่าเริ่มต้น 12 ชั่วโมง)
 */
function signJwt(payload = {}, options = {}) {
    const secret = getJwtSecret();
    const nowSec = Math.floor(Date.now() / 1000);
    const defaultTtl = Number(process.env.JWT_EXPIRES_IN_SECONDS) || 12 * 60 * 60;
    const ttl = Number(options.expiresInSeconds) > 0 ? Number(options.expiresInSeconds) : defaultTtl;

    const header = { alg: 'HS256', typ: 'JWT' };
    const body = {
        ...payload,
        iat: nowSec,
        exp: nowSec + ttl
    };

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedBody = base64UrlEncode(JSON.stringify(body));
    const signingInput = `${encodedHeader}.${encodedBody}`;

    const sig = crypto
        .createHmac('sha256', secret)
        .update(signingInput)
        .digest();
    const encodedSig = base64UrlEncode(sig);

    return `${signingInput}.${encodedSig}`;
}

/**
 * ตรวจสอบความถูกต้องและวันหมดอายุของ HS256 JWT Token
 * @returns {object|null} decoded payload หรือ null หากไม่ถูกต้อง/หมดอายุ
 */
function verifyJwt(token) {
    if (!token || typeof token !== 'string') return null;

    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedBody, encodedSig] = parts;
    if (!encodedHeader || !encodedBody || !encodedSig) return null;

    try {
        const header = JSON.parse(base64UrlDecode(encodedHeader));
        if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') {
            return null;
        }

        const secret = getJwtSecret();
        const signingInput = `${encodedHeader}.${encodedBody}`;
        const expectedSig = base64UrlEncode(
            crypto.createHmac('sha256', secret).update(signingInput).digest()
        );

        const a = Buffer.from(expectedSig, 'utf8');
        const b = Buffer.from(encodedSig, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return null;
        }

        const payload = JSON.parse(base64UrlDecode(encodedBody));
        const nowSec = Math.floor(Date.now() / 1000);
        if (!payload || typeof payload !== 'object') return null;
        if (typeof payload.exp === 'number' && payload.exp <= nowSec) {
            return null;
        }

        return payload;
    } catch (_) {
        return null;
    }
}

module.exports = {
    getJwtSecret,
    signJwt,
    verifyJwt
};
