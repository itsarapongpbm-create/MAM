/**
 * Unified Omnichannel Chat Service (LINE OA, Facebook Messenger, Instagram DM)
 * รองรับ SQLite และ PostgreSQL พร้อม Real-time SSE Broadcast
 */

const crypto = require('crypto');
const db = require('../config/db');
const { getLineConfig, pushLineMessage } = require('./line.service');

const sseClients = new Set();
let tablesReady = false;

function getMetaConfig() {
    const appSecret = String(process.env.META_APP_SECRET || '').trim();
    const verifyToken = String(process.env.META_VERIFY_TOKEN || (process.env.NODE_ENV === 'production' ? '' : 'mam_meta_verify_token')).trim();
    const pageAccessToken = String(process.env.META_PAGE_ACCESS_TOKEN || '').trim();
    const igAccessToken = String(process.env.IG_ACCESS_TOKEN || pageAccessToken).trim();
    return {
        appSecret,
        verifyToken,
        pageAccessToken,
        igAccessToken,
        hasFbToken: Boolean(pageAccessToken),
        hasIgToken: Boolean(igAccessToken),
        hasSecret: Boolean(appSecret)
    };
}

async function ensureChatTables() {
    if (tablesReady) return;
    const idCol = db.isPostgres() ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    const dtCol = db.isPostgres() ? 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP' : 'DATETIME DEFAULT CURRENT_TIMESTAMP';

    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS chat_conversations (
            id ${idCol},
            channel TEXT NOT NULL,
            external_user_id TEXT NOT NULL,
            page_id TEXT,
            display_name TEXT,
            avatar_url TEXT,
            customer_id INTEGER,
            status TEXT DEFAULT 'OPEN',
            unread_count INTEGER DEFAULT 0,
            last_message TEXT,
            last_message_at ${dtCol},
            created_at ${dtCol},
            updated_at ${dtCol},
            UNIQUE(channel, external_user_id)
        )
    `);

    await db.runAsync(`
        CREATE TABLE IF NOT EXISTS chat_messages (
            id ${idCol},
            conversation_id INTEGER NOT NULL,
            direction TEXT NOT NULL,
            sender_name TEXT,
            message_type TEXT DEFAULT 'text',
            content TEXT,
            media_url TEXT,
            external_message_id TEXT,
            status TEXT DEFAULT 'RECEIVED',
            created_at ${dtCol}
        )
    `);

    tablesReady = true;
}

function subscribeChatEvents(req, res) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const client = { res };
    sseClients.add(client);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(() => {
        try {
            res.write(': ping\n\n');
        } catch (_) {
            clearInterval(keepAlive);
            sseClients.delete(client);
        }
    }, 25000);

    req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(client);
    });
}

function broadcastChatEvent(eventName, payload) {
    const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
        try {
            client.res.write(data);
        } catch (_) {
            sseClients.delete(client);
        }
    }
}

async function fetchLineProfile(userId) {
    const cfg = getLineConfig();
    if (!cfg.hasToken || !userId) return null;
    try {
        const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
            headers: { Authorization: `Bearer ${cfg.channelAccessToken}` }
        });
        if (!res.ok) return null;
        const data = await res.json();
        return {
            displayName: data.displayName || null,
            avatarUrl: data.pictureUrl || null
        };
    } catch (_) {
        return null;
    }
}

async function fetchMetaProfile(psid, channel) {
    const cfg = getMetaConfig();
    const token = channel === 'INSTAGRAM' ? cfg.igAccessToken : cfg.pageAccessToken;
    if (!token || !psid) return null;
    try {
        const fields = channel === 'INSTAGRAM' ? 'name,username,profile_pic' : 'first_name,last_name,profile_pic';
        const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(psid)}?fields=${fields}&access_token=${encodeURIComponent(token)}`);
        if (!res.ok) return null;
        const data = await res.json();
        const name = data.name || [data.first_name, data.last_name].filter(Boolean).join(' ') || data.username || null;
        return {
            displayName: name,
            avatarUrl: data.profile_pic || null
        };
    } catch (_) {
        return null;
    }
}

