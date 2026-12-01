/**
 * Shopee Open Platform v2 Integration Service
 * รองรับ OAuth2 + Auto Token Refresh, HMAC-SHA256 Signing,
 * Two-Way Stock Sync (พร้อม Buffer Stock) และ Webhook รับออเดอร์ Shopee
 */

const crypto = require('crypto');
const db = require('../config/db');
const {
    checkStockBatch,
    createChannelOrder,
    confirmOrderPayment,
    cancelOrderAndReleaseStock
} = require('./omnichannel-stock.service');

const SHOPEE_HOSTS = {
    sandbox: 'https://partner.test-stable.shopeemobile.com',
    production: 'https://partner.shopeemobile.com'
};

function getShopeeConfig() {
    const env = String(process.env.SHOPEE_ENV || 'sandbox').trim().toLowerCase() === 'production'
        ? 'production'
        : 'sandbox';
    const partnerId = Number(process.env.SHOPEE_PARTNER_ID || 0);
    const partnerKey = String(process.env.SHOPEE_PARTNER_KEY || '').trim();
    const redirectUrl = String(process.env.SHOPEE_REDIRECT_URL || 'http://localhost:3000/api/shopee/callback').trim();
    const host = SHOPEE_HOSTS[env];

    return {
        env,
        host,
        partnerId,
        partnerKey,
        redirectUrl,
        configured: Boolean(partnerId > 0 && partnerKey)
    };
}

function signPublic(path, timestamp, partnerId, partnerKey) {
    const base = `${partnerId}${path}${timestamp}`;
    return crypto.createHmac('sha256', partnerKey).update(base).digest('hex');
}

function signShop(path, timestamp, accessToken, shopId, partnerId, partnerKey) {
    const base = `${partnerId}${path}${timestamp}${accessToken}${shopId}`;
    return crypto.createHmac('sha256', partnerKey).update(base).digest('hex');
}

function verifyWebhookSignature(url, rawBody, signatureHeader) {
    const cfg = getShopeeConfig();
    if (!cfg.partnerKey) return false;
    const expected = crypto.createHmac('sha256', cfg.partnerKey).update(`${url}|${rawBody}`).digest('hex');
    const provided = String(signatureHeader || '').trim();
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getAuthorizeUrl(customRedirect) {
    const cfg = getShopeeConfig();
    if (!cfg.configured) {
        const err = new Error('ยังไม่ได้ตั้งค่า SHOPEE_PARTNER_ID และ SHOPEE_PARTNER_KEY ใน .env');
        err.statusCode = 400;
        throw err;
    }
    const path = '/api/v2/shop/auth_partner';
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = signPublic(path, timestamp, cfg.partnerId, cfg.partnerKey);
    const redirect = encodeURIComponent(customRedirect || cfg.redirectUrl);
    return `${cfg.host}${path}?partner_id=${cfg.partnerId}&timestamp=${timestamp}&sign=${sign}&redirect=${redirect}`;
}

async function getConnection() {
    return db.getAsync("SELECT * FROM channel_connections WHERE channel = 'SHOPEE' LIMIT 1");
}

async function upsertConnection({ shopId, shopName, status, accessToken, refreshToken, tokenExpiresAt, refreshExpiresAt, lastError }) {
    const existing = await getConnection();
    const nowIso = new Date().toISOString();

    if (existing) {
        await db.runAsync(`
            UPDATE channel_connections
            SET shop_id = COALESCE(?, shop_id),
                shop_name = COALESCE(?, shop_name),
                status = COALESCE(?, status),
                access_token = COALESCE(?, access_token),
                refresh_token = COALESCE(?, refresh_token),
                token_expires_at = COALESCE(?, token_expires_at),
                refresh_expires_at = COALESCE(?, refresh_expires_at),
                last_error = ?,
                last_sync_at = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [shopId || null, shopName || null, status || null, accessToken || null, refreshToken || null, tokenExpiresAt || null, refreshExpiresAt || null, lastError || null, nowIso, existing.id]);
    } else {
        await db.runAsync(`
            INSERT INTO channel_connections (
                company_id, channel, shop_id, shop_name, status,
                access_token, refresh_token, token_expires_at, refresh_expires_at,
                last_sync_at, last_error
            ) VALUES (1, 'SHOPEE', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [shopId || null, shopName || 'Shopee Store', status || 'DISCONNECTED', accessToken || null, refreshToken || null, tokenExpiresAt || null, refreshExpiresAt || null, nowIso, lastError || null]);
    }
    return getConnection();
}

async function exchangeCodeForToken({ code, shopId }) {
    const cfg = getShopeeConfig();
    if (!cfg.configured) {
        throw new Error('ยังไม่ได้ตั้งค่า SHOPEE_PARTNER_ID และ SHOPEE_PARTNER_KEY');
    }
    const path = '/api/v2/auth/token/get';
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = signPublic(path, timestamp, cfg.partnerId, cfg.partnerKey);

    const url = `${cfg.host}${path}?partner_id=${cfg.partnerId}&timestamp=${timestamp}&sign=${sign}`;
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            code: String(code),
            shop_id: Number(shopId),
            partner_id: cfg.partnerId
        })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
        throw new Error(data.message || data.error || 'ไม่สามารถขอ Access Token จาก Shopee ได้');
    }

    const accessExpiresAt = new Date(Date.now() + (Number(data.expire_in) || 14400) * 1000).toISOString();
    const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

    return upsertConnection({
        shopId: String(shopId),
        shopName: `Shopee Shop #${shopId}`,
        status: 'CONNECTED',
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        tokenExpiresAt: accessExpiresAt,
        refreshExpiresAt,
        lastError: null
    });
}

