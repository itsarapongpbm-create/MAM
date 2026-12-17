/**
 * Omnichannel Stock, Reservation & Order Service (ERP Grade)
 * ศูนย์กลางจัดการสต็อก การจองชั่วคราว การตัดสต็อกจริง (สำเร็จรูป / สูตร BOM / Pre-order)
 * และการบันทึกเอกสาร/บัญชีอัตโนมัติ สำหรับออเดอร์จากทุกช่องทาง (WEB / LINE / SHOPEE)
 */

const db = require('../config/db');
const { getNextDocNumber } = require('../models/sequences');
const { recordStatusLog } = require('./audit.service');

const VALID_STOCK_MODES = new Set(['ASSEMBLED_ONLY', 'ASSEMBLED_PLUS_BOM', 'PREORDER']);
const DEFAULT_RESERVE_MINUTES = 60;

function normalizeStockMode(mode, fallback = 'PREORDER') {
    const upper = String(mode || '').trim().toUpperCase();
    return VALID_STOCK_MODES.has(upper) ? upper : fallback;
}

function normalizeChannel(channel) {
    const upper = String(channel || 'WEB').trim().toUpperCase();
    if (['WEB', 'LINE', 'SHOPEE', 'LAZADA', 'MANUAL'].includes(upper)) return upper;
    return 'WEB';
}

function channelPrefix(channel) {
    switch (channel) {
        case 'WEB': return 'WEB';
        case 'LINE': return 'LINE';
        case 'SHOPEE': return 'SHP';
        case 'LAZADA': return 'LZD';
        default: return 'ORD';
    }
}

function todayYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function nowTimeHm() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * ปล่อยสต็อกที่หมดเวลาจองอัตโนมัติ (เฉพาะออเดอร์ที่ยัง PENDING_PAYMENT และยังไม่แนบสลิป)
 */
async function releaseExpiredReservations() {
    const nowIso = new Date().toISOString();
    const expiredOrders = await db.allAsync(`
        SELECT id, order_number
        FROM channel_orders
        WHERE status = 'PENDING_PAYMENT'
          AND reserved_until IS NOT NULL
          AND reserved_until <= ?
    `, [nowIso]);

    if (!expiredOrders || expiredOrders.length === 0) {
        return { expiredCount: 0, affectedSkus: [] };
    }

    const skuSet = new Set();
    for (const ord of expiredOrders) {
        const orderItems = await db.allAsync(
            'SELECT sku FROM channel_order_items WHERE order_id = ? AND sku IS NOT NULL',
            [ord.id]
        );
        for (const it of orderItems || []) {
            if (it.sku) skuSet.add(String(it.sku).trim().toUpperCase());
        }

        await db.runAsync(`
            UPDATE stock_reservations
            SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP
            WHERE order_id = ? AND status = 'ACTIVE'
        `, [ord.id]);

        await db.runAsync(`
            UPDATE channel_orders
            SET status = 'EXPIRED',
                cancel_reason = COALESCE(cancel_reason, 'หมดเวลาชำระเงินอัตโนมัติ (เกินกำหนดจองสต็อก)'),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'PENDING_PAYMENT'
        `, [ord.id]);
    }

    return { expiredCount: expiredOrders.length, affectedSkus: Array.from(skuSet) };
}

/**
 * รวมยอดจองที่ยัง Active อยู่ของ product_id ที่ระบุ
 */
async function getActiveReservedByProductIds(productIds) {
    const result = new Map();
    const cleanIds = Array.from(new Set((productIds || []).map(Number).filter(n => Number.isFinite(n) && n > 0)));
    if (cleanIds.length === 0) return result;

    const placeholders = cleanIds.map(() => '?').join(',');
    const rows = await db.allAsync(`
        SELECT sr.product_id, COALESCE(SUM(sr.qty), 0) as reserved_qty
        FROM stock_reservations sr
        JOIN channel_orders co ON sr.order_id = co.id
        WHERE sr.status = 'ACTIVE'
          AND co.status IN ('PENDING_PAYMENT', 'SLIP_UPLOADED')
          AND sr.product_id IN (${placeholders})
        GROUP BY sr.product_id
    `, cleanIds);

    for (const row of rows) {
        result.set(Number(row.product_id), Number(row.reserved_qty) || 0);
    }
    return result;
}

/**
 * คำนวณสต็อกพร้อมขายของ SKU เดียว ตาม stockMode
 */
