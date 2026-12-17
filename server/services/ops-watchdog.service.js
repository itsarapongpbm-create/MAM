/**
 * Operations Health Diagnostics & Proactive LINE Admin Watchdog Service
 * ตรวจสอบสุขภาพระบบ (DB latency, MinIO, Memory, Backup ล่าสุด, Shopee Token, Email Queue, Low Stock, Overdue AR)
 * และแจ้งเตือนเข้า LINE Admin อัตโนมัติ (พร้อม Deduplication ไม่ส่งซ้ำถี่เกินไป)
 */

const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { checkStorageHealth } = require('./storage.service');
const { getLineConfig, pushLineMessage } = require('./line.service');
const { getBangkokDateString } = require('../utils/datetime');

const lastAlertSentAt = new Map();
const ALERT_COOLDOWN_MS = 12 * 60 * 60 * 1000; // แจ้งเตือนซ้ำไม่เกิน 1 ครั้งต่อ 12 ชม. ต่อหมวด

function inspectLatestBackup() {
    const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups'));
    try {
        if (!fs.existsSync(backupDir)) {
            return { exists: false, latest: null, ageHours: null };
        }
        const entries = fs.readdirSync(backupDir)
            .map(name => {
                const full = path.join(backupDir, name);
                const stat = fs.statSync(full);
                return { name, mtimeMs: stat.mtimeMs };
            })
            .sort((a, b) => b.mtimeMs - a.mtimeMs);

        if (entries.length === 0) {
            return { exists: false, latest: null, ageHours: null };
        }
        const top = entries[0];
        const ageHours = Number(((Date.now() - top.mtimeMs) / 3600000).toFixed(1));
        return {
            exists: true,
            latest: top.name,
            latestAt: new Date(top.mtimeMs).toISOString(),
            ageHours,
            stale: ageHours > 36
        };
    } catch (err) {
        return { exists: false, error: err.message };
    }
}

async function getDetailedHealth() {
    const t0 = Date.now();
    const healthSql = db.isPostgres()
        ? 'SELECT NOW() as now, current_database() as db'
        : "SELECT datetime('now') as now, 'sqlite' as db";
    const dbCheck = await db.getAsync(healthSql);
    const dbLatencyMs = Date.now() - t0;

    const storageCheck = await checkStorageHealth();
    const todayStr = getBangkokDateString();

    let lowStockCount = 0;
    let overdueArCount = 0;
    let overdueArTotal = 0;
    let shopeeStatus = { status: 'DISCONNECTED', expiresInHours: null };
    let queueCounts = { PENDING: 0, FAILED: 0, SENT: 0 };

    try {
        const ls = await db.getAsync(`
            SELECT COUNT(*) as cnt
            FROM products
            WHERE type = 'PRODUCT' AND COALESCE(quantity_on_hand, 0) <= COALESCE(min_stock_level, 5)
        `);
        lowStockCount = Number(ls?.cnt) || 0;
    } catch (_) {}

    try {
        const ar = await db.getAsync(`
            SELECT COUNT(*) as cnt, COALESCE(SUM(COALESCE(NULLIF(balance_due, 0), grand_total)), 0) as total
            FROM documents
            WHERE doc_type = 'TAX_INVOICE'
              AND status IN ('ISSUED', 'PARTIAL_PAID')
              AND due_date IS NOT NULL AND due_date < ?
        `, [todayStr]);
        overdueArCount = Number(ar?.cnt) || 0;
        overdueArTotal = Math.round((Number(ar?.total) || 0) * 100) / 100;
    } catch (_) {}

    try {
        const sp = await db.getAsync("SELECT status, token_expires_at, last_error FROM channel_connections WHERE channel = 'SHOPEE' LIMIT 1");
        if (sp) {
            let expiresInHours = null;
            if (sp.token_expires_at) {
                const diff = new Date(sp.token_expires_at).getTime() - Date.now();
                expiresInHours = Number((diff / 3600000).toFixed(1));
            }
            shopeeStatus = { status: sp.status, tokenExpiresAt: sp.token_expires_at, expiresInHours, lastError: sp.last_error };
        }
    } catch (_) {}

    try {
        const qRows = await db.allAsync('SELECT status, COUNT(*) as cnt FROM email_queue GROUP BY status');
        for (const r of (qRows || [])) {
            queueCounts[r.status] = Number(r.cnt) || 0;
        }
    } catch (_) {}

    const mem = process.memoryUsage();
    return {
        status: dbCheck ? 'HEALTHY' : 'DEGRADED',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: {
            rss: Math.round(mem.rss / 1048576),
            heapUsed: Math.round(mem.heapUsed / 1048576),
            heapTotal: Math.round(mem.heapTotal / 1048576)
        },
        database: {
            engine: db.isPostgres() ? 'PostgreSQL 16' : 'SQLite 3',
            connected: Boolean(dbCheck),
            latencyMs: dbLatencyMs,
            current_database: dbCheck?.db
        },
        storage: {
            engine: 'MinIO (S3-Compatible)',
            ...storageCheck
        },
        backup: inspectLatestBackup(),
        operations: {
            lowStockCount,
            overdueArCount,
            overdueArTotal,
            shopee: shopeeStatus,
            emailQueue: queueCounts
        }
    };
}

