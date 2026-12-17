/**
 * Production Email Delivery, Persistent Queue, Retry & PDPA Unsubscribe Service
 * - Supports Resend API (RESEND_API_KEY) as primary provider, with Nodemailer SMTP fallback
 * - Persistent database queue (email_queue) with exponential backoff retries
 * - HMAC-signed PDPA Unsubscribe links & suppression list (email_unsubscribes)
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const db = require('../config/db');
const { getJwtSecret } = require('../utils/jwt');
const { escapeHtml } = require('./email.service');

const configPath = path.join(__dirname, '..', 'email-config.json');

function readEmailSettings() {
    let fileCfg = {};
    try {
        if (fs.existsSync(configPath)) {
            fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        }
    } catch (_) {}

    return {
        resendApiKey: String(process.env.RESEND_API_KEY || '').trim(),
        resendFrom: String(process.env.RESEND_FROM || process.env.SMTP_FROM || fileCfg.smtp_from || 'MAM DESIGN AND SERVICE <no-reply@giftoryth.com>').trim(),
        smtpHost: String(process.env.SMTP_HOST || fileCfg.smtp_host || 'smtp.gmail.com').trim(),
        smtpPort: Number(process.env.SMTP_PORT || fileCfg.smtp_port || 587),
        smtpUser: String(process.env.SMTP_USER || fileCfg.smtp_user || '').trim(),
        smtpPass: String(process.env.SMTP_PASS || fileCfg.smtp_pass || '').trim(),
        smtpFrom: String(process.env.SMTP_FROM || fileCfg.smtp_from || '').trim(),
        replyTo: String(process.env.SMTP_REPLY_TO || fileCfg.reply_to || 'sales@giftoryth.com').trim(),
        publicUrl: String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')
    };
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function generateUnsubscribeToken(email) {
    const clean = normalizeEmail(email);
    return crypto
        .createHmac('sha256', getJwtSecret())
        .update(`pdpa-unsub:${clean}`)
        .digest('hex')
        .slice(0, 32);
}

function verifyUnsubscribeToken(email, token) {
    const clean = normalizeEmail(email);
    const provided = String(token || '').trim();
    if (!clean || !provided) return false;
    const expected = generateUnsubscribeToken(clean);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function isUnsubscribed(email) {
    const clean = normalizeEmail(email);
    if (!clean) return false;
    const row = await db.getAsync('SELECT id FROM email_unsubscribes WHERE LOWER(email) = LOWER(?)', [clean]);
    return Boolean(row);
}

async function unsubscribeEmail(email, reason = 'user_clicked_unsubscribe') {
    const clean = normalizeEmail(email);
    if (!clean || !clean.includes('@')) {
        const err = new Error('อีเมลไม่ถูกต้อง');
        err.statusCode = 400;
        throw err;
    }
    await db.runAsync(`
        INSERT INTO email_unsubscribes (email, reason)
        VALUES (?, ?)
        ON CONFLICT(email) DO UPDATE SET reason = excluded.reason, unsubscribed_at = CURRENT_TIMESTAMP
    `, [clean, String(reason || '').slice(0, 200)]);

    // ข้ามรายการที่ค้างอยู่ในคิวของอีเมลนี้ทันที
    await db.runAsync(
        "UPDATE email_queue SET status = 'SKIPPED_UNSUBSCRIBED', last_error = 'Recipient unsubscribed (PDPA)' WHERE LOWER(to_email) = LOWER(?) AND status = 'PENDING'",
        [clean]
    );
    return { email: clean, unsubscribed: true };
}

async function listUnsubscribes(limit = 200) {
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 200));
    return db.allAsync(`SELECT * FROM email_unsubscribes ORDER BY id DESC LIMIT ?`, [safeLimit]);
}

function appendUnsubscribeFooter(htmlBody, email, baseUrl = '') {
    const clean = normalizeEmail(email);
    if (!clean) return htmlBody;
    if (String(htmlBody || '').includes('/api/public/unsubscribe')) return htmlBody;

    const cfg = readEmailSettings();
    const resolvedBase = (baseUrl || cfg.publicUrl || 'http://localhost:3000').replace(/\/+$/, '');
    const token = generateUnsubscribeToken(clean);
    const unsubUrl = `${resolvedBase}/api/public/unsubscribe?email=${encodeURIComponent(clean)}&token=${encodeURIComponent(token)}`;

    const footer = `
        <div style="margin-top:28px;padding-top:14px;border-top:1px solid #e2e8f0;font-family:'Prompt',sans-serif;font-size:11.5px;color:#64748b;text-align:center;">
            อีเมลนี้ส่งโดย บริษัท เอ็มเอเอ็ม ดีไซน์แอนด์เซอร์วิส จำกัด · หากไม่ประสงค์รับข่าวสารประชาสัมพันธ์เพิ่มเติม
            <a href="${unsubUrl}" style="color:#7D0A0A;text-decoration:underline;">คลิกยกเลิกการรับอีเมล (Unsubscribe)</a>
        </div>
    `;
    return `${htmlBody || ''}${footer}`;
}

/**
 * ส่งอีเมลตรงผ่าน Resend API (ตัวเลือกหลัก) หรือ SMTP (Fallback)
 */
