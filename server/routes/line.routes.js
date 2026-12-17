/**
 * LINE OA & Messaging API Routes
 * Endpoint: /api/line
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const {
    getLineConfig,
    verifyLineSignature,
    pushLineMessage,
    logLineEvent
} = require('../services/line.service');
const { receiveInboundMessage } = require('../services/chat.service');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const allowUnverifiedWebhooks = process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNVERIFIED_WEBHOOKS === 'true';

// 1. ตรวจสอบสถานะการตั้งค่า LINE Messaging API
router.get('/status', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (_req, res) => {
    try {
        const cfg = getLineConfig();
        const lineOrders = await db.getAsync("SELECT COUNT(*) as total FROM channel_orders WHERE channel = 'LINE'");
        const logs = await db.getAsync("SELECT COUNT(*) as total FROM stock_sync_logs WHERE channel = 'LINE'");

        res.json({
            configured: cfg.configured,
            hasToken: cfg.hasToken,
            hasSecret: cfg.hasSecret,
            hasAdminTarget: cfg.hasAdminTarget,
            lineOrdersCount: Number(lineOrders?.total) || 0,
            logsCount: Number(logs?.total) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. ทดสอบส่งข้อความแจ้งเตือนไปยัง LINE Admin
router.post('/test-notify', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const cfg = getLineConfig();
        const target = String(req.body?.to || cfg.adminUserId || '').trim();
        if (!target) {
            return res.status(400).json({ error: 'กรุณาระบุ LINE User ID ปลายทาง หรือตั้งค่า LINE_ADMIN_USER_ID ใน .env' });
        }
        const message = String(req.body?.message || '[MAM System] ทดสอบการเชื่อมต่อแจ้งเตือน LINE Messaging API สำเร็จ');
        const result = await pushLineMessage(target, [{ type: 'text', text: message }]);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3. LINE Messaging API Webhook Receiver (ตรวจสอบ X-Line-Signature)
router.post('/webhook', async (req, res) => {
    try {
        const cfg = getLineConfig();
        const sig = req.headers['x-line-signature'] || '';
        const rawBody = req.rawBody || JSON.stringify(req.body || {});

        // Fail-Closed: บังคับตั้งค่า LINE_CHANNEL_SECRET และตรวจลายเซ็นเสมอ
        if (!cfg.hasSecret) {
            if (!allowUnverifiedWebhooks) {
                return res.status(503).json({ error: 'LINE webhook signature verification is not configured (missing LINE_CHANNEL_SECRET)' });
            }
        } else if (!verifyLineSignature(rawBody, sig)) {
            return res.status(401).json({ error: 'Invalid LINE signature' });
        }

        const events = Array.isArray(req.body?.events) ? req.body.events : [];
        for (const ev of events) {
            await logLineEvent({
                direction: 'INBOUND',
                externalRef: ev?.source?.userId || ev?.type || 'event',
                status: 'RECEIVED',
                message: `LINE Webhook event=${ev?.type || 'unknown'}`,
                payload: ev
            });

            if (ev?.type === 'message' && ev?.source?.userId) {
                const msgType = ev?.message?.type || 'text';
                const text = msgType === 'text'
                    ? (ev.message.text || '')
                    : (msgType === 'sticker' ? '[ส่งสติกเกอร์]' : `[ส่ง${msgType}]`);
                await receiveInboundMessage({
                    channel: 'LINE',
                    externalUserId: String(ev.source.userId),
                    messageType: msgType === 'image' ? 'image' : 'text',
                    content: text,
                    externalMessageId: ev?.message?.id ? String(ev.message.id) : null
                });
            }
        }

        res.json({ ok: true, received: events.length });
    } catch (err) {
        console.error('[LINE Webhook Error]', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
