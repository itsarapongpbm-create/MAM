/**
 * User Authentication Routes (Production Hardened)
 * Endpoint: /api/auth
 * - HS256 Signed JWT + HttpOnly SameSite=Lax Cookie
 * - Real Password Reset Flow (SHA-256 hashed token + 1-hour expiry + token_version revocation)
 * - No approval_token leak on registration
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../config/db');
const {
    dispatchRegistrationEmail,
    dispatchPasswordResetEmail,
    getApproveSuccessHtml
} = require('../services/email.service');
const { hashPassword, verifyPassword, isPasswordHashed } = require('../utils/password');
const { signJwt } = require('../utils/jwt');
const {
    requireAuth,
    optionalAuth,
    setAuthCookie,
    clearAuthCookie
} = require('../middleware/auth.middleware');
const { createRateLimiter } = require('../middleware/security.middleware');

const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.LOGIN_RATE_LIMIT_MAX) || 15,
    message: 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาทีแล้วลองใหม่อีกครั้ง'
});

const registerLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: 'ส่งคำขอลงทะเบียนบ่อยเกินไป กรุณาลองใหม่ภายหลัง'
});

const resetLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'ส่งคำขอรีเซ็ตรหัสผ่านบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่'
});

function sha256Hex(raw) {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function buildPublicUser(user) {
    const prefix = user.email && user.email.includes('@')
        ? user.email.split('@')[0]
        : (user.username || 'user');
    return {
        id: user.id,
        username: user.username || prefix,
        email: user.email,
        name: user.name,
        role: String(user.role || 'SALES').toUpperCase(),
        avatar: user.avatar || user.avatar_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name || 'User')}&background=7D0A0A&color=fff&size=128`,
        phone: user.phone || ''
    };
}

function issueUserToken(user) {
    return signJwt({
        sub: user.id,
        role: String(user.role || 'SALES').toUpperCase(),
        tv: Number(user.token_version) || 0
    });
}

// 1. เข้าสู่ระบบ (รองรับทั้ง Email และ Username + ออก JWT + HttpOnly Cookie)
router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { email, username, password } = req.body || {};
        const loginIdentifier = String(email || username || '').trim();

        if (!loginIdentifier || !password) {
            return res.status(400).json({ error: 'กรุณากรอกอีเมล/ชื่อผู้ใช้ และรหัสผ่าน' });
        }

        const candidates = await db.allAsync(`
            SELECT * FROM users
            WHERE LOWER(email) = LOWER(?)
               OR LOWER(username) = LOWER(?)
        `, [loginIdentifier, loginIdentifier]);

        const user = (candidates || []).find(u => verifyPassword(password, u.password));

        if (!user) {
            return res.status(401).json({ error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' });
        }

        // อัปเกรดรหัสผ่านเป็น Hash อัตโนมัติหากยังเป็น Plaintext
        if (!isPasswordHashed(user.password)) {
            await db.runAsync('UPDATE users SET password = ? WHERE id = ?', [hashPassword(password), user.id]);
        }

        if (user.status === 'PENDING') {
            return res.status(403).json({ error: 'บัญชีของคุณอยู่ระหว่างรอผู้ดูแลระบบอนุมัติสิทธิ์ผ่านอีเมล กรุณารอการยืนยัน' });
        }
        if (user.status === 'REJECTED') {
            return res.status(403).json({ error: 'คำขอเข้าใช้งานของคุณไม่ได้รับการอนุมัติ กรุณาติดต่อผู้ดูแลระบบ' });
        }
        if (user.status !== 'ACTIVE') {
            return res.status(403).json({ error: 'บัญชีผู้ใช้งานนี้ถูกระงับการใช้งาน' });
        }

        await db.runAsync('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?', [user.id]);

        const token = issueUserToken(user);
        setAuthCookie(res, req, token);

        res.json({
            success: true,
            user: buildPublicUser(user),
            token
        });
    } catch (err) {
        console.error('[Auth Login Error]', err.message);
        res.status(500).json({ error: 'เกิดข้อผิดพลาดในการเข้าสู่ระบบ' });
    }
});

// 2. ตรวจสอบเซสชันปัจจุบันจากฝั่งเซิร์ฟเวอร์ (Authoritative User & Role)
router.get('/me', requireAuth, (req, res) => {
    res.json({
        success: true,
        user: req.user
    });
});

// 3. ออกจากระบบ (ล้าง HttpOnly Cookie + ตัวเลือกเพิกถอนทุกอุปกรณ์)
router.post('/logout', optionalAuth, async (req, res) => {
    try {
        if (req.user && req.body && req.body.allDevices) {
            await db.runAsync(
                'UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
                [req.user.id]
            );
        }
    } catch (_) {}
    clearAuthCookie(res, req);
    res.json({ success: true, message: 'ออกจากระบบเรียบร้อยแล้ว' });
});

// 4. เปลี่ยนรหัสผ่านด้วยตนเอง (ต้องเข้าสู่ระบบแล้ว)
router.post('/change-password', requireAuth, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'กรุณากรอกรหัสผ่านเดิมและรหัสผ่านใหม่' });
        }
        if (String(newPassword).length < 8) {
            return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
        }

        const user = await db.getAsync('SELECT * FROM users WHERE id = ?', [req.user.id]);
        if (!user || !verifyPassword(currentPassword, user.password)) {
            return res.status(400).json({ error: 'รหัสผ่านเดิมไม่ถูกต้อง' });
        }

        const nextVersion = (Number(user.token_version) || 0) + 1;
        await db.runAsync(
            'UPDATE users SET password = ?, token_version = ? WHERE id = ?',
            [hashPassword(newPassword), nextVersion, user.id]
        );

        const freshToken = issueUserToken({ ...user, token_version: nextVersion });
        setAuthCookie(res, req, freshToken);

        res.json({
            success: true,
            message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว',
            token: freshToken
        });
    } catch (err) {
        console.error('[Change Password Error]', err.message);
        res.status(500).json({ error: 'ไม่สามารถเปลี่ยนรหัสผ่านได้' });
    }
});

// 5. ลงทะเบียนผู้ใช้ใหม่ (เก็บ Hash ของ Approval Token และห้ามส่ง Token กลับใน Response เด็ดขาด)
router.post('/register', registerLimiter, async (req, res) => {
    try {
        const { fullName, name, email, role, password } = req.body || {};
        const userName = String(fullName || name || '').trim();
        const userEmail = String(email || '').trim().toLowerCase();
        const userPass = String(password || '');
        // ผู้สมัครขอสิทธิ์ได้เฉพาะ ACCOUNTANT หรือ SALES โดยดีฟอลต์ (หากขอ ADMIN ยังต้องรอ Admin อนุมัติ)
        const requestedRole = ['ADMIN', 'ACCOUNTANT', 'SALES'].includes(String(role || '').toUpperCase())
            ? String(role).toUpperCase()
            : 'SALES';

        if (!userName || !userEmail || !userPass) {
            return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบทุกช่อง' });
        }
        if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(userEmail)) {
            return res.status(400).json({ error: 'รูปแบบอีเมลไม่ถูกต้อง' });
        }
        if (userPass.length < 8) {
            return res.status(400).json({ error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
        }

        const existing = await db.getAsync('SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [userEmail]);
        if (existing) {
            return res.status(400).json({ error: 'อีเมลนี้ถูกใช้งานในระบบแล้ว' });
        }

        const baseUsername = userEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '') || 'user';
        const existingUserByUsername = await db.getAsync('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [baseUsername]);
        const username = existingUserByUsername ? `${baseUsername}_${crypto.randomBytes(2).toString('hex')}` : baseUsername;

        const rawApprovalToken = crypto.randomBytes(32).toString('hex');
        const approvalTokenHash = sha256Hex(rawApprovalToken);
        const hashedPass = hashPassword(userPass);

        await db.runAsync(`
            INSERT INTO users (name, email, username, role, requested_role, password, status, approval_token, token_version)
            VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, 0)
        `, [userName, userEmail, username, requestedRole, requestedRole, hashedPass, approvalTokenHash]);

        const host = req.get('host') || 'localhost:3000';
        dispatchRegistrationEmail({
            userName,
            userEmail,
            userRole: requestedRole,
            approvalToken: rawApprovalToken,
            host,
            protocol: req.protocol
        });

        // ห้ามคืนค่า approval_token กลับไปให้ผู้สมัครเด็ดขาด!
        res.status(201).json({
            success: true,
            message: 'ส่งคำขอสร้างบัญชีผู้ใช้สำเร็จ! ระบบได้ส่งอีเมลแจ้งผู้ดูแลระบบเพื่อพิจารณาอนุมัติสิทธิ์แล้ว'
        });
    } catch (err) {
        console.error('[Register Error]', err.message);
        res.status(500).json({ error: 'ไม่สามารถลงทะเบียนได้ในขณะนี้' });
    }
});

// 6. ลิงก์อนุมัติผ่านอีเมล (GET /api/auth/approve?token=xxx)
router.get('/approve', async (req, res) => {
    try {
        const token = String(req.query.token || '').trim();
        if (!token) return res.status(400).send('<h1>ไม่พบรหัสยืนยันสิทธิ์ (Token)</h1>');

        const tokenHash = sha256Hex(token);
        const user = await db.getAsync(
            "SELECT * FROM users WHERE status = 'PENDING' AND (approval_token = ? OR approval_token = ?)",
            [tokenHash, token]
        );
        if (!user) {
            return res.status(404).send('<h1>ไม่พบคำขอ หรือคำขอนี้ได้รับการอนุมัติไปแล้ว</h1>');
        }

        await db.runAsync("UPDATE users SET status = 'ACTIVE', approval_token = NULL WHERE id = ?", [user.id]);

        const roleMap = { 'ADMIN': 'เจ้าของกิจการ (Admin)', 'ACCOUNTANT': 'นักบัญชี (Accountant)', 'SALES': 'พนักงานขาย (Sales)' };
        const roleText = roleMap[user.role] || user.role;

        res.send(getApproveSuccessHtml(user, roleText));
    } catch (err) {
        console.error('[Approve Error]', err.message);
        res.status(500).send('<h1>เกิดข้อผิดพลาดในการอนุมัติคำขอ</h1>');
    }
});

// 7. ลิงก์ปฏิเสธผ่านอีเมล (GET /api/auth/reject?token=xxx)
router.get('/reject', async (req, res) => {
    try {
        const token = String(req.query.token || '').trim();
        if (!token) return res.status(400).send('<h1>ไม่พบรหัสยืนยันสิทธิ์ (Token)</h1>');

        const tokenHash = sha256Hex(token);
        const user = await db.getAsync(
            "SELECT * FROM users WHERE status = 'PENDING' AND (approval_token = ? OR approval_token = ?)",
            [tokenHash, token]
        );
        if (!user) {
            return res.status(404).send('<h1>ไม่พบคำขอ หรือคำขอนี้ได้รับการดำเนินการไปแล้ว</h1>');
        }

        await db.runAsync("UPDATE users SET status = 'REJECTED', approval_token = NULL WHERE id = ?", [user.id]);
        res.send('<h1>ปฏิเสธคำขอเข้าใช้งานเรียบร้อยแล้ว</h1>');
    } catch (err) {
        console.error('[Reject Error]', err.message);
        res.status(500).send('<h1>เกิดข้อผิดพลาดในการปฏิเสธคำขอ</h1>');
    }
});

// 8. ขอรีเซ็ตรหัสผ่านจริง (POST /api/auth/forgot-password)
// สร้าง Token แบบสุ่ม + เก็บ SHA-256 Hash + วันหมดอายุ 60 นาที + ส่งอีเมลจริง และไม่เปิดเผยว่ามีอีเมลในระบบหรือไม่
router.post('/forgot-password', resetLimiter, async (req, res) => {
    try {
        const userEmail = String(req.body?.email || '').trim().toLowerCase();
        if (!userEmail) {
            return res.status(400).json({ error: 'กรุณากรอกอีเมล' });
        }

        const genericResponse = {
            success: true,
            message: 'หากอีเมลนี้มีอยู่ในระบบ เราได้ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปยังกล่องข้อความของคุณแล้ว (ลิงก์มีอายุ 60 นาที)'
        };

        const user = await db.getAsync(
            "SELECT id, name, email, status FROM users WHERE LOWER(email) = LOWER(?)",
            [userEmail]
        );

        if (!user || user.status !== 'ACTIVE') {
            return res.json(genericResponse);
        }

        const rawResetToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = sha256Hex(rawResetToken);
        const expiresAtIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();

        await db.runAsync(
            'UPDATE users SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?',
            [tokenHash, expiresAtIso, user.id]
        );

        await dispatchPasswordResetEmail({
            userName: user.name,
            userEmail: user.email,
            resetToken: rawResetToken,
            host: req.get('host') || 'localhost:3000',
            protocol: req.protocol,
            expiresMinutes: 60
        });

        res.json(genericResponse);
    } catch (err) {
        console.error('[Forgot Password Error]', err.message);
        res.status(500).json({ error: 'ไม่สามารถดำเนินการขอรีเซ็ตรหัสผ่านได้ในขณะนี้' });
    }
});

// 9. ตั้งรหัสผ่านใหม่ด้วย Reset Token (POST /api/auth/reset-password)
router.post('/reset-password', resetLimiter, async (req, res) => {
    try {
        const token = String(req.body?.token || '').trim();
        const newPassword = String(req.body?.password || req.body?.newPassword || '');

        if (!token || !newPassword) {
            return res.status(400).json({ error: 'กรุณาระบุรหัสยืนยัน (Token) และรหัสผ่านใหม่' });
        }
        if (newPassword.length < 8) {
            return res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
        }

        const tokenHash = sha256Hex(token);
        const user = await db.getAsync(
            'SELECT id, status, reset_token_expires_at, token_version FROM users WHERE reset_token_hash = ?',
            [tokenHash]
        );

        if (!user || user.status !== 'ACTIVE') {
            return res.status(400).json({ error: 'ลิงก์รีเซ็ตรหัสผ่านไม่ถูกต้องหรือถูกใช้งานไปแล้ว' });
        }

        const expiresAt = user.reset_token_expires_at ? new Date(user.reset_token_expires_at).getTime() : 0;
        if (!expiresAt || Number.isNaN(expiresAt) || expiresAt < Date.now()) {
            await db.runAsync('UPDATE users SET reset_token_hash = NULL, reset_token_expires_at = NULL WHERE id = ?', [user.id]);
            return res.status(400).json({ error: 'ลิงก์รีเซ็ตรหัสผ่านหมดอายุแล้ว กรุณาขอใหม่อีกครั้ง' });
        }

        const nextVersion = (Number(user.token_version) || 0) + 1;
        await db.runAsync(`
            UPDATE users
            SET password = ?,
                reset_token_hash = NULL,
                reset_token_expires_at = NULL,
                token_version = ?
            WHERE id = ?
        `, [hashPassword(newPassword), nextVersion, user.id]);

        clearAuthCookie(res, req);
        res.json({
            success: true,
            message: 'ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่'
        });
    } catch (err) {
        console.error('[Reset Password Error]', err.message);
        res.status(500).json({ error: 'ไม่สามารถตั้งรหัสผ่านใหม่ได้ในขณะนี้' });
    }
});

module.exports = router;