async function runWatchdogCheck({ notify = false, force = false } = {}) {
    const health = await getDetailedHealth();
    const alerts = [];

    if (health.operations.shopee.status === 'CONNECTED' && health.operations.shopee.expiresInHours !== null && health.operations.shopee.expiresInHours < 12) {
        alerts.push({
            key: 'SHOPEE_TOKEN',
            severity: 'HIGH',
            message: `Shopee Access Token ใกล้หมดอายุ (เหลือ ${health.operations.shopee.expiresInHours} ชม.)`
        });
    }
    if (health.operations.lowStockCount > 0) {
        alerts.push({
            key: 'LOW_STOCK',
            severity: 'MEDIUM',
            message: `มีสินค้าต่ำกว่าจุดสั่งซื้อจำนวน ${health.operations.lowStockCount} รายการ`
        });
    }
    if (health.operations.overdueArCount > 0) {
        alerts.push({
            key: 'OVERDUE_AR',
            severity: 'MEDIUM',
            message: `มีลูกหนี้เกินกำหนดชำระ ${health.operations.overdueArCount} ใบ (ยอดรวม ฿${health.operations.overdueArTotal.toLocaleString('th-TH', { minimumFractionDigits: 2 })})`
        });
    }
    if (health.operations.emailQueue.FAILED > 0) {
        alerts.push({
            key: 'EMAIL_QUEUE_FAILED',
            severity: 'LOW',
            message: `มีอีเมลในคิวส่งไม่สำเร็จ ${health.operations.emailQueue.FAILED} ฉบับ`
        });
    }

    let notifiedCount = 0;
    const shouldNotify = notify && (force || process.env.ENABLE_OPS_ALERTS === 'true');
    if (shouldNotify && alerts.length > 0) {
        const lineCfg = getLineConfig();
        if (lineCfg.configured && lineCfg.hasAdminTarget) {
            const nowMs = Date.now();
            const sendable = alerts.filter(a => {
                if (force) return true;
                const prev = lastAlertSentAt.get(a.key) || 0;
                return (nowMs - prev) >= ALERT_COOLDOWN_MS;
            });

            if (sendable.length > 0) {
                const lines = sendable.map(a => `• [${a.severity}] ${a.message}`).join('\n');
                await pushLineMessage(lineCfg.adminUserId, [{
                    type: 'text',
                    text: `[MAM System Watchdog]\n${lines}`
                }]).catch(() => {});
                for (const a of sendable) lastAlertSentAt.set(a.key, nowMs);
                notifiedCount = sendable.length;
            }
        }
    }

    return {
        checkedAt: new Date().toISOString(),
        alertCount: alerts.length,
        notifiedCount,
        alerts,
        health
    };
}

module.exports = {
    getDetailedHealth,
    runWatchdogCheck
};