async function sendEmailDirect({ to, subject, html, from = '', replyTo = '', attachments = [] }) {
    const cfg = readEmailSettings();
    const cleanTo = normalizeEmail(to);
    if (!cleanTo || !cleanTo.includes('@')) {
        throw new Error('ที่อยู่อีเมลปลายทางไม่ถูกต้อง');
    }

    // 1. Primary: Resend API (Transactional & High Deliverability)
    if (cfg.resendApiKey) {
        const payload = {
            from: from || cfg.resendFrom,
            to: [cleanTo],
            subject: String(subject || ''),
            html: String(html || ''),
            reply_to: replyTo || cfg.replyTo
        };
        if (Array.isArray(attachments) && attachments.length > 0) {
            payload.attachments = attachments.map(a => ({
                filename: a.filename || 'attachment.pdf',
                content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : String(a.content || '')
            }));
        }

        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${cfg.resendApiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(`Resend API error (${res.status}): ${data.message || data.name || 'Unknown error'}`);
        }
        return { provider: 'RESEND', messageId: data.id || null };
    }

    // 2. Fallback: Nodemailer SMTP
    if (cfg.smtpUser && cfg.smtpPass) {
        const transporter = nodemailer.createTransport({
            host: cfg.smtpHost,
            port: cfg.smtpPort,
            secure: cfg.smtpPort === 465,
            auth: { user: cfg.smtpUser, pass: cfg.smtpPass }
        });
        const info = await transporter.sendMail({
            from: from || cfg.smtpFrom || cfg.smtpUser,
            to: cleanTo,
            replyTo: replyTo || cfg.replyTo,
            subject: String(subject || ''),
            html: String(html || ''),
            attachments: Array.isArray(attachments) ? attachments : []
        });
        return { provider: 'SMTP', messageId: info.messageId || null };
    }

    // 3. No provider configured: simulate in non-production for testing, throw in production
    if (process.env.NODE_ENV !== 'production') {
        return { provider: 'DEV_SIMULATED', messageId: `sim-${Date.now()}` };
    }
    throw new Error('ยังไม่ได้ตั้งค่า RESEND_API_KEY หรือ SMTP_USER/SMTP_PASS สำหรับส่งอีเมล');
}