async function getChatChannelsStatus() {
    await ensureChatTables();
    const lineCfg = getLineConfig();
    const metaCfg = getMetaConfig();

    const rows = await db.allAsync(`
        SELECT channel,
               COUNT(*) as total_conversations,
               COALESCE(SUM(unread_count), 0) as total_unread
        FROM chat_conversations
        GROUP BY channel
    `);

    const stats = { LINE: { total: 0, unread: 0 }, FACEBOOK: { total: 0, unread: 0 }, INSTAGRAM: { total: 0, unread: 0 } };
    for (const r of rows || []) {
        const ch = String(r.channel || '').toUpperCase();
        if (stats[ch]) {
            stats[ch].total = Number(r.total_conversations) || 0;
            stats[ch].unread = Number(r.total_unread) || 0;
        }
    }

    return {
        channels: {
            LINE: { configured: lineCfg.configured, hasToken: lineCfg.hasToken, hasSecret: lineCfg.hasSecret, ...stats.LINE },
            FACEBOOK: { configured: metaCfg.hasFbToken, hasToken: metaCfg.hasFbToken, hasSecret: metaCfg.hasSecret, ...stats.FACEBOOK },
            INSTAGRAM: { configured: metaCfg.hasIgToken, hasToken: metaCfg.hasIgToken, hasSecret: metaCfg.hasSecret, ...stats.INSTAGRAM }
        },
        totalUnread: stats.LINE.unread + stats.FACEBOOK.unread + stats.INSTAGRAM.unread
    };
}

async function listConversations({ channel = 'ALL', status = 'ALL', search = '' } = {}) {
    await ensureChatTables();
    const where = [];
    const params = [];

    const ch = String(channel || 'ALL').toUpperCase();
    if (ch && ch !== 'ALL') {
        where.push('channel = ?');
        params.push(ch);
    }

    const st = String(status || 'ALL').toUpperCase();
    if (st && st !== 'ALL') {
        where.push('status = ?');
        params.push(st);
    }

    const q = String(search || '').trim();
    if (q) {
        where.push('(LOWER(COALESCE(display_name, \'\')) LIKE ? OR LOWER(COALESCE(last_message, \'\')) LIKE ? OR LOWER(external_user_id) LIKE ?)');
        const like = `%${q.toLowerCase()}%`;
        params.push(like, like, like);
    }

    const sql = `
        SELECT * FROM chat_conversations
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY last_message_at DESC, id DESC
        LIMIT 200
    `;
    return db.allAsync(sql, params);
}

async function getConversationById(id) {
    await ensureChatTables();
    return db.getAsync('SELECT * FROM chat_conversations WHERE id = ?', [id]);
}

async function getConversationMessages(conversationId) {
    await ensureChatTables();
    const conv = await getConversationById(conversationId);
    if (!conv) return null;

    const messages = await db.allAsync(
        'SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 500',
        [conversationId]
    );
    return { conversation: conv, messages };
}

