/**
 * Omnichannel Orders & Storefront Sync Routes
 * Endpoint: /api/channel-orders
 * รองรับทั้ง External Integration (WEB / LINE / SHOPEE ผ่าน x-api-key) และหน้า Dashboard ภายใน MAM
 */

const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const db = require('../config/db');
const { uploadFile } = require('../services/storage.service');
const {
    releaseExpiredReservations,
    checkStockBatch,
    getCatalogForSync,
    createChannelOrder,
    attachOrderSlip,
    confirmOrderPayment,
    rejectOrderSlip,
    cancelOrderAndReleaseStock,
    formatOrderRow
} = require('../services/omnichannel-stock.service');
const { scheduleStockBroadcast } = require('../services/stock-broadcaster.service');
const { scheduleLineOrderNotification } = require('../services/line.service');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const SLIP_BUCKET = process.env.MINIO_BUCKET_SLIPS || 'giftory-slips';

const slipUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        if (!file.mimetype || !file.mimetype.startsWith('image/')) {
            return cb(new Error('อนุญาตเฉพาะไฟล์รูปภาพสำหรับสลิปโอนเงิน'));
        }
        cb(null, true);
    }
});

const BANK_NAMES_TH = {
    KBANK: 'ธนาคารกสิกรไทย',
    SCB: 'ธนาคารไทยพาณิชย์',
    BBL: 'ธนาคารกรุงเทพ',
    KTB: 'ธนาคารกรุงไทย',
    TTB: 'ธนาคารทหารไทยธนชาต',
    BAY: 'ธนาคารกรุงศรีอยุธยา',
    GSB: 'ธนาคารออมสิน',
    UOB: 'ธนาคารยูโอบี',
    CASH: 'เงินสด',
    OTHER: 'บัญชีธนาคาร'
};

/**
 * Middleware ตรวจสอบ Integration API Key สำหรับคำขอจากระบบภายนอก (giftoryth / LINE / Shopee)
 */