async function enqueueEmail({
    campaignName = 'General',
    to,
    recipientCompany = '',
    recipientContact = '',
    subject,
    htmlBody,
    attachments = null,
    createdBy = 'System',
    includeUnsubscribe = true,
    baseUrl = '',
    maxAttempts = 3
}) {
    const cleanTo = normalizeEmail(to);
    if (!cleanTo || !cleanTo.includes('@')) {
        const err = new Error('ที่อยู่อีเมลปลายทางไม่ถูกต้อง');
        err.statusCode = 400;
        throw err;
    }

    const unsub = await isUnsubscribed(cleanTo);
    const status = unsub ? 'SKIPPED_UNSUBSCRIBED' : 'PENDING';
    const finalHtml = includeUnsubscribe ? appendUnsubscribeFooter(htmlBody, cleanTo, baseUrl) : htmlBody;
    const attachJson = attachments ? (typeof attachments === 'string' ? attachments : JSON.stringify(attachments)) : null;

    const ins = await db.runAsync(`
        INSERT INTO email_queue (
            company_id, campaign_name, to_email, recipient_company, recipient_contact,
            subject, html_body, attachments_json, status, attempts, max_attempts, last_error, created_by
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `, [
        campaignName,
        cleanTo,
        recipientCompany,
        recipientContact,
        subject || '(ไม่มีหัวข้อ)',
        finalHtml || '',
        attachJson,
        status,
        Math.max(1, Math.min(5, Number(maxAttempts) || 3)),
        unsub ? 'Recipient unsubscribed (PDPA)' : null,
        createdBy
    ]);

    return { id: ins?.lastID, to: cleanTo, status, skipped: unsub };
}

let isProcessingQueue = false;

