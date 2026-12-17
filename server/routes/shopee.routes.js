/**
 * Shopee Open Platform v2 & Omnichannel SKU Mapping Routes
 * Endpoint: /api/shopee
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const {
    getShopeeConfig,
    getAuthorizeUrl,
    verifyWebhookSignature,
    getConnection,
    upsertConnection,
    exchangeCodeForToken,
    syncMappingStock,
    handleShopeeWebhook
} = require('../services/shopee.service');

const allowUnverifiedWebhooks = process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNVERIFIED_WEBHOOKS === 'true';

// 1. ตรวจสอบสถานะการเชื่อมต่อ Shopee และสรุปการผูก SKU
router.get('/status', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (_req, res) => {
    try {
        const cfg = getShopeeConfig();
        const conn = await getConnection();
        const mapRow = await db.getAsync("SELECT COUNT(*) as total, SUM(CASE WHEN sync_enabled = 1 THEN 1 ELSE 0 END) as active FROM channel_sku_mappings WHERE channel = 'SHOPEE'");
        const logRow = await db.getAsync("SELECT COUNT(*) as total FROM stock_sync_logs WHERE channel = 'SHOPEE'");

        res.json({
            env: cfg.env,
            configured: cfg.configured,
            partnerId: cfg.partnerId || null,
            redirectUrl: cfg.redirectUrl,
            connection: conn ? {
                shopId: conn.shop_id,
                shopName: conn.shop_name,
                status: conn.status,
                tokenExpiresAt: conn.token_expires_at,
                lastSyncAt: conn.last_sync_at,
                lastError: conn.last_error
            } : { status: 'DISCONNECTED' },
            mappingsCount: Number(mapRow?.total) || 0,
            activeMappingsCount: Number(mapRow?.active) || 0,
            logsCount: Number(logRow?.total) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. สร้างลิงก์ OAuth2 เพื่อให้เจ้าของร้านกดอนุญาตเชื่อมต่อ Shopee
router.get('/auth-url', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), (req, res) => {
    try {
        const url = getAuthorizeUrl(req.query.redirect);
        res.json({ url });
    } catch (err) {
        res.status(err.statusCode || 400).json({ error: err.message });
    }
});

// 3. OAuth2 Callback จาก Shopee (?code=...&shop_id=...)
router.get('/callback', async (req, res) => {
    try {
        const { code, shop_id } = req.query;
        if (!code || !shop_id) {
            return res.status(400).send('Missing code or shop_id from Shopee');
        }
        await exchangeCodeForToken({ code, shopId: shop_id });
        res.redirect('/channels/index.html?shopee=connected');
    } catch (err) {
        res.redirect(`/channels/index.html?shopee=error&msg=${encodeURIComponent(err.message)}`);
    }
});

// 4. ยกเลิกการเชื่อมต่อ Shopee (ADMIN เท่านั้น)
router.post('/disconnect', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
        await upsertConnection({ status: 'DISCONNECTED', accessToken: '', refreshToken: '', lastError: null });
        await db.runAsync("UPDATE channel_connections SET access_token = NULL, refresh_token = NULL, status = 'DISCONNECTED' WHERE channel = 'SHOPEE'");
        res.json({ success: true, message: 'ยกเลิกการเชื่อมต่อ Shopee เรียบร้อยแล้ว' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. ดึงรายการผูก SKU (MAM SKU <-> Shopee Item ID / Model ID)
router.get('/mappings', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (_req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT m.*,
                   COALESCE((SELECT gs.name FROM gift_sets gs WHERE gs.code = m.mam_sku LIMIT 1),
                            (SELECT p.name FROM products p WHERE p.code = m.mam_sku LIMIT 1)) as mam_product_name,
                   COALESCE((SELECT p.quantity_on_hand FROM products p WHERE p.code = m.mam_sku LIMIT 1), 0) as mam_assembled_stock
            FROM channel_sku_mappings m
            WHERE m.channel = 'SHOPEE'
            ORDER BY m.id DESC
        `);
        res.json(rows.map(r => ({
            ...r,
            buffer_stock: Number(r.buffer_stock) || 0,
            sync_enabled: Boolean(r.sync_enabled),
            mam_assembled_stock: Number(r.mam_assembled_stock) || 0
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6. เพิ่มหรือแก้ไขการผูก SKU Shopee + Buffer Stock
router.post('/mappings', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const {
            mam_sku,
            external_item_id,
            external_model_id = '0',
            external_title = '',
            stock_mode = 'ASSEMBLED_PLUS_BOM',
            buffer_stock = 0,
            sync_enabled = true
        } = req.body || {};

        const cleanSku = String(mam_sku || '').trim().toUpperCase();
        const cleanItemId = String(external_item_id || '').trim();
        const cleanModelId = String(external_model_id || '0').trim() || '0';

        if (!cleanSku || !cleanItemId) {
            return res.status(400).json({ error: 'กรุณาระบุทั้ง MAM SKU และ Shopee Item ID' });
        }

        const existing = await db.getAsync(
            "SELECT id FROM channel_sku_mappings WHERE channel = 'SHOPEE' AND external_item_id = ? AND external_model_id = ?",
            [cleanItemId, cleanModelId]
        );

        if (existing) {
            await db.runAsync(`
                UPDATE channel_sku_mappings
                SET mam_sku = ?, external_title = ?, stock_mode = ?, buffer_stock = ?, sync_enabled = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [cleanSku, external_title, stock_mode, Math.max(0, Number(buffer_stock) || 0), sync_enabled ? 1 : 0, existing.id]);
            const row = await db.getAsync('SELECT * FROM channel_sku_mappings WHERE id = ?', [existing.id]);
            return res.json({ success: true, updated: true, mapping: row });
        }

        const ins = await db.runAsync(`
            INSERT INTO channel_sku_mappings (
                company_id, channel, mam_sku, external_item_id, external_model_id,
                external_title, stock_mode, buffer_stock, sync_enabled
            ) VALUES (1, 'SHOPEE', ?, ?, ?, ?, ?, ?, ?)
        `, [cleanSku, cleanItemId, cleanModelId, external_title, stock_mode, Math.max(0, Number(buffer_stock) || 0), sync_enabled ? 1 : 0]);

        const row = await db.getAsync('SELECT * FROM channel_sku_mappings WHERE id = ?', [ins.lastID]);
        res.status(201).json({ success: true, mapping: row });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 7. ลบการผูก SKU
router.delete('/mappings/:id', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        await db.runAsync('DELETE FROM channel_sku_mappings WHERE id = ?', [Number(req.params.id)]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8. สั่ง Sync สต็อกไปยัง Shopee ทันที (รายตัวหรือทั้งหมด)
router.post('/sync-stock', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const { mapping_id } = req.body || {};
        const mappings = mapping_id
            ? await db.allAsync("SELECT * FROM channel_sku_mappings WHERE id = ? AND channel = 'SHOPEE'", [Number(mapping_id)])
            : await db.allAsync("SELECT * FROM channel_sku_mappings WHERE channel = 'SHOPEE' AND sync_enabled = 1");

        const results = [];
        for (const m of mappings) {
            results.push(await syncMappingStock(m, 'manual_trigger'));
        }
        res.json({ success: true, count: results.length, results });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 9. ดูประวัติการ Sync สต็อกและ Webhook Logs
router.get('/logs', requireAuth, requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
        const rows = await db.allAsync(`SELECT * FROM stock_sync_logs ORDER BY id DESC LIMIT ${limit}`);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 10. Shopee Push Webhook Endpoint (รับออเดอร์และสถานะจาก Shopee)
router.post('/webhook', async (req, res) => {
    try {
        const cfg = getShopeeConfig();
        const sig = req.headers.authorization || req.headers['x-shopee-signature'] || '';
        const rawBody = req.rawBody || JSON.stringify(req.body || {});
        const fullUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;

        // Fail-Closed: ต้องตั้งค่า SHOPEE_PARTNER_KEY และผ่านการตรวจลายเซ็น HMAC-SHA256 เสมอ
        if (!cfg.partnerKey) {
            if (!allowUnverifiedWebhooks) {
                return res.status(503).json({ error: 'Shopee webhook signature verification is not configured (missing SHOPEE_PARTNER_KEY)' });
            }
        } else if (!verifyWebhookSignature(fullUrl, rawBody, sig)) {
            return res.status(401).json({ error: 'Invalid Shopee webhook signature' });
        }

        const result = await handleShopeeWebhook(req.body || {});
        res.json({ code: 0, ...result });
    } catch (err) {
        console.error('[Shopee Webhook Error]', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