function requireIntegrationKey(req, res, next) {
    const expectedKey = String(process.env.MAM_INTEGRATION_API_KEY || '').trim();
    if (!expectedKey) {
        return res.status(503).json({
            error: 'ยังไม่ได้ตั้งค่า MAM_INTEGRATION_API_KEY ในระบบหลังบ้าน MAM'
        });
    }

    const headerKey = String(req.headers['x-api-key'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const bearerKey = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const provided = headerKey || bearerKey;

    if (!provided) {
        return res.status(401).json({ error: 'Missing API Key' });
    }

    const expectedBuf = Buffer.from(expectedKey);
    const providedBuf = Buffer.from(provided);
    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        return res.status(401).json({ error: 'Invalid API Key' });
    }

    return next();
}

async function saveBase64Slip(imageDataUri, filename = 'slip.jpg') {
    const matches = String(imageDataUri || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!matches) {
        const err = new Error('รูปแบบไฟล์รูปสลิปไม่ถูกต้อง (ต้องเป็น Data URI รูปภาพ)');
        err.statusCode = 400;
        throw err;
    }
    const mimetype = matches[1];
    const buffer = Buffer.from(matches[2], 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
        const err = new Error('ไฟล์สลิปต้องมีขนาดไม่เกิน 8MB');
        err.statusCode = 400;
        throw err;
    }
    const ext = mimetype.includes('png') ? '.png' : mimetype.includes('webp') ? '.webp' : '.jpg';
    const safeFilename = filename && /\.[a-z0-9]+$/i.test(filename) ? filename : `slip${ext}`;

    const uploaded = await uploadFile({
        buffer,
        filename: safeFilename,
        mimetype,
        bucket: SLIP_BUCKET,
        prefix: 'channel-slips'
    });
    return uploaded.publicUrl;
}

// ============================================================================
// SECTION A: EXTERNAL STOREFRONT / INTEGRATION ENDPOINTS (/public/*)
// ============================================================================

// A1. ดึงบัญชีธนาคาร/PromptPay ที่เปิดใช้งานสำหรับหน้า Checkout
router.get('/public/bank-accounts', requireIntegrationKey, async (_req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT id, account_code, account_name, bank_code, account_number,
                   branch_name, account_type, promptpay_id, is_default, color
            FROM bank_accounts
            WHERE status = 'ACTIVE' AND account_type != 'PETTY_CASH'
            ORDER BY is_default DESC, id ASC
        `);

        const accounts = (rows || []).map(acc => ({
            id: acc.id,
            bankCode: acc.bank_code,
            bankName: BANK_NAMES_TH[acc.bank_code] || acc.bank_code,
            accountName: acc.account_name,
            accountNumber: acc.account_number || '',
            branchName: acc.branch_name || '',
            accountType: acc.account_type,
            promptpayId: acc.promptpay_id || '',
            isDefault: Boolean(acc.is_default)
        }));

        res.json({ accounts });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// A2. ดึงแคตตาล็อกชุดกระเช้าทั้งหมดใน MAM สำหรับ Sync ไปยังหน้าร้าน giftoryth
router.get('/public/catalog', requireIntegrationKey, async (_req, res) => {
    try {
        const catalog = await getCatalogForSync();
        res.json({
            total: catalog.length,
            items: catalog
        });
    } catch (err) {
        console.error('Error in GET /public/catalog:', err);
        res.status(500).json({ error: err.message });
    }
});

// A3. ดึงรายการ SKU (ชุดกระเช้า + สินค้าทั่วไป) สำหรับ Dropdown ผูก SKU ในหน้าแอดมินเว็บ
router.get('/public/skus', requireIntegrationKey, async (_req, res) => {
    try {
        await releaseExpiredReservations();
        const giftSets = await db.allAsync(`
            SELECT gs.code as sku, gs.name, gs.theme as category, gs.selling_price as price,
                   COALESCE((SELECT p.quantity_on_hand FROM products p WHERE p.code = gs.code LIMIT 1), 0) as assembled_stock
            FROM gift_sets gs
            WHERE gs.status != 'DELETED'
            ORDER BY gs.code ASC
        `);

        const otherProducts = await db.allAsync(`
            SELECT code as sku, name, category, unit_price as price, quantity_on_hand as assembled_stock
            FROM products
            WHERE type = 'PRODUCT'
              AND code IS NOT NULL AND code != ''
              AND code NOT IN (SELECT code FROM gift_sets WHERE status != 'DELETED')
            ORDER BY code ASC
        `);

        res.json({
            giftSets: giftSets.map(g => ({ ...g, isGiftSet: true, assembled_stock: Number(g.assembled_stock) || 0 })),
            products: otherProducts.map(p => ({ ...p, isGiftSet: false, assembled_stock: Number(p.assembled_stock) || 0 }))
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// A4. เช็กสต็อกพร้อมขายแบบ Batch
router.post('/public/stock-check', requireIntegrationKey, async (req, res) => {
    try {
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        const results = await checkStockBatch(items);
        res.json({ items: results });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// A5. สร้างคำสั่งซื้อใหม่จากหน้าร้าน + จองสต็อกชั่วคราว (รองรับแนบสลิปมาพร้อมกัน)
router.post('/public/orders', requireIntegrationKey, async (req, res) => {
    try {
        const body = req.body || {};
        let slipUrl = body.slip_url || null;

        if (!slipUrl && body.slip_image) {
            slipUrl = await saveBase64Slip(body.slip_image, body.slip_filename || 'slip.jpg');
        }

        const result = await createChannelOrder({
            ...body,
            slip_url: slipUrl
        });

        const affectedSkus = (result.items || []).map(i => i.sku).filter(Boolean);
        if (affectedSkus.length > 0) {
            scheduleStockBroadcast(affectedSkus, `order_created:${result.order.order_number}`);
        }
        scheduleLineOrderNotification(result.order, slipUrl ? 'SLIP_UPLOADED' : 'ORDER_CREATED');

        res.status(201).json({
            success: true,
            order: result.order,
            items: result.items,
            reservationsCount: result.reservations.length
        });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({
            success: false,
            error: err.message,
            code: err.code || undefined,
            details: err.details || undefined
        });
    }
});

// A6. อัปโหลดสลิปโอนเงินเข้ากับคำสั่งซื้อ (รองรับทั้ง multipart/form-data และ JSON base64)
router.post('/public/orders/:orderNumber/slip', requireIntegrationKey, (req, res, next) => {
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('multipart/form-data')) {
        return slipUpload.single('slip')(req, res, err => {
            if (err) return res.status(400).json({ success: false, error: err.message });
            return next();
        });
    }
    return next();
}, async (req, res) => {
    try {
        const orderNumber = String(req.params.orderNumber || '').trim();
        let slipUrl = null;

        if (req.file) {
            const uploaded = await uploadFile({
                buffer: req.file.buffer,
                filename: req.file.originalname || 'slip.jpg',
                mimetype: req.file.mimetype || 'image/jpeg',
                bucket: SLIP_BUCKET,
                prefix: 'channel-slips'
            });
            slipUrl = uploaded.publicUrl;
        } else if (req.body?.image) {
            slipUrl = await saveBase64Slip(req.body.image, req.body.filename || 'slip.jpg');
        } else {
            return res.status(400).json({ success: false, error: 'กรุณาแนบไฟล์รูปภาพสลิปโอนเงิน' });
        }

        const updated = await attachOrderSlip(orderNumber, { slipUrl });
        scheduleLineOrderNotification(updated, 'SLIP_UPLOADED');
        res.json({
            success: true,
            order: updated
        });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ success: false, error: err.message });
    }
});

// A7. เช็กสถานะคำสั่งซื้อตามเลขที่ออเดอร์ (สำหรับลูกค้า)
router.get('/public/orders/:orderNumber', requireIntegrationKey, async (req, res) => {
    try {
        await releaseExpiredReservations();
        const orderNumber = String(req.params.orderNumber || '').trim();
        const row = await db.getAsync('SELECT * FROM channel_orders WHERE order_number = ?', [orderNumber]);
        if (!row) {
            return res.status(404).json({ success: false, error: 'ไม่พบคำสั่งซื้อที่ระบุ' });
        }
        const items = await db.allAsync('SELECT * FROM channel_order_items WHERE order_id = ? ORDER BY id ASC', [row.id]);
        const formatted = formatOrderRow(row);
        res.json({
            success: true,
            order: {
                id: formatted.id,
                order_number: formatted.order_number,
                channel: formatted.channel,
                status: formatted.status,
                payment_status: formatted.payment_status,
                payment_method: formatted.payment_method,
                reserved_until: formatted.reserved_until,
                slip_url: formatted.slip_url,
                slip_uploaded_at: formatted.slip_uploaded_at,
                subtotal: formatted.subtotal,
                discount_amount: formatted.discount_amount,
                shipping_fee: formatted.shipping_fee,
                grand_total: formatted.grand_total,
                delivery_date: formatted.delivery_date,
                delivery_time_slot: formatted.delivery_time_slot,
                tracking_number: formatted.tracking_number,
                delivery_note: formatted.delivery_note,
                cancel_reason: formatted.cancel_reason,
                created_at: formatted.created_at,
                items
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================================================
// SECTION B: INTERNAL MAM DASHBOARD ENDPOINTS (ต้องเข้าสู่ระบบ)
// ============================================================================
router.use(requireAuth);

// B1. สรุปตัวเลข KPI ออเดอร์ออนไลน์
router.get('/summary', async (_req, res) => {
    try {
        await releaseExpiredReservations();
        const rows = await db.allAsync(`
            SELECT status, COUNT(*) as cnt, COALESCE(SUM(grand_total), 0) as total_amt
            FROM channel_orders
            GROUP BY status
        `);

        const counts = {
            total: 0,
            PENDING_PAYMENT: 0,
            SLIP_UPLOADED: 0,
            PAID: 0,
            PREPARING: 0,
            SHIPPED: 0,
            COMPLETED: 0,
            CANCELLED: 0,
            EXPIRED: 0
        };
        let paidRevenue = 0;
        let pendingVerifyAmount = 0;

        for (const r of rows) {
            const c = Number(r.cnt) || 0;
            const amt = Number(r.total_amt) || 0;
            counts.total += c;
            if (counts[r.status] !== undefined) counts[r.status] = c;
            if (['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED'].includes(r.status)) {
                paidRevenue += amt;
            }
            if (r.status === 'SLIP_UPLOADED') {
                pendingVerifyAmount += amt;
            }
        }

        const channelRows = await db.allAsync(`
            SELECT channel, COUNT(*) as cnt
            FROM channel_orders
            GROUP BY channel
        `);
        const byChannel = {
            ALL: counts.total,
            WEB: 0,
            LINE: 0,
            SHOPEE: 0,
            LAZADA: 0,
            MANUAL: 0
        };
        for (const cr of channelRows) {
            const key = String(cr.channel || '').toUpperCase();
            if (byChannel[key] !== undefined) byChannel[key] = Number(cr.cnt) || 0;
        }

        const gsRow = await db.getAsync("SELECT COUNT(*) as cnt FROM gift_sets WHERE status != 'DELETED'");
        const resRow = await db.getAsync(`
            SELECT COUNT(*) as cnt, COALESCE(SUM(sr.qty), 0) as total_qty
            FROM stock_reservations sr
            JOIN channel_orders co ON sr.order_id = co.id
            WHERE sr.status = 'ACTIVE' AND co.status IN ('PENDING_PAYMENT', 'SLIP_UPLOADED')
        `);
        const bankRow = await db.getAsync("SELECT COUNT(*) as cnt FROM bank_accounts WHERE status = 'ACTIVE' AND account_type != 'PETTY_CASH'");

        res.json({
            counts,
            byChannel,
            paidRevenue,
            pendingVerifyAmount,
            integration: {
                apiKeyConfigured: Boolean(String(process.env.MAM_INTEGRATION_API_KEY || '').trim()),
                giftSetsCount: Number(gsRow?.cnt) || 0,
                activeReservationsCount: Number(resRow?.cnt) || 0,
                activeReservedQty: Number(resRow?.total_qty) || 0,
                activeBankAccountsCount: Number(bankRow?.cnt) || 0
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// B2. ดึงรายการออเดอร์ออนไลน์ทั้งหมด (พร้อม Filter Channel, Status, Search)
router.get('/', async (req, res) => {
    try {
        await releaseExpiredReservations();
        const { channel, status, search, limit } = req.query;

        let sql = `
            SELECT co.*,
                   (SELECT COUNT(*) FROM channel_order_items WHERE order_id = co.id) as item_count,
                   (SELECT COALESCE(SUM(quantity), 0) FROM channel_order_items WHERE order_id = co.id) as total_qty,
                   (SELECT d.doc_number FROM documents d WHERE d.id = co.linked_document_id LIMIT 1) as linked_doc_number,
                   (SELECT d.doc_type FROM documents d WHERE d.id = co.linked_document_id LIMIT 1) as linked_doc_type
            FROM channel_orders co
            WHERE 1=1
        `;
        const params = [];

        if (channel && channel !== 'ALL') {
            sql += ' AND co.channel = ?';
            params.push(String(channel).toUpperCase());
        }
        if (status && status !== 'ALL') {
            sql += ' AND co.status = ?';
            params.push(String(status).toUpperCase());
        }
        if (search && String(search).trim()) {
            const q = `%${String(search).trim()}%`;
            sql += ' AND (co.order_number LIKE ? OR co.customer_name LIKE ? OR co.recipient_name LIKE ? OR co.customer_phone LIKE ? OR co.customer_email LIKE ? OR co.tracking_number LIKE ? OR co.external_order_id LIKE ?)';
            params.push(q, q, q, q, q, q, q);
        }

        sql += ' ORDER BY co.id DESC';
        const maxRows = Math.min(200, Math.max(1, parseInt(limit, 10) || 100));
        sql += ` LIMIT ${maxRows}`;

        const rows = await db.allAsync(sql, params);
        res.json(rows.map(r => ({
            ...formatOrderRow(r),
            item_count: Number(r.item_count) || 0,
            total_qty: Number(r.total_qty) || 0,
            linked_doc_number: r.linked_doc_number || null,
            linked_doc_type: r.linked_doc_type || null
        })));
    } catch (err) {
        console.error('Error listing channel orders:', err);
        res.status(500).json({ error: err.message });
    }
});

// B3. ดึงรายละเอียดออเดอร์ฉบับเต็ม (พร้อมรายการสินค้า + รายการจองสต็อก + ข้อมูลเอกสารที่ผูกไว้)
router.get('/:id', async (req, res) => {
    try {
        await releaseExpiredReservations();
        const idOrNum = String(req.params.id || '').trim();
        const isNumeric = /^\d+$/.test(idOrNum);
        const row = await db.getAsync(
            isNumeric ? 'SELECT * FROM channel_orders WHERE id = ?' : 'SELECT * FROM channel_orders WHERE order_number = ?',
            [isNumeric ? Number(idOrNum) : idOrNum]
        );
        if (!row) return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อที่ระบุ' });

        const items = await db.allAsync('SELECT * FROM channel_order_items WHERE order_id = ? ORDER BY id ASC', [row.id]);
        const reservations = await db.allAsync(`
            SELECT sr.*, p.name as product_name, p.code as product_code, p.quantity_on_hand as current_stock, p.unit
            FROM stock_reservations sr
            LEFT JOIN products p ON sr.product_id = p.id
            WHERE sr.order_id = ?
            ORDER BY sr.id ASC
        `, [row.id]);

        let linkedDocument = null;
        if (row.linked_document_id) {
            linkedDocument = await db.getAsync(
                'SELECT id, doc_type, doc_number, status, grand_total, issue_date FROM documents WHERE id = ?',
                [row.linked_document_id]
            );
        }

        let linkedBankTransaction = null;
        if (row.linked_bank_tx_id) {
            linkedBankTransaction = await db.getAsync(`
                SELECT bt.id, bt.account_id, bt.transaction_date, bt.transaction_time,
                       bt.type, bt.amount, bt.balance_after, bt.is_reconciled, bt.description,
                       ba.bank_code, ba.account_name, ba.account_number
                FROM bank_transactions bt
                LEFT JOIN bank_accounts ba ON bt.account_id = ba.id
                WHERE bt.id = ?
            `, [row.linked_bank_tx_id]);
        }

        res.json({
            order: formatOrderRow(row),
            items: items.map(it => {
                let deductionPlan = null;
                try { deductionPlan = JSON.parse(it.deduction_plan_json || 'null'); } catch (_) {}
                return {
                    ...it,
                    quantity: Number(it.quantity) || 0,
                    unit_price: Number(it.unit_price) || 0,
                    total_price: Number(it.total_price) || 0,
                    deduction_plan: deductionPlan
                };
            }),
            reservations: reservations.map(r => ({
                ...r,
                qty: Number(r.qty) || 0,
                current_stock: Number(r.current_stock) || 0
            })),
            linkedDocument,
            linkedBankTransaction
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// B4. แอดมินกดยืนยันรับชำระเงิน -> ตัดสต็อกจริง + ลงบัญชีธนาคาร + สร้างเอกสารขาย (ADMIN / ACCOUNTANT เท่านั้น)
router.post('/:id/confirm-payment', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const orderId = parseInt(req.params.id, 10);
        const { bank_account_id, create_document } = req.body || {};
        const actorName = req.user?.name || req.user?.username || 'Admin';
        const result = await confirmOrderPayment(orderId, {
            bankAccountId: bank_account_id ? Number(bank_account_id) : null,
            verifiedBy: actorName,
            createDocument: create_document !== false
        });
        const orderItems = await db.allAsync('SELECT sku FROM channel_order_items WHERE order_id = ?', [orderId]);
        scheduleStockBroadcast(orderItems.map(i => i.sku).filter(Boolean), `payment_confirmed:${result.order.order_number}`);
        scheduleLineOrderNotification(result.order, 'PAYMENT_CONFIRMED');
        res.json({
            success: true,
            message: 'ยืนยันรับชำระเงิน ตัดสต็อก และบันทึกเอกสารเรียบร้อยแล้ว',
            ...result
        });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ success: false, error: err.message });
    }
});

// B5. แอดมินปฏิเสธสลิปโอนเงิน (ADMIN / ACCOUNTANT เท่านั้น)
router.post('/:id/reject-slip', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const orderId = parseInt(req.params.id, 10);
        const { reason } = req.body || {};
        const actorName = req.user?.name || req.user?.username || 'Admin';
        const order = await rejectOrderSlip(orderId, {
            reason: reason || 'สลิปไม่ถูกต้องหรือไม่ชัดเจน กรุณาอัปโหลดใหม่',
            verifiedBy: actorName
        });
        scheduleLineOrderNotification(order, 'SLIP_REJECTED');
        res.json({
            success: true,
            message: 'ปฏิเสธสลิปและแจ้งสถานะรอชำระใหม่เรียบร้อยแล้ว',
            order
        });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ success: false, error: err.message });
    }
});

// B6. ยกเลิกออเดอร์และคืนสต็อก (ADMIN / ACCOUNTANT เท่านั้น)
router.post('/:id/cancel', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const orderId = parseInt(req.params.id, 10);
        const {
            reason,
            restock_if_paid,
            cancel_linked_document = true,
            reverse_bank_transaction = true
        } = req.body || {};
        const actorName = req.user?.name || req.user?.username || 'Admin';
        const result = await cancelOrderAndReleaseStock(orderId, {
            reason: reason || 'ยกเลิกโดยผู้ดูแลระบบ',
            userName: actorName,
            restockIfPaid: Boolean(restock_if_paid),
            cancelLinkedDocument: cancel_linked_document !== false,
            reverseBankTransaction: reverse_bank_transaction !== false
        });
        const orderItems = await db.allAsync('SELECT sku FROM channel_order_items WHERE order_id = ?', [orderId]);
        scheduleStockBroadcast(orderItems.map(i => i.sku).filter(Boolean), `order_cancelled:${result.order.order_number}`);
        scheduleLineOrderNotification(result.order, 'ORDER_CANCELLED');
        res.json({
            success: true,
            message: 'ยกเลิกคำสั่งซื้อและคืนสต็อกเรียบร้อยแล้ว',
            ...result
        });
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ success: false, error: err.message });
    }
});

// B7. อัปเดตสถานะจัดเตรียม / จัดส่ง / เลขพัสดุ
router.patch('/:id/fulfillment', async (req, res) => {
    try {
        const orderId = parseInt(req.params.id, 10);
        const { status, tracking_number, delivery_note } = req.body || {};
        const allowed = new Set(['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED']);

        const order = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
        if (!order) return res.status(404).json({ error: 'ไม่พบคำสั่งซื้อที่ระบุ' });

        if (!allowed.has(order.status)) {
            return res.status(400).json({
                error: `ไม่สามารถอัปเดตสถานะจัดส่งได้ เนื่องจากออเดอร์อยู่ในสถานะ "${order.status}" (ต้องยืนยันรับชำระเงินก่อน)`
            });
        }

        const nextStatus = status ? String(status).toUpperCase() : order.status;
        if (!allowed.has(nextStatus)) {
            return res.status(400).json({ error: 'สถานะจัดส่งไม่ถูกต้อง (รองรับเฉพาะ PAID, PREPARING, SHIPPED, COMPLETED)' });
        }

        await db.runAsync(`
            UPDATE channel_orders
            SET status = ?,
                tracking_number = COALESCE(?, tracking_number),
                delivery_note = COALESCE(?, delivery_note),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [
            nextStatus,
            tracking_number !== undefined ? String(tracking_number).trim() : null,
            delivery_note !== undefined ? String(delivery_note).trim() : null,
            orderId
        ]);

        const updated = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
        const formatted = formatOrderRow(updated);
        if (nextStatus === 'SHIPPED') {
            scheduleLineOrderNotification(formatted, 'SHIPPED');
        }
        res.json({
            success: true,
            message: 'อัปเดตสถานะจัดส่งเรียบร้อยแล้ว',
            order: formatted
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