async function computeSkuAvailabilityInternal(sku, stockMode = 'ASSEMBLED_PLUS_BOM') {
    const cleanSku = String(sku || '').trim();
    const mode = normalizeStockMode(stockMode, 'PREORDER');

    if (!cleanSku) {
        return {
            sku: '',
            found: false,
            productId: null,
            giftSetId: null,
            productName: null,
            unitPrice: null,
            stockMode: mode,
            assembledOnHand: 0,
            assembledReserved: 0,
            assembledAvailable: 0,
            bomBuildable: 0,
            totalAvailable: 0,
            availableQty: mode === 'PREORDER' ? null : 0,
            isUnlimited: mode === 'PREORDER',
            canOrder: mode === 'PREORDER',
            bomRequirements: []
        };
    }

    const product = await db.getAsync(
        'SELECT id, code, name, unit_price, cost_price, quantity_on_hand FROM products WHERE code = ? LIMIT 1',
        [cleanSku]
    );
    const giftSet = await db.getAsync(
        "SELECT id, code, name, selling_price, cost_price, status FROM gift_sets WHERE code = ? AND status != 'DELETED' LIMIT 1",
        [cleanSku]
    );

    let bomItems = [];
    if (giftSet) {
        bomItems = await db.allAsync(`
            SELECT gsi.product_id, gsi.item_name, gsi.quantity,
                   p.code as product_code, p.name as product_real_name,
                   p.quantity_on_hand as raw_stock, p.cost_price as raw_cost
            FROM gift_set_items gsi
            LEFT JOIN products p ON gsi.product_id = p.id
            WHERE gsi.gift_set_id = ?
        `, [giftSet.id]);
    }

    const trackedIds = [];
    if (product && product.id) trackedIds.push(product.id);
    for (const b of bomItems) {
        if (b.product_id) trackedIds.push(b.product_id);
    }

    const reservedMap = await getActiveReservedByProductIds(trackedIds);

    const assembledOnHand = product ? Math.max(0, Number(product.quantity_on_hand) || 0) : 0;
    const assembledReserved = product ? (reservedMap.get(Number(product.id)) || 0) : 0;
    const assembledAvailable = Math.max(0, Math.floor(assembledOnHand - assembledReserved));

    // รวมยอดวัตถุดิบ BOM ตาม product_id (ป้องกันกรณีรหัสวัตถุดิบเดียวกันซ้ำหลายบรรทัด)
    const bomByProductId = new Map();
    for (const item of bomItems) {
        if (!item.product_id) continue;
        const pid = Number(item.product_id);
        const qtyPerSet = Math.max(0, Number(item.quantity) || 0);
        if (qtyPerSet <= 0) continue;
        const prev = bomByProductId.get(pid);
        if (prev) {
            prev.qtyPerSet += qtyPerSet;
        } else {
            const rawOnHand = Math.max(0, Number(item.raw_stock) || 0);
            const rawReserved = reservedMap.get(pid) || 0;
            bomByProductId.set(pid, {
                productId: pid,
                sku: item.product_code || '',
                name: item.product_real_name || item.item_name,
                qtyPerSet,
                rawOnHand,
                rawReserved,
                rawAvailable: Math.max(0, rawOnHand - rawReserved),
                unitCost: Number(item.raw_cost) || 0
            });
        }
    }

    const bomRequirements = Array.from(bomByProductId.values());
    let bomBuildable = 0;
    if (bomRequirements.length > 0) {
        let minPossible = Infinity;
        for (const req of bomRequirements) {
            const possible = Math.floor(req.rawAvailable / req.qtyPerSet);
            if (possible < minPossible) minPossible = possible;
        }
        bomBuildable = Number.isFinite(minPossible) ? Math.max(0, minPossible) : 0;
    }

    const totalAvailable = assembledAvailable + bomBuildable;
    let availableQty = null;
    let isUnlimited = false;
    let canOrder = false;

    if (mode === 'PREORDER') {
        availableQty = null;
        isUnlimited = true;
        canOrder = true;
    } else if (mode === 'ASSEMBLED_ONLY') {
        availableQty = assembledAvailable;
        canOrder = assembledAvailable > 0;
    } else {
        // ASSEMBLED_PLUS_BOM
        availableQty = totalAvailable;
        canOrder = totalAvailable > 0;
    }

    return {
        sku: cleanSku,
        found: Boolean(product || giftSet),
        productId: product ? Number(product.id) : null,
        giftSetId: giftSet ? Number(giftSet.id) : null,
        productName: (giftSet && giftSet.name) || (product && product.name) || null,
        unitPrice: (giftSet && Number(giftSet.selling_price)) || (product && Number(product.unit_price)) || null,
        stockMode: mode,
        assembledOnHand,
        assembledReserved,
        assembledAvailable,
        bomBuildable,
        totalAvailable,
        availableQty,
        isUnlimited,
        canOrder,
        bomRequirements
    };
}

/**
 * เช็กสต็อกพร้อมขายแบบ Batch สำหรับหน้าร้าน / ตะกร้า / Checkout
 */
async function checkStockBatch(items = []) {
    await releaseExpiredReservations();
    const results = [];
    for (const item of items) {
        const sku = String(item.sku || '').trim();
        const mode = normalizeStockMode(item.stockMode || item.stock_mode, 'PREORDER');
        const info = await computeSkuAvailabilityInternal(sku, mode);
        results.push({
            id: item.id || sku,
            sku: info.sku,
            found: info.found,
            productName: info.productName,
            unitPrice: info.unitPrice,
            stockMode: info.stockMode,
            assembledAvailable: info.assembledAvailable,
            bomBuildable: info.bomBuildable,
            totalAvailable: info.totalAvailable,
            availableQty: info.availableQty,
            isUnlimited: info.isUnlimited,
            canOrder: info.canOrder
        });
    }
    return results;
}

/**
 * ดึงข้อมูลชุดกระเช้าทั้งหมดใน MAM สำหรับ Sync ไปยังหน้าร้าน giftoryth-admin
 */
async function getCatalogForSync() {
    await releaseExpiredReservations();

    const giftSets = await db.allAsync(`
        SELECT id, code, name, theme, selling_price, cost_price, packaging_desc, ribbon_desc, image_url, status, updated_at
        FROM gift_sets
        WHERE status != 'DELETED'
        ORDER BY code ASC, id ASC
    `);

    const allBom = await db.allAsync(`
        SELECT gsi.gift_set_id, gsi.product_id, gsi.item_name, gsi.quantity,
               p.code as product_code, p.name as product_real_name, p.unit as product_unit
        FROM gift_set_items gsi
        LEFT JOIN products p ON gsi.product_id = p.id
        ORDER BY gsi.gift_set_id ASC, gsi.id ASC
    `);

    const bomBySetId = new Map();
    for (const row of allBom) {
        const list = bomBySetId.get(row.gift_set_id) || [];
        list.push(row);
        bomBySetId.set(row.gift_set_id, list);
    }

    const catalog = [];
    for (const gs of giftSets) {
        const bom = bomBySetId.get(gs.id) || [];
        const stockInfo = await computeSkuAvailabilityInternal(gs.code, 'ASSEMBLED_PLUS_BOM');

        const detailLines = [];
        for (const item of bom) {
            const label = (item.product_real_name || item.item_name || '').trim();
            if (!label) continue;
            const qty = Number(item.quantity) || 1;
            const unit = item.product_unit || 'ชิ้น';
            detailLines.push(qty > 1 ? `${label} (${qty} ${unit})` : label);
        }
        if (gs.packaging_desc && gs.packaging_desc.trim()) {
            detailLines.push(`บรรจุภัณฑ์: ${gs.packaging_desc.trim()}`);
        }
        if (gs.ribbon_desc && gs.ribbon_desc.trim()) {
            detailLines.push(`การตกแต่ง: ${gs.ribbon_desc.trim()}`);
        }

        catalog.push({
            id: gs.id,
            sku: gs.code,
            name: gs.name,
            theme: gs.theme || 'Gift Baskets',
            sellingPrice: Math.round(Number(gs.selling_price) || 0),
            costPrice: Number(gs.cost_price) || 0,
            packagingDesc: gs.packaging_desc || '',
            ribbonDesc: gs.ribbon_desc || '',
            imageUrl: gs.image_url || '',
            status: gs.status || 'ACTIVE',
            details: detailLines.join('\n'),
            bomCount: bom.length,
            assembledAvailable: stockInfo.assembledAvailable,
            bomBuildable: stockInfo.bomBuildable,
            totalAvailable: stockInfo.totalAvailable,
            updatedAt: gs.updated_at
        });
    }

    return catalog;
}