async function ensureValidAccessToken() {
    const cfg = getShopeeConfig();
    if (!cfg.configured) {
        return { ready: false, reason: 'NOT_CONFIGURED' };
    }
    const conn = await getConnection();
    if (!conn || conn.status !== 'CONNECTED' || !conn.access_token || !conn.shop_id) {
        return { ready: false, reason: 'NOT_CONNECTED' };
    }

    // Refresh if expiring within 10 minutes
    const expMs = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
    if (expMs > Date.now() + 10 * 60 * 1000) {
        return { ready: true, conn, cfg };
    }

    if (!conn.refresh_token) {
        return { ready: false, reason: 'TOKEN_EXPIRED' };
    }

    const path = '/api/v2/auth/access_token/get';
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = signPublic(path, timestamp, cfg.partnerId, cfg.partnerKey);
    const url = `${cfg.host}${path}?partner_id=${cfg.partnerId}&timestamp=${timestamp}&sign=${sign}`;

    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            refresh_token: conn.refresh_token,
            partner_id: cfg.partnerId,
            shop_id: Number(conn.shop_id)
        })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
        await upsertConnection({ status: 'ERROR', lastError: data.message || data.error || 'Token refresh failed' });
        return { ready: false, reason: 'REFRESH_FAILED', error: data.message || data.error };
    }

    const updated = await upsertConnection({
        status: 'CONNECTED',
        accessToken: data.access_token,
        refreshToken: data.refresh_token || conn.refresh_token,
        tokenExpiresAt: new Date(Date.now() + (Number(data.expire_in) || 14400) * 1000).toISOString(),
        lastError: null
    });
    return { ready: true, conn: updated, cfg };
}

async function logSyncEvent({ direction = 'OUTBOUND', mamSku = null, externalRef = null, pushedStock = null, status = 'SUCCESS', message = '', payload = null }) {
    try {
        await db.runAsync(`
            INSERT INTO stock_sync_logs (channel, direction, mam_sku, external_ref, pushed_stock, status, message, payload_json)
            VALUES ('SHOPEE', ?, ?, ?, ?, ?, ?, ?)
        `, [
            direction,
            mamSku,
            externalRef,
            pushedStock,
            status,
            String(message || '').slice(0, 500),
            payload ? JSON.stringify(payload).slice(0, 4000) : null
        ]);
    } catch (_) {}
}

/**
 * ยิงอัปเดตสต็อกของ 1 mapping ไปยัง Shopee (คำนวณสต็อกพร้อมขายจริง หัก Buffer Stock)
 */
