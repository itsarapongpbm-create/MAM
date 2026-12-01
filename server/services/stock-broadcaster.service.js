/**
 * Omnichannel Stock Broadcaster Service
 * กระจายการอัปเดตสต็อกแบบ Non-Blocking ไปยังช่องทางภายนอก (Shopee / Lazada)
 * ทุกครั้งที่สต็อกใน MAM เปลี่ยนแปลง (จากการสั่งซื้อหน้าเว็บ / LINE / ตัดสต็อก / ประกอบกระเช้า)
 */

const db = require('../config/db');
const { syncMappingStock } = require('./shopee.service');

/**
 * หา SKU ทั้งหมดที่ได้รับผลกระทบ (ทั้งตัว SKU เอง และชุดกระเช้า gift_sets ที่มีวัตถุดิบตัวนี้ในสูตร BOM)
 */
async function resolveAffectedSkus(skusOrProductIds = []) {
    const skuSet = new Set();
    const productIds = [];

    for (const entry of skusOrProductIds) {
        if (!entry) continue;
        if (typeof entry === 'number' || /^\d+$/.test(String(entry))) {
            productIds.push(Number(entry));
        } else {
            skuSet.add(String(entry).trim().toUpperCase());
        }
    }

    if (productIds.length > 0) {
        const placeholders = productIds.map(() => '?').join(',');
        const prods = await db.allAsync(`SELECT id, code FROM products WHERE id IN (${placeholders})`, productIds);
        for (const p of prods) {
            if (p.code) skuSet.add(String(p.code).trim().toUpperCase());
        }

        // หากวัตถุดิบเปลี่ยน -> ชุดกระเช้าที่ใช้สูตร BOM วัตถุดิบนี้ได้รับผลกระทบด้วย
        const affectedSets = await db.allAsync(`
            SELECT DISTINCT gs.code
            FROM gift_set_items gsi
            JOIN gift_sets gs ON gsi.gift_set_id = gs.id
            WHERE gsi.product_id IN (${placeholders}) AND gs.status != 'DELETED'
        `, productIds);
        for (const s of affectedSets) {
            if (s.code) skuSet.add(String(s.code).trim().toUpperCase());
        }
    }

    return Array.from(skuSet);
}

/**
 * กระจายอัปเดตสต็อกไปยังช่องทางที่ผูกไว้ (รันแบบ Async Non-Blocking ไม่ทำให้คำขอหลักช้า)
 */
async function broadcastStockChange(skusOrProductIds = [], reason = 'stock_changed') {
    try {
        const affectedSkus = await resolveAffectedSkus(skusOrProductIds);
        if (affectedSkus.length === 0) return { synced: 0, results: [] };

        const placeholders = affectedSkus.map(() => '?').join(',');
        const mappings = await db.allAsync(`
            SELECT * FROM channel_sku_mappings
            WHERE sync_enabled = 1 AND UPPER(mam_sku) IN (${placeholders})
        `, affectedSkus);

        if (!mappings || mappings.length === 0) {
            return { synced: 0, results: [] };
        }

        const results = [];
        for (const mapping of mappings) {
            if (mapping.channel === 'SHOPEE') {
                const res = await syncMappingStock(mapping, reason);
                results.push(res);
            }
        }
        return { synced: results.length, results };
    } catch (err) {
        console.warn('[StockBroadcaster] Non-fatal broadcast warning:', err.message);
        return { synced: 0, error: err.message };
    }
}

function scheduleStockBroadcast(skusOrProductIds = [], reason = 'stock_changed') {
    setImmediate(() => {
        broadcastStockChange(skusOrProductIds, reason).catch(() => {});
    });
}

module.exports = {
    resolveAffectedSkus,
    broadcastStockChange,
    scheduleStockBroadcast
};