/**
 * สร้างเลขที่ออเดอร์ช่องทางออนไลน์แบบ Concurrency-Safe (เช่น WEB-202612-0001)
 */
async function generateChannelOrderNumber(channel) {
    const prefix = channelPrefix(channel);
    const now = new Date();
    const period = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const seqType = `CH_${prefix}`;

    await db.runAsync(`
        INSERT INTO document_sequences (company_id, doc_type, period, last_no)
        VALUES (1, ?, ?, 1)
        ON CONFLICT(company_id, doc_type, period)
        DO UPDATE SET last_no = document_sequences.last_no + 1, updated_at = CURRENT_TIMESTAMP
    `, [seqType, period]);

    const row = await db.getAsync(
        'SELECT last_no FROM document_sequences WHERE company_id = 1 AND doc_type = ? AND period = ?',
        [seqType, period]
    );

    const seq = row ? Number(row.last_no) : 1;
    return `${prefix}-${period}-${String(seq).padStart(4, '0')}`;
}

/**
 * สร้างคำสั่งซื้อออนไลน์ + จองสต็อกชั่วคราวแบบ Atomic Transaction
 */
async function createChannelOrder(payload) {
    const channel = normalizeChannel(payload.channel || 'WEB');
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (items.length === 0) {
        const err = new Error('กรุณาระบุรายการสินค้าอย่างน้อย 1 รายการ');
        err.statusCode = 400;
        throw err;
    }

    const customerName = String(payload.customer_name || payload.customerName || '').trim();
    if (!customerName) {
        const err = new Error('กรุณาระบุชื่อผู้สั่งซื้อ');
        err.statusCode = 400;
        throw err;
    }

    const reserveMinutes = Math.max(10, Math.min(1440, Number(payload.reserve_minutes) || DEFAULT_RESERVE_MINUTES));

    return db.withTransaction(async () => {
        await releaseExpiredReservations();

        const nowIso = new Date().toISOString();
        const reservedUntil = new Date(Date.now() + reserveMinutes * 60000).toISOString();
        const orderNumber = await generateChannelOrderNumber(channel);

        const hasSlip = Boolean(payload.slip_url);
        const initialStatus = hasSlip ? 'SLIP_UPLOADED' : 'PENDING_PAYMENT';
        const initialPaymentStatus = hasSlip ? 'VERIFYING' : 'UNPAID';

        const computedSubtotal = items.reduce((sum, it) => {
            const q = Math.max(1, Math.floor(Number(it.quantity) || 1));
            const p = Math.max(0, Number(it.unit_price) || 0);
            return sum + (p * q);
        }, 0);
        const rawSubtotal = Number(payload.subtotal);
        const subtotal = Number.isFinite(rawSubtotal) && rawSubtotal > 0 ? Number(rawSubtotal.toFixed(2)) : Number(computedSubtotal.toFixed(2));
        const discountAmount = Math.max(0, Number(payload.discount_amount) || 0);
        const shippingFee = Math.max(0, Number(payload.shipping_fee) || 0);
        const rawGrandTotal = payload.grand_total !== undefined ? Number(payload.grand_total) : NaN;
        const grandTotal = Number.isFinite(rawGrandTotal) && rawGrandTotal >= 0
            ? Number(rawGrandTotal.toFixed(2))
            : Number(Math.max(0, subtotal - discountAmount + shippingFee).toFixed(2));

        // 1. บันทึกหัวออเดอร์ก่อนเพื่อให้ได้ order_id สำหรับผูก stock_reservations
        const orderInsert = await db.runAsync(`
            INSERT INTO channel_orders (
                company_id, order_number, channel, external_order_id,
                status, payment_method, payment_provider, payment_status,
                slip_url, slip_uploaded_at, reserved_until,
                customer_name, customer_phone, customer_email,
                delivery_method, recipient_name, recipient_phone,
                shipping_address, pinned_lat, pinned_lng,
                delivery_date, delivery_time_slot, delivery_instructions,
                greeting_card_json, need_tax_invoice, tax_invoice_json,
                coupon_code, subtotal, discount_amount, shipping_fee, grand_total, line_user_id
            ) VALUES (
                1, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?, ?, ?
            )
        `, [
            orderNumber,
            channel,
            payload.external_order_id || null,
            initialStatus,
            payload.payment_method || 'PROMPTPAY_MANUAL',
            payload.payment_provider || 'MANUAL_TRANSFER',
            initialPaymentStatus,
            payload.slip_url || null,
            hasSlip ? nowIso : null,
            reservedUntil,
            customerName,
            payload.customer_phone || null,
            payload.customer_email || null,
            payload.delivery_method || 'delivery',
            payload.recipient_name || customerName,
            payload.recipient_phone || payload.customer_phone || null,
            payload.shipping_address || '',
            payload.pinned_lat !== undefined && payload.pinned_lat !== null ? Number(payload.pinned_lat) : null,
            payload.pinned_lng !== undefined && payload.pinned_lng !== null ? Number(payload.pinned_lng) : null,
            payload.delivery_date || null,
            payload.delivery_time_slot || null,
            payload.delivery_instructions || null,
            payload.greeting_card ? JSON.stringify(payload.greeting_card) : null,
            payload.need_tax_invoice ? 1 : 0,
            payload.tax_invoice ? JSON.stringify(payload.tax_invoice) : null,
            payload.coupon_code || null,
            subtotal,
            discountAmount,
            shippingFee,
            grandTotal,
            payload.line_user_id || null
        ]);

        const orderId = orderInsert.lastID;
        const createdItems = [];
        const createdReservations = [];

        // 2. ตรวจสอบสต็อกและจองทีละรายการ (ลำดับถัดไปจะเห็นยอดจองของรายการก่อนหน้าใน transaction เดียวกันทันที)
        for (const rawItem of items) {
            const qty = Math.max(1, Math.floor(Number(rawItem.quantity) || 1));
            const unitPrice = Math.max(0, Number(rawItem.unit_price) || 0);
            const sku = String(rawItem.sku || '').trim();
            const stockMode = normalizeStockMode(rawItem.stock_mode || rawItem.stockMode, 'PREORDER');
            const productName = String(rawItem.product_name || rawItem.title || sku || 'สินค้า').trim();
            const externalProductId = rawItem.external_product_id || rawItem.id || null;

            const deductionPlan = {
                mode: stockMode,
                sku: sku || null,
                assembledQty: 0,
                bomSetsQty: 0,
                bomMaterials: []
            };

            if (stockMode !== 'PREORDER') {
                if (!sku) {
                    const err = new Error(`สินค้า "${productName}" ยังไม่ได้ผูก MAM SKU สำหรับโหมด ${stockMode}`);
                    err.statusCode = 400;
                    err.code = 'MISSING_SKU';
                    throw err;
                }

                const avail = await computeSkuAvailabilityInternal(sku, stockMode);
                if (!avail.found) {
                    const err = new Error(`ไม่พบรหัสสินค้า "${sku}" (${productName}) ในระบบสต็อกหลังบ้าน MAM`);
                    err.statusCode = 400;
                    err.code = 'SKU_NOT_FOUND';
                    throw err;
                }

                if (stockMode === 'ASSEMBLED_ONLY') {
                    if (avail.assembledAvailable < qty) {
                        const err = new Error(
                            `สินค้า "${productName}" สต๊อกสำเร็จรูปไม่เพียงพอ (ต้องการ ${qty} ชุด แต่พร้อมส่ง ${avail.assembledAvailable} ชุด)`
                        );
                        err.statusCode = 409;
                        err.code = 'INSUFFICIENT_STOCK';
                        err.details = { sku, productName, requested: qty, available: avail.assembledAvailable };
                        throw err;
                    }
                    deductionPlan.assembledQty = qty;
                    if (avail.productId) {
                        const resIns = await db.runAsync(`
                            INSERT INTO stock_reservations (order_id, product_id, sku, qty, reservation_type, status, expires_at)
                            VALUES (?, ?, ?, ?, 'ASSEMBLED', 'ACTIVE', ?)
                        `, [orderId, avail.productId, sku, qty, reservedUntil]);
                        createdReservations.push({ id: resIns.lastID, product_id: avail.productId, sku, qty, reservation_type: 'ASSEMBLED' });
                    }
                } else if (stockMode === 'ASSEMBLED_PLUS_BOM') {
                    if (avail.totalAvailable < qty) {
                        const err = new Error(
                            `สินค้า "${productName}" สต๊อกไม่เพียงพอ (ต้องการ ${qty} ชุด แต่พร้อมจัด ${avail.totalAvailable} ชุด)`
                        );
                        err.statusCode = 409;
                        err.code = 'INSUFFICIENT_STOCK';
                        err.details = { sku, productName, requested: qty, available: avail.totalAvailable };
                        throw err;
                    }

                    const useAssembled = Math.min(avail.assembledAvailable, qty);
                    const useBomSets = qty - useAssembled;
                    deductionPlan.assembledQty = useAssembled;
                    deductionPlan.bomSetsQty = useBomSets;

                    if (useAssembled > 0 && avail.productId) {
                        const resIns = await db.runAsync(`
                            INSERT INTO stock_reservations (order_id, product_id, sku, qty, reservation_type, status, expires_at)
                            VALUES (?, ?, ?, ?, 'ASSEMBLED', 'ACTIVE', ?)
                        `, [orderId, avail.productId, sku, useAssembled, reservedUntil]);
                        createdReservations.push({ id: resIns.lastID, product_id: avail.productId, sku, qty: useAssembled, reservation_type: 'ASSEMBLED' });
                    }

                    if (useBomSets > 0) {
                        for (const mat of avail.bomRequirements) {
                            const reqRawQty = mat.qtyPerSet * useBomSets;
                            if (reqRawQty <= 0) continue;
                            const resIns = await db.runAsync(`
                                INSERT INTO stock_reservations (order_id, product_id, sku, qty, reservation_type, status, expires_at)
                                VALUES (?, ?, ?, ?, 'BOM_RAW', 'ACTIVE', ?)
                            `, [orderId, mat.productId, mat.sku || sku, reqRawQty, reservedUntil]);
                            deductionPlan.bomMaterials.push({
                                productId: mat.productId,
                                sku: mat.sku,
                                name: mat.name,
                                qty: reqRawQty
                            });
                            createdReservations.push({ id: resIns.lastID, product_id: mat.productId, sku: mat.sku, qty: reqRawQty, reservation_type: 'BOM_RAW' });
                        }
                    }
                }
            }

            const itemIns = await db.runAsync(`
                INSERT INTO channel_order_items (
                    order_id, sku, external_product_id, product_name, stock_mode,
                    quantity, unit_price, total_price, deduction_plan_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                orderId,
                sku || null,
                externalProductId,
                productName,
                stockMode,
                qty,
                unitPrice,
                unitPrice * qty,
                JSON.stringify(deductionPlan)
            ]);

            createdItems.push({
                id: itemIns.lastID,
                sku: sku || null,
                product_name: productName,
                stock_mode: stockMode,
                quantity: qty,
                unit_price: unitPrice,
                total_price: unitPrice * qty,
                deduction_plan: deductionPlan
            });
        }

        const orderRow = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
        return {
            order: formatOrderRow(orderRow),
            items: createdItems,
            reservations: createdReservations
        };
    });
}

/**
 * แนบสลิปโอนเงินเข้ากับคำสั่งซื้อ (เปลี่ยนสถานะเป็น SLIP_UPLOADED และหยุดนับเวลาหมดอายุ)
 */
async function attachOrderSlip(orderNumber, { slipUrl }) {
    await releaseExpiredReservations();
    const order = await db.getAsync('SELECT * FROM channel_orders WHERE order_number = ?', [orderNumber]);
    if (!order) {
        const err = new Error(`ไม่พบคำสั่งซื้อหมายเลข ${orderNumber}`);
        err.statusCode = 404;
        throw err;
    }

    if (['CANCELLED', 'EXPIRED'].includes(order.status)) {
        const err = new Error('คำสั่งซื้อนี้ถูกยกเลิกหรือหมดเวลาชำระเงินแล้ว กรุณาทำรายการสั่งซื้อใหม่');
        err.statusCode = 400;
        throw err;
    }
    if (['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED'].includes(order.status)) {
        const err = new Error('คำสั่งซื้อนี้ได้รับการยืนยันชำระเงินเรียบร้อยแล้ว');
        err.statusCode = 400;
        throw err;
    }

    const nowIso = new Date().toISOString();
    await db.runAsync(`
        UPDATE channel_orders
        SET slip_url = ?,
            slip_uploaded_at = ?,
            status = 'SLIP_UPLOADED',
            payment_status = 'VERIFYING',
            cancel_reason = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [slipUrl, nowIso, order.id]);

    const updated = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [order.id]);
    return formatOrderRow(updated);
}

/**
 * แอดมินยืนยันการรับชำระเงิน (หรือรับ Webhook จาก Payment Gateway ในอนาคต):
 * 1. ตัดสต็อกจริงจาก products + บันทึก stock_movements
 * 2. เปลี่ยน stock_reservations เป็น COMMITTED
 * 3. บันทึกเงินเข้า bank_transactions + อัปเดตยอดคงเหลือ bank_accounts
 * 4. สร้างเอกสารขายใน documents (TAX_INVOICE หรือ CASH_SALE) + document_items + document_payments
 */
async function confirmOrderPayment(orderId, { bankAccountId = null, verifiedBy = 'Admin', createDocument = true } = {}) {
    return db.withTransaction(async () => {
        const order = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
        if (!order) {
            const err = new Error('ไม่พบคำสั่งซื้อที่ระบุ');
            err.statusCode = 404;
            throw err;
        }
        if (['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED'].includes(order.status)) {
            const err = new Error('คำสั่งซื้อนี้ถูกยืนยันการชำระเงินไปแล้ว');
            err.statusCode = 400;
            throw err;
        }
        if (['CANCELLED', 'EXPIRED'].includes(order.status)) {
            const err = new Error('ไม่สามารถยืนยันออเดอร์ที่ถูกยกเลิกหรือหมดอายุแล้วได้');
            err.statusCode = 400;
            throw err;
        }

        const nowIso = new Date().toISOString();
        const today = todayYmd();
        const timeHm = nowTimeHm();

        // 1. ตัดสต็อกจริงตาม stock_reservations ที่ ACTIVE
        const activeReservations = await db.allAsync(
            "SELECT * FROM stock_reservations WHERE order_id = ? AND status = 'ACTIVE' ORDER BY id ASC",
            [order.id]
        );

        let deductedLines = 0;
        for (const resRow of activeReservations) {
            const prod = await db.getAsync('SELECT id, code, name, quantity_on_hand, cost_price FROM products WHERE id = ?', [resRow.product_id]);
            if (!prod) continue;

            const prevQty = Number(prod.quantity_on_hand) || 0;
            const deductQty = Number(resRow.qty) || 0;
            const nextQty = Math.max(0, prevQty - deductQty);

            await db.runAsync(
                'UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?',
                [nextQty, nextQty, prod.id]
            );

            const remarkType = resRow.reservation_type === 'BOM_RAW'
                ? `ตัดวัตถุดิบตามสูตร BOM สำหรับออเดอร์ ${order.channel} เลขที่ ${order.order_number}`
                : `ตัดสต็อกขายกระเช้าสำเร็จรูป สำหรับออเดอร์ ${order.channel} เลขที่ ${order.order_number}`;

            await db.runAsync(`
                INSERT INTO stock_movements (
                    product_id, company_id, movement_type, change_qty, balance_after,
                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                ) VALUES (?, 1, 'OUT_SALE', ?, ?, ?, 'CHANNEL_ORDER', ?, ?, ?)
            `, [
                prod.id,
                -deductQty,
                nextQty,
                Number(prod.cost_price) || 0,
                order.order_number,
                remarkType,
                verifiedBy
            ]);

            await db.runAsync(
                "UPDATE stock_reservations SET status = 'COMMITTED', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [resRow.id]
            );
            deductedLines++;
        }

        // 2. บันทึกรายการรับเงินเข้าบัญชีธนาคาร (หากมีบัญชีที่เลือกหรือบัญชีหลัก โดยไม่เลือกเงินสดย่อยเป็นค่าเริ่มต้น)
        let linkedBankTxId = null;
        let bankAcc = null;
        if (bankAccountId) {
            bankAcc = await db.getAsync("SELECT * FROM bank_accounts WHERE id = ? AND status = 'ACTIVE'", [bankAccountId]);
        } else {
            bankAcc = await db.getAsync("SELECT * FROM bank_accounts WHERE status = 'ACTIVE' AND account_type != 'PETTY_CASH' ORDER BY is_default DESC, id ASC LIMIT 1");
            if (!bankAcc) {
                bankAcc = await db.getAsync("SELECT * FROM bank_accounts WHERE status = 'ACTIVE' ORDER BY is_default DESC, id ASC LIMIT 1");
            }
        }

        const grandTotal = Number(order.grand_total) || 0;
        const shippingFee = Math.max(0, Number(order.shipping_fee) || 0);
        const discountAmount = Math.max(0, Number(order.discount_amount) || 0);

        if (bankAcc && grandTotal > 0) {
            const newBalance = Number(((Number(bankAcc.current_balance) || 0) + grandTotal).toFixed(2));
            await db.runAsync(
                'UPDATE bank_accounts SET current_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [newBalance, bankAcc.id]
            );

            const txIns = await db.runAsync(`
                INSERT INTO bank_transactions (
                    company_id, account_id, transaction_date, transaction_time,
                    type, amount, fee, balance_after, channel,
                    ref_doc_type, ref_doc_id, ref_number, payer_payee_name,
                    description, slip_url, is_reconciled, reconciled_at, created_by
                ) VALUES (1, ?, ?, ?, 'INCOME', ?, 0, ?, ?, 'CHANNEL_ORDER', ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, ?)
            `, [
                bankAcc.id,
                today,
                timeHm,
                grandTotal,
                newBalance,
                order.payment_method || 'TRANSFER',
                order.id,
                order.order_number,
                order.customer_name,
                `รับชำระค่าสินค้าออนไลน์ (${order.channel}) เลขที่ ${order.order_number}`,
                order.slip_url || null,
                verifiedBy
            ]);
            linkedBankTxId = txIns.lastID;
        }

        // 3. สร้างเอกสารขายอัตโนมัติ (TAX_INVOICE หรือ CASH_SALE)
        let linkedDocumentId = null;
        let createdDocNumber = null;
        if (createDocument) {
            const taxInfo = safeJsonParse(order.tax_invoice_json, null);
            const isTaxInv = Boolean(order.need_tax_invoice);
            const docType = isTaxInv ? 'TAX_INVOICE' : 'CASH_SALE';
            createdDocNumber = await getNextDocNumber(1, docType, today);

            const docCustomerName = (isTaxInv && taxInfo && taxInfo.companyName) ? taxInfo.companyName : order.customer_name;
            const docTaxId = (isTaxInv && taxInfo && taxInfo.taxId) ? taxInfo.taxId : null;
            const docBranch = (isTaxInv && taxInfo && taxInfo.branch) ? taxInfo.branch : 'สำนักงานใหญ่';
            const docAddress = (isTaxInv && taxInfo && taxInfo.address) ? taxInfo.address : (order.shipping_address || '');

            const orderItems = await db.allAsync('SELECT * FROM channel_order_items WHERE order_id = ? ORDER BY id ASC', [order.id]);
            const itemsTotalSum = orderItems.reduce((sum, oi) => sum + (Number(oi.total_price) || 0), 0);
            // ยอดรวมก่อนส่วนลดของเอกสารต้องรวมค่าจัดส่ง (ที่ถูกเพิ่มเป็นบรรทัดใน document_items) เพื่อให้ subtotal - discount = grandTotal ตรงกับ print.html
            const docSubtotal = Number((itemsTotalSum + shippingFee).toFixed(2)) || Number((grandTotal + discountAmount).toFixed(2));
            const effectiveDocGrandTotal = Number(Math.max(0, docSubtotal - discountAmount).toFixed(2));
            const finalGrandTotal = Math.abs(effectiveDocGrandTotal - grandTotal) <= 0.01 ? grandTotal : effectiveDocGrandTotal;

            // คำนวณ VAT 7% แบบรวมในราคาขาย (VAT Include) เพื่อให้ยอด grand_total ตรงกับที่ลูกค้าชำระ
            const subtotalBeforeVat = Number((finalGrandTotal / 1.07).toFixed(2));
            const vatAmount = Number((finalGrandTotal - subtotalBeforeVat).toFixed(2));

            const paymentTermsLabel = order.payment_method === 'PROMPTPAY_MANUAL'
                ? 'โอนเงิน / พร้อมเพย์ (ชำระแล้ว)'
                : 'โอนเงินผ่านธนาคาร (ชำระแล้ว)';

            const docIns = await db.runAsync(`
                INSERT INTO documents (
                    company_id, doc_type, doc_number, issue_date, due_date, ref_doc_number,
                    customer_name, customer_tax_id, customer_branch, customer_address, customer_phone,
                    salesperson, credit_terms, credit_days, subtotal, discount_type, discount_value, discount_amount,
                    vat_type, vat_amount, grand_total, status, remarks, is_tax_invoice,
                    paid_amount, balance_due, issued_at, paid_at, updated_at
                ) VALUES (
                    1, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, 0, ?, 'fixed', ?, ?,
                    'include', ?, ?, 'PAID', ?, ?,
                    ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                )
            `, [
                docType,
                createdDocNumber,
                today,
                today,
                order.order_number,
                docCustomerName,
                docTaxId,
                docBranch,
                docAddress,
                order.customer_phone || '',
                `Online (${order.channel})`,
                paymentTermsLabel,
                docSubtotal,
                discountAmount,
                discountAmount,
                vatAmount,
                finalGrandTotal,
                `สร้างอัตโนมัติจากออเดอร์ออนไลน์ ${order.channel} เลขที่ ${order.order_number}`,
                isTaxInv ? 1 : 0,
                finalGrandTotal
            ]);

            linkedDocumentId = docIns.lastID;

            let rowOrder = 1;
            for (const oi of orderItems) {
                let prodId = null;
                if (oi.sku) {
                    const p = await db.getAsync('SELECT id FROM products WHERE code = ? LIMIT 1', [oi.sku]);
                    if (p) prodId = p.id;
                }
                await db.runAsync(`
                    INSERT INTO document_items (
                        document_id, row_order, product_id, item_name, description,
                        quantity, unit, unit_price, discount, vat_rate, total_amount
                    ) VALUES (?, ?, ?, ?, ?, ?, 'ชุด', ?, 0, 7, ?)
                `, [
                    linkedDocumentId,
                    rowOrder++,
                    prodId,
                    oi.product_name,
                    oi.sku ? `SKU: ${oi.sku}` : '',
                    Number(oi.quantity) || 1,
                    Number(oi.unit_price) || 0,
                    Number(oi.total_price) || 0
                ]);
            }

            if (shippingFee > 0) {
                await db.runAsync(`
                    INSERT INTO document_items (
                        document_id, row_order, product_id, item_name, description,
                        quantity, unit, unit_price, discount, vat_rate, total_amount
                    ) VALUES (?, ?, NULL, 'ค่าบริการจัดส่งสินค้า', ?, 1, 'ครั้ง', ?, 0, 7, ?)
                `, [
                    linkedDocumentId,
                    rowOrder++,
                    order.delivery_date ? `นัดส่งวันที่ ${order.delivery_date}` : '',
                    shippingFee,
                    shippingFee
                ]);
            }

            await db.runAsync(`
                INSERT INTO document_payments (
                    document_id, paid_date, method, bank_name, ref_no, amount, slip_url, notes
                ) VALUES (?, ?, 'TRANSFER', ?, ?, ?, ?, ?)
            `, [
                linkedDocumentId,
                today,
                bankAcc ? `${bankAcc.bank_code} - ${bankAcc.account_name}` : 'โอนผ่านบัญชีธนาคาร',
                order.order_number,
                finalGrandTotal,
                order.slip_url || null,
                `ยืนยันรับชำระเงินโดย ${verifiedBy}`
            ]);
        }

        // 4. อัปเดตสถานะออเดอร์เป็น PAID
        await db.runAsync(`
            UPDATE channel_orders
            SET status = 'PAID',
                payment_status = 'PAID',
                paid_at = ?,
                verified_by = ?,
                verified_at = ?,
                linked_document_id = ?,
                linked_bank_tx_id = ?,
                cancel_reason = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [nowIso, verifiedBy, nowIso, linkedDocumentId, linkedBankTxId, order.id]);

        const updatedOrder = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [order.id]);
        return {
            order: formatOrderRow(updatedOrder),
            deductedLines,
            linkedDocumentId,
            createdDocNumber,
            linkedBankTxId
        };
    });
}

/**
 * ปฏิเสธสลิปโอนเงิน (กลับไปรอชำระใหม่ และต่อเวลาจองให้อีก 60 นาที)
 */
async function rejectOrderSlip(orderId, { reason = 'สลิปไม่ถูกต้องหรือไม่ชัดเจน กรุณาอัปโหลดใหม่', verifiedBy = 'Admin' } = {}) {
    const order = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
    if (!order) {
        const err = new Error('ไม่พบคำสั่งซื้อที่ระบุ');
        err.statusCode = 404;
        throw err;
    }
    if (order.status !== 'SLIP_UPLOADED') {
        const err = new Error('สามารถปฏิเสธสลิปได้เฉพาะออเดอร์ที่อยู่ในสถานะรอตรวจสลิปเท่านั้น');
        err.statusCode = 400;
        throw err;
    }

    const extendedUntil = new Date(Date.now() + DEFAULT_RESERVE_MINUTES * 60000).toISOString();
    await db.runAsync(`
        UPDATE channel_orders
        SET status = 'PENDING_PAYMENT',
            payment_status = 'UNPAID',
            reserved_until = ?,
            cancel_reason = ?,
            verified_by = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [extendedUntil, reason, verifiedBy, order.id]);

    await db.runAsync(
        "UPDATE stock_reservations SET expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND status = 'ACTIVE'",
        [extendedUntil, order.id]
    );

    const updated = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [order.id]);
    return formatOrderRow(updated);
}

/**
 * ยกเลิกออเดอร์และคืนสต็อก (ปล่อยสต็อกจอง หรือคืนสต็อกจริง + ยกเลิกเอกสารขาย + คืนยอดบัญชีธนาคารเมื่อยกเลิกออเดอร์ที่ชำระแล้ว)
 */
async function cancelOrderAndReleaseStock(orderId, { reason = 'ยกเลิกคำสั่งซื้อ', userName = 'Admin', restockIfPaid = false, cancelLinkedDocument = true, reverseBankTransaction = true } = {}) {
    return db.withTransaction(async () => {
        const order = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [orderId]);
        if (!order) {
            const err = new Error('ไม่พบคำสั่งซื้อที่ระบุ');
            err.statusCode = 404;
            throw err;
        }
        if (['CANCELLED', 'EXPIRED'].includes(order.status)) {
            return {
                order: formatOrderRow(order),
                releasedCount: 0,
                restockedCount: 0,
                cancelledDocumentId: null,
                reversedBankTxId: null
            };
        }

        const isAlreadyPaid = ['PAID', 'PREPARING', 'SHIPPED', 'COMPLETED'].includes(order.status);
        if (isAlreadyPaid && !restockIfPaid) {
            const err = new Error('ออเดอร์นี้ยืนยันชำระเงินและตัดสต็อกแล้ว หากต้องการยกเลิกและคืนสต็อกกรุณาระบุยืนยันการคืนสต็อก');
            err.statusCode = 400;
            throw err;
        }

        let releasedCount = 0;
        let restockedCount = 0;
        let cancelledDocumentId = null;
        let reversedBankTxId = null;

        // 1. ปล่อยยอดจองที่ยัง ACTIVE
        const activeRes = await db.allAsync("SELECT id FROM stock_reservations WHERE order_id = ? AND status = 'ACTIVE'", [order.id]);
        if (activeRes.length > 0) {
            await db.runAsync(
                "UPDATE stock_reservations SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP WHERE order_id = ? AND status = 'ACTIVE'",
                [order.id]
            );
            releasedCount = activeRes.length;
        }

        // 2. คืนสต็อกจริงหากออเดอร์ถูกตัดสต็อกไปแล้ว
        if (isAlreadyPaid && restockIfPaid) {
            const committedRes = await db.allAsync(
                "SELECT * FROM stock_reservations WHERE order_id = ? AND status = 'COMMITTED'",
                [order.id]
            );
            for (const r of committedRes) {
                const prod = await db.getAsync('SELECT id, quantity_on_hand, cost_price FROM products WHERE id = ?', [r.product_id]);
                if (!prod) continue;
                const prevQty = Number(prod.quantity_on_hand) || 0;
                const returnQty = Number(r.qty) || 0;
                const nextQty = prevQty + returnQty;
                await db.runAsync(
                    'UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?',
                    [nextQty, nextQty, prod.id]
                );
                await db.runAsync(`
                    INSERT INTO stock_movements (
                        product_id, company_id, movement_type, change_qty, balance_after,
                        unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                    ) VALUES (?, 1, 'RETURN', ?, ?, ?, 'CHANNEL_ORDER_CANCEL', ?, ?, ?)
                `, [
                    prod.id,
                    returnQty,
                    nextQty,
                    Number(prod.cost_price) || 0,
                    order.order_number,
                    `คืนสต็อกจากยกเลิกออเดอร์ ${order.order_number}: ${reason}`,
                    userName
                ]);
                await db.runAsync(
                    "UPDATE stock_reservations SET status = 'RELEASED', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    [r.id]
                );
                restockedCount++;
            }
        }

        // 3. ยกเลิกเอกสารขายที่ผูกไว้ (ป้องกันรายได้ค้างใน Dashboard และป้องกันคืนสต็อกซ้ำ)
        if (isAlreadyPaid && cancelLinkedDocument && order.linked_document_id) {
            const linkedDoc = await db.getAsync('SELECT id, doc_number, status FROM documents WHERE id = ?', [order.linked_document_id]);
            if (linkedDoc && linkedDoc.status !== 'CANCELLED') {
                await db.runAsync(`
                    UPDATE documents
                    SET status = 'CANCELLED',
                        cancelled_at = CURRENT_TIMESTAMP,
                        cancel_reason = ?,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [`ยกเลิกอัตโนมัติจากออเดอร์ออนไลน์ ${order.order_number}: ${reason}`, linkedDoc.id]);

                await recordStatusLog(
                    linkedDoc.id,
                    'CANCEL',
                    linkedDoc.status,
                    'CANCELLED',
                    null,
                    `ยกเลิกอัตโนมัติจากการยกเลิกออเดอร์ออนไลน์ ${order.order_number} โดย ${userName}: ${reason}`
                );
                cancelledDocumentId = linkedDoc.id;
            }
        }

        // 4. บันทึกรายการกลับรายการ/คืนเงินในบัญชีธนาคาร (ให้ยอดเงินคงเหลือในสมุดบัญชีตรงความเป็นจริง)
        if (isAlreadyPaid && reverseBankTransaction && order.linked_bank_tx_id) {
            const origTx = await db.getAsync('SELECT * FROM bank_transactions WHERE id = ?', [order.linked_bank_tx_id]);
            if (origTx && origTx.account_id && Number(origTx.amount) > 0) {
                const bankAcc = await db.getAsync('SELECT id, current_balance FROM bank_accounts WHERE id = ?', [origTx.account_id]);
                if (bankAcc) {
                    const refundAmt = Number(origTx.amount);
                    const newBalance = Number(((Number(bankAcc.current_balance) || 0) - refundAmt).toFixed(2));
                    await db.runAsync(
                        'UPDATE bank_accounts SET current_balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                        [newBalance, bankAcc.id]
                    );
                    const revIns = await db.runAsync(`
                        INSERT INTO bank_transactions (
                            company_id, account_id, transaction_date, transaction_time,
                            type, amount, fee, balance_after, channel,
                            ref_doc_type, ref_doc_id, ref_number, payer_payee_name,
                            description, is_reconciled, reconciled_at, created_by
                        ) VALUES (1, ?, ?, ?, 'EXPENSE', ?, 0, ?, ?, 'CHANNEL_ORDER_CANCEL', ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, ?)
                    `, [
                        bankAcc.id,
                        todayYmd(),
                        nowTimeHm(),
                        refundAmt,
                        newBalance,
                        origTx.channel || 'TRANSFER',
                        order.id,
                        order.order_number,
                        order.customer_name,
                        `คืนเงิน/กลับรายการจากยกเลิกออเดอร์ออนไลน์ (${order.channel}) เลขที่ ${order.order_number}: ${reason}`,
                        userName
                    ]);
                    reversedBankTxId = revIns.lastID;
                }
            }
        }

        const nextPaymentStatus = isAlreadyPaid ? 'REFUNDED' : 'CANCELLED';
        await db.runAsync(`
            UPDATE channel_orders
            SET status = 'CANCELLED',
                payment_status = ?,
                cancel_reason = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [nextPaymentStatus, reason, order.id]);

        const updated = await db.getAsync('SELECT * FROM channel_orders WHERE id = ?', [order.id]);
        return {
            order: formatOrderRow(updated),
            releasedCount,
            restockedCount,
            cancelledDocumentId,
            reversedBankTxId
        };
    });
}

function safeJsonParse(str, fallback = null) {
    if (!str) return fallback;
    try {
        return JSON.parse(str);
    } catch (_) {
        return fallback;
    }
}

function formatOrderRow(row) {
    if (!row) return null;
    return {
        ...row,
        need_tax_invoice: Boolean(row.need_tax_invoice),
        greeting_card: safeJsonParse(row.greeting_card_json, null),
        tax_invoice: safeJsonParse(row.tax_invoice_json, null),
        subtotal: Number(row.subtotal) || 0,
        discount_amount: Number(row.discount_amount) || 0,
        shipping_fee: Number(row.shipping_fee) || 0,
        grand_total: Number(row.grand_total) || 0
    };
}

module.exports = {
    normalizeStockMode,
    normalizeChannel,
    releaseExpiredReservations,
    checkStockBatch,
    getCatalogForSync,
    createChannelOrder,
    attachOrderSlip,
    confirmOrderPayment,
    rejectOrderSlip,
    cancelOrderAndReleaseStock,
    formatOrderRow
};