async function syncMappingStock(mapping, reason = 'manual') {
    const checkRes = await checkStockBatch([{
        id: mapping.mam_sku,
        sku: mapping.mam_sku,
        stockMode: mapping.stock_mode || 'ASSEMBLED_PLUS_BOM'
    }]);

    const stockInfo = checkRes[0];
    const rawAvailable = stockInfo && typeof stockInfo.availableQty === 'number' ? stockInfo.availableQty : 0;
    const buffer = Math.max(0, Number(mapping.buffer_stock) || 0);
    const targetShopeeStock = stockInfo && stockInfo.isUnlimited
        ? 99
        : Math.max(0, rawAvailable - buffer);

    const auth = await ensureValidAccessToken();
    const nowIso = new Date().toISOString();

    if (!auth.ready) {
        await db.runAsync(`
            UPDATE channel_sku_mappings
            SET last_synced_stock = ?, last_synced_at = ?, last_sync_error = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [targetShopeeStock, nowIso, `รอการเชื่อมต่อ Shopee (${auth.reason})`, mapping.id]);

        await logSyncEvent({
            direction: 'OUTBOUND',
            mamSku: mapping.mam_sku,
            externalRef: `${mapping.external_item_id}:${mapping.external_model_id || '0'}`,
            pushedStock: targetShopeeStock,
            status: 'DRY_RUN',
            message: `คำนวณสต็อก Shopee = ${targetShopeeStock} (พร้อมขาย ${rawAvailable} - Buffer ${buffer}) [${reason}] • ยังไม่ได้เชื่อม Shopee จริง (${auth.reason})`
        });

        return {
            mappingId: mapping.id,
            sku: mapping.mam_sku,
            pushedStock: targetShopeeStock,
            mode: 'DRY_RUN',
            reason: auth.reason
        };
    }

    const { conn, cfg } = auth;
    const apiPath = '/api/v2/product/update_stock';
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = signShop(apiPath, timestamp, conn.access_token, conn.shop_id, cfg.partnerId, cfg.partnerKey);

    const url = `${cfg.host}${apiPath}?partner_id=${cfg.partnerId}&timestamp=${timestamp}&access_token=${encodeURIComponent(conn.access_token)}&shop_id=${conn.shop_id}&sign=${sign}`;
    const body = {
        item_id: Number(mapping.external_item_id),
        stock_list: [
            {
                model_id: Number(mapping.external_model_id || 0),
                seller_stock: [{ stock: targetShopeeStock }]
            }
        ]
    };

    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok || data.error) {
            const errMsg = data.message || data.error || `HTTP ${res.status}`;
            await db.runAsync(
                'UPDATE channel_sku_mappings SET last_sync_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [errMsg, mapping.id]
            );
            await logSyncEvent({
                direction: 'OUTBOUND',
                mamSku: mapping.mam_sku,
                externalRef: `${mapping.external_item_id}:${mapping.external_model_id || '0'}`,
                pushedStock: targetShopeeStock,
                status: 'FAILED',
                message: errMsg,
                payload: data
            });
            return { mappingId: mapping.id, sku: mapping.mam_sku, status: 'FAILED', error: errMsg };
        }

        await db.runAsync(`
            UPDATE channel_sku_mappings
            SET last_synced_stock = ?, last_synced_at = ?, last_sync_error = NULL, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [targetShopeeStock, nowIso, mapping.id]);

        await logSyncEvent({
            direction: 'OUTBOUND',
            mamSku: mapping.mam_sku,
            externalRef: `${mapping.external_item_id}:${mapping.external_model_id || '0'}`,
            pushedStock: targetShopeeStock,
            status: 'SUCCESS',
            message: `อัปเดตสต็อก Shopee เป็น ${targetShopeeStock} สำเร็จ (${reason})`
        });

        return { mappingId: mapping.id, sku: mapping.mam_sku, pushedStock: targetShopeeStock, status: 'SUCCESS' };
    } catch (err) {
        await db.runAsync(
            'UPDATE channel_sku_mappings SET last_sync_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [err.message, mapping.id]
        );
        await logSyncEvent({
            direction: 'OUTBOUND',
            mamSku: mapping.mam_sku,
            externalRef: `${mapping.external_item_id}:${mapping.external_model_id || '0'}`,
            pushedStock: targetShopeeStock,
            status: 'FAILED',
            message: err.message
        });
        return { mappingId: mapping.id, sku: mapping.mam_sku, status: 'FAILED', error: err.message };
    }
}