async function markConversationRead(conversationId) {
    await ensureChatTables();
    await db.runAsync('UPDATE chat_conversations SET unread_count = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [conversationId]);
    const conv = await getConversationById(conversationId);
    if (conv) broadcastChatEvent('conversation_updated', conv);
    return conv;
}

async function updateConversationStatus(conversationId, status) {
    await ensureChatTables();
    const nextStatus = String(status || 'OPEN').toUpperCase() === 'RESOLVED' ? 'RESOLVED' : 'OPEN';
    await db.runAsync('UPDATE chat_conversations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextStatus, conversationId]);
    const conv = await getConversationById(conversationId);
    if (conv) broadcastChatEvent('conversation_updated', conv);
    return conv;
}

async function receiveInboundMessage({
    channel,
    externalUserId,
    pageId = null,
    displayName = null,
    avatarUrl = null,
    messageType = 'text',
    content = '',
    mediaUrl = null,
    externalMessageId = null
}) {
    await ensureChatTables();
    const ch = String(channel || '').toUpperCase();
    const extId = String(externalUserId || '').trim();
    if (!ch || !extId) throw new Error('channel and externalUserId are required');

    let conv = await db.getAsync(
        'SELECT * FROM chat_conversations WHERE channel = ? AND external_user_id = ?',
        [ch, extId]
    );

    let resolvedName = displayName;
    let resolvedAvatar = avatarUrl;
    if (!conv && !resolvedName) {
        const profile = ch === 'LINE'
            ? await fetchLineProfile(extId)
            : await fetchMetaProfile(extId, ch);
        if (profile) {
            resolvedName = profile.displayName;
            resolvedAvatar = resolvedAvatar || profile.avatarUrl;
        }
    }

    const previewText = content || (messageType === 'image' ? '[ส่งรูปภาพ]' : `[${messageType}]`);

    if (!conv) {
        const fallbackName = resolvedName || `${ch} User (${extId.slice(-6)})`;
        const insertSql = db.isPostgres()
            ? `INSERT INTO chat_conversations (channel, external_user_id, page_id, display_name, avatar_url, status, unread_count, last_message, last_message_at)
               VALUES (?, ?, ?, ?, ?, 'OPEN', 1, ?, CURRENT_TIMESTAMP) RETURNING id`
            : `INSERT INTO chat_conversations (channel, external_user_id, page_id, display_name, avatar_url, status, unread_count, last_message, last_message_at)
               VALUES (?, ?, ?, ?, ?, 'OPEN', 1, ?, CURRENT_TIMESTAMP)`;

        const result = await db.runAsync(insertSql, [ch, extId, pageId, fallbackName, resolvedAvatar, previewText.slice(0, 300)]);
        const newId = result.lastID || result.rows?.[0]?.id;
        conv = await getConversationById(newId);
    } else {
        await db.runAsync(`
            UPDATE chat_conversations
            SET status = 'OPEN',
                unread_count = COALESCE(unread_count, 0) + 1,
                display_name = COALESCE(?, display_name),
                avatar_url = COALESCE(?, avatar_url),
                page_id = COALESCE(?, page_id),
                last_message = ?,
                last_message_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [resolvedName, resolvedAvatar, pageId, previewText.slice(0, 300), conv.id]);
        conv = await getConversationById(conv.id);
    }

    const msgSql = db.isPostgres()
        ? `INSERT INTO chat_messages (conversation_id, direction, sender_name, message_type, content, media_url, external_message_id, status)
           VALUES (?, 'INBOUND', ?, ?, ?, ?, ?, 'RECEIVED') RETURNING *`
        : `INSERT INTO chat_messages (conversation_id, direction, sender_name, message_type, content, media_url, external_message_id, status)
           VALUES (?, 'INBOUND', ?, ?, ?, ?, ?, 'RECEIVED')`;

    const msgRes = await db.runAsync(msgSql, [
        conv.id,
        conv.display_name,
        messageType,
        content,
        mediaUrl,
        externalMessageId
    ]);
    const msgId = msgRes.lastID || msgRes.rows?.[0]?.id;
    const message = await db.getAsync('SELECT * FROM chat_messages WHERE id = ?', [msgId]);

    broadcastChatEvent('new_message', { conversation: conv, message });
    return { conversation: conv, message };
}

async function sendMetaMessage(channel, recipientId, text, { messageType = 'text', mediaUrl = null } = {}) {
    const cfg = getMetaConfig();
    const token = channel === 'INSTAGRAM' ? cfg.igAccessToken : cfg.pageAccessToken;
    if (!token) {
        return { sent: false, reason: 'NOT_CONFIGURED' };
    }

    try {
        const messagePayload = (mediaUrl && messageType === 'image')
            ? {
                attachment: {
                    type: 'image',
                    payload: { url: mediaUrl, is_reusable: true }
                }
            }
            : { text };
        const res = await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                recipient: { id: recipientId },
                messaging_type: 'RESPONSE',
                message: messagePayload
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            return { sent: false, error: data?.error?.message || `HTTP ${res.status}` };
        }
        return { sent: true, externalMessageId: data.message_id || null };
    } catch (err) {
        return { sent: false, error: err.message };
    }
}

async function sendOutboundMessage({ conversationId, content = '', messageType = 'text', mediaUrl = null, senderName = 'Admin' }) {
    await ensureChatTables();
    const conv = await getConversationById(conversationId);
    if (!conv) throw new Error('Conversation not found');

    const text = String(content || '').trim();
    if (!text && !mediaUrl) throw new Error('Message content is required');

    let delivery = { sent: false, reason: 'UNSUPPORTED_CHANNEL' };
    if (conv.channel === 'LINE') {
        const payload = mediaUrl && messageType === 'image'
            ? [{ type: 'image', originalContentUrl: mediaUrl, previewImageUrl: mediaUrl }]
            : [{ type: 'text', text }];
        delivery = await pushLineMessage(conv.external_user_id, payload);
    } else if (conv.channel === 'FACEBOOK' || conv.channel === 'INSTAGRAM') {
        delivery = await sendMetaMessage(conv.channel, conv.external_user_id, text, { messageType, mediaUrl });
    }

    const msgStatus = delivery.sent ? 'SENT' : (delivery.reason === 'NOT_CONFIGURED' ? 'DRY_RUN' : 'FAILED');
    const msgSql = db.isPostgres()
        ? `INSERT INTO chat_messages (conversation_id, direction, sender_name, message_type, content, media_url, external_message_id, status)
           VALUES (?, 'OUTBOUND', ?, ?, ?, ?, ?, ?) RETURNING *`
        : `INSERT INTO chat_messages (conversation_id, direction, sender_name, message_type, content, media_url, external_message_id, status)
           VALUES (?, 'OUTBOUND', ?, ?, ?, ?, ?, ?)`;

    const msgRes = await db.runAsync(msgSql, [
        conv.id,
        senderName,
        messageType,
        text,
        mediaUrl,
        delivery.externalMessageId || null,
        msgStatus
    ]);
    const msgId = msgRes.lastID || msgRes.rows?.[0]?.id;
    const message = await db.getAsync('SELECT * FROM chat_messages WHERE id = ?', [msgId]);

    await db.runAsync(`
        UPDATE chat_conversations
        SET unread_count = 0,
            last_message = ?,
            last_message_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [(text || '[ส่งไฟล์]').slice(0, 300), conv.id]);

    const updatedConv = await getConversationById(conv.id);
    broadcastChatEvent('new_message', { conversation: updatedConv, message });

    return { conversation: updatedConv, message, delivery };
}

function verifyMetaSignature(rawBody, signatureHeader) {
    const cfg = getMetaConfig();
    if (!cfg.appSecret) return false; // Fail-Closed: ต้องตั้งค่า META_APP_SECRET เสมอ
    const provided = String(signatureHeader || '').trim();
    if (!provided.startsWith('sha256=')) return false;
    const expected = 'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handleMetaWebhook(body) {
    const objectType = String(body?.object || '').toLowerCase();
    const channel = objectType === 'instagram' ? 'INSTAGRAM' : 'FACEBOOK';
    const entries = Array.isArray(body?.entry) ? body.entry : [];
    let processed = 0;

    for (const entry of entries) {
        const pageId = entry?.id ? String(entry.id) : null;
        const events = Array.isArray(entry?.messaging) ? entry.messaging : [];
        for (const ev of events) {
            if (ev?.message?.is_echo) continue;
            const senderId = ev?.sender?.id;
            if (!senderId || !ev?.message) continue;

            const attachments = Array.isArray(ev.message.attachments) ? ev.message.attachments : [];
            const firstImage = attachments.find((a) => a.type === 'image');
            const text = ev.message.text || '';

            await receiveInboundMessage({
                channel,
                externalUserId: String(senderId),
                pageId,
                messageType: firstImage ? 'image' : 'text',
                content: text,
                mediaUrl: firstImage?.payload?.url || null,
                externalMessageId: ev.message.mid || null
            });
            processed += 1;
        }
    }
    return { processed };
}

module.exports = {
    getMetaConfig,
    ensureChatTables,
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
};