async function processEmailQueueBatch(limit = 10) {
    if (isProcessingQueue) return { processed: 0, sent: 0, failed: 0, skipped: 0, busy: true };
    isProcessingQueue = true;

    const stats = { processed: 0, sent: 0, failed: 0, skipped: 0 };
    try {
        const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
        const pending = await db.allAsync(`
            SELECT * FROM email_queue
            WHERE status = 'PENDING'
              AND (next_attempt_at IS NULL OR next_attempt_at <= CURRENT_TIMESTAMP)
            ORDER BY id ASC
            LIMIT ?
        `, [safeLimit]);

        for (const item of (pending || [])) {
            stats.processed += 1;
            if (await isUnsubscribed(item.to_email)) {
                await db.runAsync(
                    "UPDATE email_queue SET status = 'SKIPPED_UNSUBSCRIBED', last_error = 'Recipient unsubscribed (PDPA)' WHERE id = ?",
                    [item.id]
                );
                stats.skipped += 1;
                continue;
            }

            await db.runAsync("UPDATE email_queue SET status = 'SENDING' WHERE id = ?", [item.id]);

            try {
                let attachments = [];
                if (item.attachments_json) {
                    try { attachments = JSON.parse(item.attachments_json); } catch (_) { attachments = []; }
                }
                const sendRes = await sendEmailDirect({
                    to: item.to_email,
                    subject: item.subject,
                    html: item.html_body,
                    attachments
                });

                await db.runAsync(`
                    UPDATE email_queue
                    SET status = 'SENT', attempts = attempts + 1, provider = ?, last_error = NULL, sent_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [sendRes.provider || 'SMTP', item.id]);

                await db.runAsync(`
                    INSERT INTO email_campaign_logs (
                        campaign_name, recipient_email, recipient_company, recipient_contact,
                        subject, status, sent_by
                    ) VALUES (?, ?, ?, ?, ?, 'SENT', ?)
                `, [
                    item.campaign_name || 'Queue',
                    item.to_email,
                    item.recipient_company || '',
                    item.recipient_contact || '',
                    item.subject,
                    item.created_by || 'QueueWorker'
                ]).catch(() => {});

                stats.sent += 1;
            } catch (err) {
                const nextAttempts = (Number(item.attempts) || 0) + 1;
                const maxAttempts = Number(item.max_attempts) || 3;
                const exhausted = nextAttempts >= maxAttempts;
                const delayMinutes = Math.pow(2, nextAttempts) * 5;
                const nextAttemptDate = new Date(Date.now() + delayMinutes * 60 * 1000);
                // ใช้รูปแบบ YYYY-MM-DD HH:MM:SS (UTC) เพื่อให้เปรียบเทียบกับ SQLite CURRENT_TIMESTAMP และ PostgreSQL TIMESTAMPTZ ได้ตรงกัน
                const nextAttemptSql = nextAttemptDate.toISOString().slice(0, 19).replace('T', ' ');

                await db.runAsync(`
                    UPDATE email_queue
                    SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?
                    WHERE id = ?
                `, [exhausted ? 'FAILED' : 'PENDING', nextAttempts, nextAttemptSql, String(err.message || err).slice(0, 500), item.id]);
                stats.failed += 1;
            }
        }

        return stats;
    } finally {
        isProcessingQueue = false;
    }
}

async function getQueueStats(limit = 50) {
    const rows = await db.allAsync('SELECT status, COUNT(*) as cnt FROM email_queue GROUP BY status');
    const counts = { PENDING: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED_UNSUBSCRIBED: 0 };
    for (const r of (rows || [])) {
        counts[r.status] = Number(r.cnt) || 0;
    }
    const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const items = await db.allAsync(`
        SELECT id, campaign_name, to_email, recipient_company, subject, status, attempts, max_attempts, provider, last_error, sent_at, created_at
        FROM email_queue
        ORDER BY id DESC
        LIMIT ?
    `, [safeLimit]);
    const cfg = readEmailSettings();
    return {
        provider: cfg.resendApiKey ? 'RESEND' : (cfg.smtpUser && cfg.smtpPass ? 'SMTP' : 'UNCONFIGURED'),
        counts,
        items: items || []
    };
}

function getUnsubscribeConfirmHtml(email, success = true) {
    const safeEmail = escapeHtml(email || '');
    return `
        <!DOCTYPE html>
        <html lang="th">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>ยกเลิกการรับอีเมลข่าวสาร | MAM DESIGN AND SERVICE</title>
            <style>
                body { font-family: 'Prompt', sans-serif; background: #f8fafc; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
                .card { background: #fff; max-width: 460px; width: 100%; border-radius: 16px; padding: 36px 28px; text-align: center; border: 1px solid #e2e8f0; box-shadow: 0 10px 30px rgba(15,23,42,0.06); }
                h1 { font-size: 20px; color: #0f172a; margin: 0 0 10px; }
                p { font-size: 14px; color: #475569; line-height: 1.6; margin: 0; }
                .email { display: inline-block; margin-top: 12px; padding: 6px 14px; background: #f1f5f9; border-radius: 8px; font-weight: 600; color: #1e293b; }
            </style>
        </head>
        <body>
            <div class="card">
                <h1>${success ? '✓ ยกเลิกการรับข่าวสารเรียบร้อยแล้ว' : 'ลิงก์ไม่ถูกต้องหรือหมดอายุ'}</h1>
                <p>${success ? 'ระบบได้บันทึกการยกเลิกรับอีเมลประชาสัมพันธ์ตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล (PDPA) เรียบร้อยแล้ว คุณจะไม่ได้รับอีเมลแคมเปญจากเราอีก' : 'ไม่สามารถยืนยันคำขอยกเลิกการรับอีเมลได้ กรุณาติดต่อผู้ดูแลระบบ'}</p>
                ${success && safeEmail ? `<div class="email">${safeEmail}</div>` : ''}
            </div>
        </body>
        </html>
    `;
}

module.exports = {
    readEmailSettings,
    generateUnsubscribeToken,
    verifyUnsubscribeToken,
    isUnsubscribed,
    unsubscribeEmail,
    listUnsubscribes,
    appendUnsubscribeFooter,
    sendEmailDirect,
    enqueueEmail,
    processEmailQueueBatch,
    getQueueStats,
    getUnsubscribeConfirmHtml
};