/**
 * รับ Webhook ออเดอร์จาก Shopee (Push code = 3: order_status_update)
 * บันทึกเข้า channel_orders (channel = 'SHOPEE') แบบ Idempotent และตัด/คืนสต็อกกลางใน MAM
 */
async function handleShopeeWebhook(payload) {
    const code = Number(payload?.code);
    const data = payload?.data || {};
    const ordersn = String(data.ordersn || '').trim();
    const orderStatus = String(data.status || '').trim().toUpperCase();

    await logSyncEvent({
        direction: 'INBOUND',
        externalRef: ordersn || `code:${code}`,
        status: 'RECEIVED',
        message: `Shopee Webhook code=${code} status=${orderStatus || '-'}`,
        payload
    });

    if (code !== 3 || !ordersn) {
        return { handled: false, message: 'Event logged (non-order event)' };
    }

    const existingOrder = await db.getAsync(
        "SELECT * FROM channel_orders WHERE channel = 'SHOPEE' AND external_order_id = ? LIMIT 1",
        [ordersn]
    );

    // กรณียกเลิกออเดอร์บน Shopee -> คืนสต็อกใน MAM
    if (['CANCELLED', 'IN_CANCEL'].includes(orderStatus)) {
        if (existingOrder && !['CANCELLED', 'EXPIRED'].includes(existingOrder.status)) {
            await cancelOrderAndReleaseStock(existingOrder.id, {
                reason: `ยกเลิกอัตโนมัติจาก Shopee (${orderStatus})`,
                userName: 'Shopee Webhook',
                restockIfPaid: true
            });
            return { handled: true, action: 'CANCELLED', orderNumber: existingOrder.order_number };
        }
        return { handled: true, action: 'NOOP_CANCEL' };
    }

    // กรณีออเดอร์ใหม่พร้อมจัดส่ง (READY_TO_SHIP / PROCESSED)
    if (['READY_TO_SHIP', 'PROCESSED'].includes(orderStatus) && !existingOrder) {
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const mappedItems = [];

        for (const item of rawItems) {
            const itemId = String(item.item_id || '');
            const modelId = String(item.model_id || '0');
            const mapping = await db.getAsync(`
                SELECT * FROM channel_sku_mappings
                WHERE channel = 'SHOPEE' AND external_item_id = ? AND (external_model_id = ? OR external_model_id = '0')
                ORDER BY CASE WHEN external_model_id = ? THEN 0 ELSE 1 END
                LIMIT 1
            `, [itemId, modelId, modelId]);

            mappedItems.push({
                external_product_id: `${itemId}:${modelId}`,
                sku: mapping ? mapping.mam_sku : (item.model_sku || item.item_sku || ''),
                product_name: item.item_name || (mapping && mapping.external_title) || `Shopee Item #${itemId}`,
                stock_mode: mapping ? mapping.stock_mode : 'PREORDER',
                quantity: Math.max(1, Number(item.model_quantity_purchased || item.quantity) || 1),
                unit_price: Number(item.model_discounted_price || item.unit_price) || 0
            });
        }

        if (mappedItems.length === 0) {
            return { handled: false, message: 'Order webhook received without item details (fetch via get_order_detail when connected)' };
        }

        const created = await createChannelOrder({
            channel: 'SHOPEE',
            external_order_id: ordersn,
            payment_method: 'SHOPEE_ESCROW',
            payment_provider: 'SHOPEE',
            customer_name: data.buyer_username || `Shopee Buyer (${ordersn})`,
            shipping_address: data.shipping_address || 'จัดส่งตามใบปะหน้า Shopee',
            items: mappedItems
        });

        // Shopee ชำระเงินผ่าน Escrow แล้ว -> ยืนยันตัดสต็อกจริงทันที
        await confirmOrderPayment(created.order.id, {
            verifiedBy: 'Shopee Webhook',
            createDocument: true
        });

        return { handled: true, action: 'CREATED_AND_DEDUCTED', orderNumber: created.order.order_number };
    }

    return { handled: true, action: 'LOGGED' };
}

module.exports = {
    getShopeeConfig,
    getAuthorizeUrl,
    verifyWebhookSignature,
    getConnection,
    upsertConnection,
    exchangeCodeForToken,
    ensureValidAccessToken,
    syncMappingStock,
    handleShopeeWebhook,
    logSyncEvent
};
