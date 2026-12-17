/**
 * Omnichannel Stock Broadcaster Service
 * กระจายการอัปเดตสต็อกแบบ Non-Blocking ไปยังช่องทางภายนอก (Shopee / Lazada)
 * ทุกครั้งที่สต็อกใน MAM เปลี่ยนแปลง (จากการสั่งซื้อหน้าเว็บ / LINE / ปรับสต็อก / ออกบิลขาย / ประกอบกระเช้า)
 */

const { EventEmitter } = require('events');
const db = require('../config/db');
const { syncMappingStock } = require('./shopee.service');

const broadcastEvents = new EventEmitter();
const recentBroadcastLog = [];
const MAX_RECENT_LOGS = 50;

/**
 * หา SKU ทั้งหมดที่ได้รับผลกระทบ (ทั้งตัว SKU เอง และชุดกระเช้า gift_sets ที่มีวัตถุดิบตัวนี้ในสูตร BOM)
 */
async function resolveAffectedSkus(skusOrProductIds = []) {
    const skuSet = new Set();
    const productIds = new Set();

    for (const entry of skusOrProductIds) {
        if (!entry) continue;
        if (typeof entry === 'number' || /^\d+$/.test(String(entry))) {
            productIds.add(Number(entry));
        } else {
            skuSet.add(String(entry).trim().toUpperCase());
        }
    }

    // ถ้าส่งมาเป็น SKU string ให้หา product_id ที่ตรงกันด้วย เพื่อเช็ค BOM ของ gift_sets ได้ครบ
    if (skuSet.size > 0) {
        const skusArr = Array.from(skuSet);
        const skuPlaceholders = skusArr.map(() => '?').join(',');
        const matchedProds = await db.allAsync(
            `SELECT id, code FROM products WHERE UPPER(code) IN (${skuPlaceholders})`,
            skusArr
        );
        for (const p of (matchedProds || [])) {
            if (p.id) productIds.add(Number(p.id));
        }
    }

    const idArr = Array.from(productIds);
    if (idArr.length > 0) {
        const placeholders = idArr.map(() => '?').join(',');
        const prods = await db.allAsync(`SELECT id, code FROM products WHERE id IN (${placeholders})`, idArr);
        for (const p of (prods || [])) {
            if (p.code) skuSet.add(String(p.code).trim().toUpperCase());
        }

        // หากวัตถุดิบเปลี่ยน -> ชุดกระเช้าที่ใช้สูตร BOM วัตถุดิบนี้ได้รับผลกระทบด้วย
        const affectedSets = await db.allAsync(`
            SELECT DISTINCT gs.code
            FROM gift_set_items gsi
            JOIN gift_sets gs ON gsi.gift_set_id = gs.id
            WHERE gsi.product_id IN (${placeholders}) AND gs.status != 'DELETED'
        `, idArr);
        for (const s of (affectedSets || [])) {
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
        const entry = {
            timestamp: new Date().toISOString(),
            reason,
            input: skusOrProductIds,
            affectedSkus,
            synced: 0
        };

        if (affectedSkus.length === 0) {
            recordBroadcast(entry);
            return { synced: 0, affectedSkus: [], results: [] };
        }

        const placeholders = affectedSkus.map(() => '?').join(',');
        const mappings = await db.allAsync(`
            SELECT * FROM channel_sku_mappings
            WHERE sync_enabled = 1 AND UPPER(mam_sku) IN (${placeholders})
        `, affectedSkus);

        if (!mappings || mappings.length === 0) {
            recordBroadcast(entry);
            return { synced: 0, affectedSkus, results: [] };
        }

        const results = [];
        for (const mapping of mappings) {
            if (mapping.channel === 'SHOPEE') {
                const res = await syncMappingStock(mapping, reason);
                results.push(res);
            }
        }
        entry.synced = results.length;
        recordBroadcast(entry);
        return { synced: results.length, affectedSkus, results };
    } catch (err) {
        console.warn('[StockBroadcaster] Non-fatal broadcast warning:', err.message);
        return { synced: 0, error: err.message };
    }
}

function recordBroadcast(entry) {
    recentBroadcastLog.push(entry);
    if (recentBroadcastLog.length > MAX_RECENT_LOGS) {
        recentBroadcastLog.shift();
    }
    broadcastEvents.emit('broadcast', entry);
}

function scheduleStockBroadcast(skusOrProductIds = [], reason = 'stock_changed') {
    const cleanList = Array.isArray(skusOrProductIds) ? skusOrProductIds.filter(Boolean) : [];
    if (cleanList.length === 0) return;

    setImmediate(() => {
        broadcastStockChange(cleanList, reason).catch(() => {});
    });
}

function getRecentBroadcastLogs() {
    return [...recentBroadcastLog];
}

module.exports = {
    resolveAffectedSkus,
    broadcastStockChange,
    scheduleStockBroadcast,
    getRecentBroadcastLogs,
    broadcastEvents
};
