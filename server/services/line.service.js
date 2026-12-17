/**
 * LINE Messaging API & OA Notification Service
 * ส่งแจ้งเตือนสถานะคำสั่งซื้อ (ยืนยันยอด / จัดส่งพร้อมเลขพัสดุ) ไปยังลูกค้าผ่าน LINE
 * และแจ้งเตือนแอดมินทันทีเมื่อมีออเดอร์ใหม่หรือมีการแนบสลิป
 */

const crypto = require('crypto');
const db = require('../config/db');

const LINE_PUSH_API = 'https://api.line.me/v2/bot/message/push';

function getLineConfig() {
    const channelAccessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
    const channelSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
    const adminUserId = String(process.env.LINE_ADMIN_USER_ID || '').trim();
    return {
        configured: Boolean(channelAccessToken && channelSecret),
        hasToken: Boolean(channelAccessToken),
        hasSecret: Boolean(channelSecret),
        hasAdminTarget: Boolean(adminUserId),
        channelAccessToken,
        channelSecret,
        adminUserId
    };
}

function verifyLineSignature(rawBody, signatureHeader) {
    const cfg = getLineConfig();
    if (!cfg.channelSecret) return false;
    const expected = crypto.createHmac('sha256', cfg.channelSecret).update(rawBody).digest('base64');
    const provided = String(signatureHeader || '').trim();
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function logLineEvent({ direction = 'OUTBOUND', externalRef = null, status = 'SUCCESS', message = '', payload = null }) {
    try {
        await db.runAsync(`
            INSERT INTO stock_sync_logs (channel, direction, external_ref, status, message, payload_json)
            VALUES ('LINE', ?, ?, ?, ?, ?)
        `, [direction, externalRef, status, String(message || '').slice(0, 500), payload ? JSON.stringify(payload).slice(0, 4000) : null]);
    } catch (_) {}
}

async function pushLineMessage(toUserId, messages = []) {
    const cfg = getLineConfig();
    if (!toUserId || !Array.isArray(messages) || messages.length === 0) {
        return { sent: false, reason: 'MISSING_TARGET_OR_MESSAGE' };
    }

    if (!cfg.hasToken) {
        await logLineEvent({
            direction: 'OUTBOUND',
            externalRef: toUserId,
            status: 'DRY_RUN',
            message: 'LINE_CHANNEL_ACCESS_TOKEN ยังไม่ถูกตั้งค่า (บันทึก log แทนการส่งจริง)'
        });
        return { sent: false, reason: 'NOT_CONFIGURED' };
    }

    try {
        const res = await fetch(LINE_PUSH_API, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${cfg.channelAccessToken}`
            },
            body: JSON.stringify({ to: toUserId, messages })
        });
        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            await logLineEvent({
                direction: 'OUTBOUND',
                externalRef: toUserId,
                status: 'FAILED',
                message: `HTTP ${res.status}: ${errText}`
            });
            return { sent: false, error: errText || `HTTP ${res.status}` };
        }
        await logLineEvent({
            direction: 'OUTBOUND',
            externalRef: toUserId,
            status: 'SUCCESS',
            message: 'ส่งข้อความแจ้งเตือนผ่าน LINE สำเร็จ'
        });
        return { sent: true };
    } catch (err) {
        await logLineEvent({
            direction: 'OUTBOUND',
            externalRef: toUserId,
            status: 'FAILED',
            message: err.message
        });
        return { sent: false, error: err.message };
    }
}

function buildOrderStatusText(order, eventType) {
    const total = Number(order.grand_total || 0).toLocaleString('th-TH');
    if (eventType === 'ORDER_CREATED') {
        return `[Giftory TH] ได้รับคำสั่งซื้อ ${order.order_number} เรียบร้อยแล้ว\nยอดชำระ: ฿${total}\nสถานะ: ${order.slip_url ? 'ได้รับสลิปแล้ว รอตรวจสอบยอด' : 'รอชำระเงิน (จองสต๊อกไว้ 60 นาที)'}`;
    }
    if (eventType === 'PAYMENT_CONFIRMED') {
        return `[Giftory TH] ยืนยันการรับชำระเงินเรียบร้อยแล้ว\nหมายเลขคำสั่งซื้อ: ${order.order_number}\nยอดชำระ: ฿${total}\nทีมงานกำลังดูแลการจัดเตรียมกระเช้าให้ท่านอย่างประณีต`;
    }
    if (eventType === 'SHIPPED') {
        return `[Giftory TH] คำสั่งซื้อ ${order.order_number} อยู่ระหว่างการจัดส่งแล้ว\nข้อมูลจัดส่ง/เลขพัสดุ: ${order.tracking_number || 'ตามรอบจัดส่งที่นัดหมาย'}`;
    }
    if (eventType === 'SLIP_REJECTED') {
        return `[Giftory TH] หลักฐานการโอนเงินสำหรับคำสั่งซื้อ ${order.order_number} ไม่ผ่านการตรวจสอบ\nเหตุผล: ${order.cancel_reason || 'สลิปไม่ชัดเจนหรือไม่ตรงยอด'}\nระบบต่อเวลาจองสต็อกให้อีก 60 นาที กรุณาอัปโหลดสลิปใหม่อีกครั้ง`;
    }
    if (eventType === 'ORDER_CANCELLED') {
        return `[Giftory TH] คำสั่งซื้อ ${order.order_number} ถูกยกเลิกแล้ว\nเหตุผล: ${order.cancel_reason || 'ยกเลิกคำสั่งซื้อ'}`;
    }
    return `[Giftory TH] อัปเดตสถานะคำสั่งซื้อ ${order.order_number}: ${order.status}`;
}

async function notifyOrderEvent(order, eventType) {
    if (!order) return;
    const cfg = getLineConfig();

    // 1. แจ้งลูกค้า (ถ้าออเดอร์มาจาก LINE LIFF และมี line_user_id)
    if (order.line_user_id) {
        const text = buildOrderStatusText(order, eventType);
        await pushLineMessage(order.line_user_id, [{ type: 'text', text }]).catch(() => {});
    }

    // 2. แจ้งเตือนแอดมินเมื่อมีออเดอร์ใหม่หรือมีสลิปเข้ามา
    if (cfg.hasAdminTarget && ['ORDER_CREATED', 'SLIP_UPLOADED'].includes(eventType)) {
        const total = Number(order.grand_total || 0).toLocaleString('th-TH');
        const adminText = eventType === 'SLIP_UPLOADED'
            ? `[MAM Alert] ลูกค้าแนบสลิปใหม่สำหรับออเดอร์ ${order.order_number} (${order.channel})\nผู้สั่งซื้อ: ${order.customer_name}\nยอดสุทธิ: ฿${total}`
            : `[MAM Alert] ออเดอร์ใหม่ ${order.order_number} จากช่องทาง ${order.channel}\nผู้สั่งซื้อ: ${order.customer_name}\nยอดสุทธิ: ฿${total}`;
        await pushLineMessage(cfg.adminUserId, [{ type: 'text', text: adminText }]).catch(() => {});
    }
}

function scheduleLineOrderNotification(order, eventType) {
    setImmediate(() => {
        notifyOrderEvent(order, eventType).catch(() => {});
    });
}

module.exports = {
    getLineConfig,
    verifyLineSignature,
    pushLineMessage,
    notifyOrderEvent,
    scheduleLineOrderNotification,
    logLineEvent
};
