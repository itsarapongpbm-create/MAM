/**
 * Users Management Routes (ADMIN ONLY)
 * Endpoint: /api/users
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../config/db');
const { hashPassword } = require('../utils/password');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { recordSystemAudit } = require('../services/audit.service');

// ทุก endpoint ของ /api/users ต้องเป็น ADMIN เท่านั้น
router.use(requireAuth, requireRole('ADMIN'));

const ALLOWED_ROLES = ['ADMIN', 'ACCOUNTANT', 'SALES'];
const ALLOWED_STATUSES = ['ACTIVE', 'INACTIVE', 'PENDING', 'REJECTED'];

// ดึงรายการผู้ใช้งานทั้งหมด
router.get('/', async (_req, res) => {
    try {
        const users = await db.allAsync(`
            SELECT id,
                   COALESCE(username, substr(email, 1, instr(email, '@') - 1)) as username,
                   email, name, role, phone,
                   COALESCE(avatar, avatar_url, 'https://ui-avatars.com/api/?name=' || name) as avatar,
                   status, last_login, created_at
            FROM users
            ORDER BY id ASC
        `);
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// อนุมัติผู้ใช้งานจากหน้าจอตั้งค่า
router.post('/:id/approve', async (req, res) => {
    try {
        await db.runAsync("UPDATE users SET status = 'ACTIVE', approval_token = NULL WHERE id = ?", [req.params.id]);
        res.json({ success: true, message: 'อนุมัติผู้ใช้งานเรียบร้อยแล้ว' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ปฏิเสธคำขอเข้าใช้งานจากหน้าจอตั้งค่า
router.post('/:id/reject', async (req, res) => {
    try {
        await db.runAsync(
            "UPDATE users SET status = 'REJECTED', approval_token = NULL, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?",
            [req.params.id]
        );
        res.json({ success: true, message: 'ปฏิเสธคำขอผู้ใช้งานเรียบร้อยแล้ว' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// เพิ่มผู้ใช้งานใหม่โดยตรงจากหน้าจอตั้งค่า
router.post('/', async (req, res) => {
    try {
        const { username, email, password, name, role, phone, avatar } = req.body || {};
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanName = String(name || '').trim();
        const cleanRole = String(role || '').trim().toUpperCase();

        if (!cleanEmail || !cleanName || !cleanRole) {
            return res.status(400).json({ error: 'กรุณาระบุอีเมล ชื่อ และตำแหน่งสิทธิ์ (Role)' });
        }
        if (!ALLOWED_ROLES.includes(cleanRole)) {
            return res.status(400).json({ error: 'บทบาท (Role) ไม่ถูกต้อง' });
        }

        let rawPassword = String(password || '').trim();
        let generatedPassword = null;
        if (!rawPassword) {
            generatedPassword = crypto.randomBytes(9).toString('base64url');
            rawPassword = generatedPassword;
        } else if (rawPassword.length < 8) {
            return res.status(400).json({ error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
        }

        const genUsername = String(username || cleanEmail.split('@')[0]).trim();
        const genPassword = hashPassword(rawPassword);
        const userAvatar = avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanName)}&background=7D0A0A&color=fff&size=128`;

        const result = await db.runAsync(`
            INSERT INTO users (company_id, username, email, password, name, role, phone, avatar, avatar_url, status, token_version)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0)
        `, [
            genUsername,
            cleanEmail,
            genPassword,
            cleanName,
            cleanRole,
            phone || '',
            userAvatar,
            userAvatar
        ]);

        const created = await db.getAsync(`
            SELECT id,
                   COALESCE(username, substr(email, 1, instr(email, '@') - 1)) as username,
                   email, name, role, phone,
                   COALESCE(avatar, avatar_url) as avatar,
                   status, created_at
            FROM users
            WHERE id = ?
        `, [result.lastID]);

        res.status(201).json(generatedPassword ? { ...created, temporary_password: generatedPassword } : created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// แก้ไขข้อมูลผู้ใช้งาน (หากเปลี่ยนรหัสผ่าน/สิทธิ์/สถานะ จะเพิกถอน Token เดิมอัตโนมัติ)
router.put('/:id', async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const { name, role, phone, status, password, avatar } = req.body || {};

        const cleanRole = role !== undefined && role !== null ? String(role).toUpperCase() : null;
        const cleanStatus = status !== undefined && status !== null ? String(status).toUpperCase() : null;

        if (cleanRole && !ALLOWED_ROLES.includes(cleanRole)) {
            return res.status(400).json({ error: 'บทบาท (Role) ไม่ถูกต้อง' });
        }
        if (cleanStatus && !ALLOWED_STATUSES.includes(cleanStatus)) {
            return res.status(400).json({ error: 'สถานะบัญชีไม่ถูกต้อง' });
        }
        if (targetId === 1 && ((cleanRole && cleanRole !== 'ADMIN') || (cleanStatus && cleanStatus !== 'ACTIVE'))) {
            return res.status(400).json({ error: 'ไม่สามารถลดสิทธิ์หรือระงับบัญชีผู้ดูแลระบบหลักได้' });
        }
        if (password && String(password).length < 8) {
            return res.status(400).json({ error: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร' });
        }

        let query = 'UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), phone = COALESCE(?, phone), status = COALESCE(?, status)';
        const params = [name ?? null, cleanRole, phone ?? null, cleanStatus];

        let shouldRevokeSessions = Boolean(password || cleanRole || cleanStatus);
        if (password) {
            query += ', password = ?';
            params.push(hashPassword(password));
        }
        if (avatar) {
            query += ', avatar = ?, avatar_url = ?';
            params.push(avatar, avatar);
        }
        if (shouldRevokeSessions) {
            query += ', token_version = COALESCE(token_version, 0) + 1';
        }

        query += ' WHERE id = ?';
        params.push(targetId);

        await db.runAsync(query, params);
        const updated = await db.getAsync(`
            SELECT id,
                   COALESCE(username, substr(email, 1, instr(email, '@') - 1)) as username,
                   email, name, role, phone,
                   COALESCE(avatar, avatar_url) as avatar,
                   status, last_login
            FROM users
            WHERE id = ?
        `, [targetId]);
        await recordSystemAudit({
            req,
            action: 'USER_UPDATED',
            entityType: 'USER',
            entityId: targetId,
            entityRef: updated?.email || `USER-${targetId}`,
            summary: `แก้ไขข้อมูล/สิทธิ์ผู้ใช้ ${updated?.name || targetId} (Role: ${updated?.role}, Status: ${updated?.status})`,
            details: { role: cleanRole, status: cleanStatus, passwordChanged: Boolean(password) }
        });
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ลบผู้ใช้งาน (ห้ามลบผู้ดูแลระบบหลัก id=1 หรือบัญชีตนเอง)
router.delete('/:id', async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        if (targetId === 1) {
            return res.status(400).json({ error: 'ไม่สามารถลบผู้ดูแลระบบหลักของบริษัทได้' });
        }
        if (req.user && Number(req.user.id) === targetId) {
            return res.status(400).json({ error: 'ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้' });
        }
        await db.runAsync('DELETE FROM users WHERE id = ?', [targetId]);
        await recordSystemAudit({
            req,
            action: 'USER_DELETED',
            entityType: 'USER',
            entityId: targetId,
            entityRef: `USER-${targetId}`,
            summary: `ลบผู้ใช้งาน #${targetId}`
        });
        res.json({ message: 'User deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
