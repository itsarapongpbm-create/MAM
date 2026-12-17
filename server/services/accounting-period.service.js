/**
 * Accounting Period Lock Service (ระบบปิดงวดบัญชีรายเดือน)
 * ป้องกันการสร้าง/แก้ไข/ยกเลิก/ลบ/ลงรายการรับ-จ่ายย้อนหลังในเดือนที่ยื่นภาษีหรือปิดงวดไปแล้ว
 */

const db = require('../config/db');
const { recordSystemAudit } = require('./audit.service');
const { getBangkokYear, getBangkokMonth } = require('../utils/datetime');

function periodFromDate(dateStr) {
    if (!dateStr) return null;
    const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})/);
    if (!m) return null;
    return `${m[1]}-${m[2]}`;
}

function isValidPeriod(period) {
    return typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period.trim());
}

async function getPeriodRecord(period, companyId = 1) {
    if (!isValidPeriod(period)) return null;
    return db.getAsync(
        'SELECT * FROM accounting_periods WHERE company_id = ? AND period = ?',
        [companyId, period.trim()]
    );
}

async function isPeriodLocked(period, companyId = 1) {
    const rec = await getPeriodRecord(period, companyId);
    return Boolean(rec && rec.status === 'LOCKED');
}

/**
 * ตรวจสอบว่าวันที่รายการอยู่ในงวดที่ปิดบัญชีไปแล้วหรือไม่
 * หากปิดงวดแล้วจะโยน Error พร้อม statusCode = 423 (Locked)
 */
async function assertPeriodOpen(dateStr, actionLabel = 'แก้ไขข้อมูล', companyId = 1) {
    const period = periodFromDate(dateStr);
    if (!period) return;
    const rec = await getPeriodRecord(period, companyId);
    if (rec && rec.status === 'LOCKED') {
        const err = new Error(
            `งวดบัญชี ${period} ถูกปิดงวดแล้ว (โดย ${rec.locked_by_name || 'ฝ่ายบัญชี'}) ไม่สามารถ${actionLabel}ย้อนหลังได้ — หากจำเป็นต้องแก้ไขกรุณาออกใบลดหนี้/ใบเพิ่มหนี้ หรือให้ผู้ดูแลระบบ (ADMIN) ปลดล็อกงวดก่อน`
        );
        err.statusCode = 423;
        err.code = 'PERIOD_LOCKED';
        err.period = period;
        throw err;
    }
}

async function lockPeriod({ period, notes = '', user = null, req = null, companyId = 1 }) {
    const cleanPeriod = String(period || '').trim();
    if (!isValidPeriod(cleanPeriod)) {
        const err = new Error('รูปแบบงวดบัญชีไม่ถูกต้อง (ต้องเป็น YYYY-MM เช่น 2026-11)');
        err.statusCode = 400;
        throw err;
    }

    const actor = user || req?.user || {};
    const actorId = actor.id || null;
    const actorName = actor.name || actor.username || 'Accountant';

    const existing = await getPeriodRecord(cleanPeriod, companyId);
    if (existing) {
        await db.runAsync(`
            UPDATE accounting_periods
            SET status = 'LOCKED',
                locked_by = ?,
                locked_by_name = ?,
                locked_at = CURRENT_TIMESTAMP,
                notes = COALESCE(NULLIF(?, ''), notes),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [actorId, actorName, String(notes || '').trim(), existing.id]);
    } else {
        await db.runAsync(`
            INSERT INTO accounting_periods (
                company_id, period, status, locked_by, locked_by_name, locked_at, notes
            ) VALUES (?, ?, 'LOCKED', ?, ?, CURRENT_TIMESTAMP, ?)
        `, [companyId, cleanPeriod, actorId, actorName, String(notes || '').trim() || 'ปิดงวดบัญชีหลังยื่นภาษี']);
    }

    const updated = await getPeriodRecord(cleanPeriod, companyId);
    await recordSystemAudit({
        req,
        user: actor,
        companyId,
        action: 'PERIOD_LOCKED',
        entityType: 'ACCOUNTING_PERIOD',
        entityId: updated?.id,
        entityRef: cleanPeriod,
        summary: `ปิดงวดบัญชีเดือน ${cleanPeriod}${notes ? ` (${notes})` : ''}`,
        details: { period: cleanPeriod, notes }
    });

    return updated;
}

async function unlockPeriod({ period, reason = '', user = null, req = null, companyId = 1 }) {
    const cleanPeriod = String(period || '').trim();
    if (!isValidPeriod(cleanPeriod)) {
        const err = new Error('รูปแบบงวดบัญชีไม่ถูกต้อง (ต้องเป็น YYYY-MM)');
        err.statusCode = 400;
        throw err;
    }

    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) {
        const err = new Error('กรุณาระบุเหตุผลในการปลดล็อกงวดบัญชี (อย่างน้อย 3 ตัวอักษร)');
        err.statusCode = 400;
        throw err;
    }

    const actor = user || req?.user || {};
    const actorId = actor.id || null;
    const actorName = actor.name || actor.username || 'Admin';

    const existing = await getPeriodRecord(cleanPeriod, companyId);
    if (!existing || existing.status !== 'LOCKED') {
        const err = new Error(`งวดบัญชี ${cleanPeriod} ไม่ได้อยู่ในสถานะปิดงวด`);
        err.statusCode = 400;
        throw err;
    }

    await db.runAsync(`
        UPDATE accounting_periods
        SET status = 'OPEN',
            unlocked_by = ?,
            unlocked_by_name = ?,
            unlocked_at = CURRENT_TIMESTAMP,
            notes = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [actorId, actorName, cleanReason, existing.id]);

    const updated = await getPeriodRecord(cleanPeriod, companyId);
    await recordSystemAudit({
        req,
        user: actor,
        companyId,
        action: 'PERIOD_UNLOCKED',
        entityType: 'ACCOUNTING_PERIOD',
        entityId: updated?.id,
        entityRef: cleanPeriod,
        summary: `ปลดล็อกงวดบัญชีเดือน ${cleanPeriod} เหตุผล: ${cleanReason}`,
        details: { period: cleanPeriod, reason: cleanReason }
    });

    return updated;
}

async function listPeriods(companyId = 1, monthsBack = 12) {
    const rows = await db.allAsync(
        'SELECT * FROM accounting_periods WHERE company_id = ? ORDER BY period DESC',
        [companyId]
    );
    const byPeriod = new Map();
    for (const r of (rows || [])) {
        byPeriod.set(r.period, r);
    }

    const curYear = getBangkokYear();
    const curMonth = getBangkokMonth();
    const result = [];
    const seen = new Set();

    for (let i = 0; i < monthsBack; i++) {
        const d = new Date(Date.UTC(curYear, curMonth - 1 - i, 1));
        const p = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
        seen.add(p);
        const rec = byPeriod.get(p);
        result.push(rec || {
            company_id: companyId,
            period: p,
            status: 'OPEN',
            locked_by_name: null,
            locked_at: null,
            unlocked_by_name: null,
            unlocked_at: null,
            notes: ''
        });
    }

    // รวมงวดที่เก่ากว่า 12 เดือนแต่เคยถูกบันทึกไว้ด้วย
    for (const r of (rows || [])) {
        if (!seen.has(r.period)) {
            result.push(r);
        }
    }

    result.sort((a, b) => b.period.localeCompare(a.period));
    return result;
}

module.exports = {
    periodFromDate,
    isValidPeriod,
    getPeriodRecord,
    isPeriodLocked,
    assertPeriodOpen,
    lockPeriod,
    unlockPeriod,
    listPeriods
};
