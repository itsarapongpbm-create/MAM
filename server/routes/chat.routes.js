/**
 * Unified Omnichannel Chat Routes (LINE OA, Facebook Messenger, Instagram DM)
 * Endpoint: /api/chat
 */

const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const {
    getMetaConfig,
    subscribeChatEvents,
    getChatChannelsStatus,
    listConversations,
    getConversationMessages,
    markConversationRead,
    updateConversationStatus,
    receiveInboundMessage,
    sendOutboundMessage,
    verifyMetaSignature,
    handleMetaWebhook
} = require('../services/chat.service');

const allowUnverifiedWebhooks = process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNVERIFIED_WEBHOOKS === 'true';

// 1. สถานะการเชื่อมต่อช่องทางแชททั้งหมด (LINE / FB / IG)
router.get('/status', requireAuth, async (_req, res) => {
    try {
        const status = await getChatChannelsStatus();
        res.json(status);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. Real-time SSE Stream สำหรับหน้า Unified Inbox
router.get('/stream', requireAuth, (req, res) => {
    subscribeChatEvents(req, res);
});

// 3. รายการห้องสนทนาทั้งหมด (กรองตาม channel, status, search)
router.get('/conversations', requireAuth, async (req, res) => {
    try {
        const { channel = 'ALL', status = 'ALL', q = '' } = req.query;
        const rows = await listConversations({ channel, status, search: q });
        res.json({ conversations: rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4. ดึงข้อความในห้องสนทนา + อ่านแล้วอัตโนมัติ
router.get('/conversations/:id/messages', requireAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const data = await getConversationMessages(id);
        if (!data) return res.status(404).json({ error: 'Conversation not found' });
        await markConversationRead(id);
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. ส่งข้อความตอบกลับลูกค้าจากหน้า Inbox
router.post('/conversations/:id/messages', requireAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { content, messageType = 'text', mediaUrl = null } = req.body || {};
        const senderName = req.user?.name || req.body?.senderName || 'Admin';
        const result = await sendOutboundMessage({
            conversationId: id,
            content,
            messageType,
            mediaUrl,
            senderName
        });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 6. เปลี่ยนสถานะห้องสนทนา (OPEN / RESOLVED)
router.patch('/conversations/:id/status', requireAuth, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { status } = req.body || {};
        const conv = await updateConversationStatus(id, status);
        if (!conv) return res.status(404).json({ error: 'Conversation not found' });
        res.json({ success: true, conversation: conv });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 7. จำลองข้อความเข้า (อนุญาตเฉพาะ ADMIN และปิดบน Production)
router.post('/simulate', requireAuth, requireRole('ADMIN'), async (req, res) => {
    if (process.env.NODE_ENV === 'production') {
        return res.status(403).json({ error: 'โหมดจำลองข้อความถูกปิดใช้งานบน Production' });
    }
    try {
        const channel = String(req.body?.channel || 'LINE').toUpperCase();
        const externalUserId = String(req.body?.externalUserId || `demo_${channel.toLowerCase()}_001`);
        const displayName = req.body?.displayName || (
            channel === 'LINE' ? 'คุณสมชาย (LINE ทดสอบ)' :
            channel === 'FACEBOOK' ? 'Nongploy Giftory (FB ทดสอบ)' :
            'mam_customer.ig (IG ทดสอบ)'
        );
        const content = String(req.body?.content || 'สวัสดีครับ สอบถามราคาเซตของขวัญปีใหม่หน่อยครับ');
        const result = await receiveInboundMessage({
            channel,
            externalUserId,
            displayName,
            messageType: 'text',
            content
        });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 8. Meta Webhook Verification (Facebook Page & Instagram DM)
router.get('/meta/webhook', (req, res) => {
    const cfg = getMetaConfig();
    if (!cfg.verifyToken) {
        return res.status(503).json({ error: 'Meta webhook verify token is not configured' });
    }
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === cfg.verifyToken) {
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
});

// 9. Meta Webhook Receiver (Facebook Page & Instagram DM - Fail-Closed)
router.post('/meta/webhook', async (req, res) => {
    try {
        const cfg = getMetaConfig();
        const sig = req.headers['x-hub-signature-256'] || '';
        const rawBody = req.rawBody || JSON.stringify(req.body || {});
        if (!cfg.hasSecret) {
            if (!allowUnverifiedWebhooks) {
                return res.status(503).json({ error: 'Meta webhook signature verification is not configured (missing META_APP_SECRET)' });
            }
        } else if (!verifyMetaSignature(rawBody, sig)) {
            return res.status(401).json({ error: 'Invalid Meta signature' });
        }

        const result = await handleMetaWebhook(req.body);
        res.status(200).json({ ok: true, ...result });
    } catch (err) {
        console.error('[Meta Webhook Error]', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
