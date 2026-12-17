/**
 * Audit Trail Service (Document Status Logs + Centralized System Audit Logs)
 * บันทึกประวัติการเปลี่ยนสถานะเอกสาร และการกระทำสำคัญระดับระบบ (ระบุตัวผู้ใช้จริง, บทบาท, IP, รายละเอียด)
 */

const db = require('../config/db');

async function recordStatusLog(documentId, action, fromStatus, toStatus, userId = null, reason = null) {
    await db.runAsync(`
        INSERT INTO document_status_logs (document_id, action, from_status, to_status, user_id, reason)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [documentId, action, fromStatus, toStatus, userId, reason]);
}

function resolveClientIp(req) {
    if (!req) return null;
    const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    return forwarded || req.ip || req.socket?.remoteAddress || null;
}

/**
 * บันทึก Audit Log ระดับระบบ (Non-fatal: หากเขียน log ไม่สำเร็จจะไม่ทำให้รายการหลักล้มเหลว)
 */
async function recordSystemAudit({
    req = null,
    user = null,
    companyId = 1,
    action,
    entityType,
    entityId = null,
    entityRef = null,
    summary = '',
    details = null
} = {}) {
    if (!action || !entityType) return null;
    try {
        const actor = user || req?.user || null;
        const userId = actor?.id ?? null;
        const userName = actor?.name || actor?.username || actor?.email || 'System';
        const userRole = actor?.role || 'SYSTEM';
        const ipAddress = resolveClientIp(req);
        const detailsJson = details !== null && details !== undefined
            ? (typeof details === 'string' ? details : JSON.stringify(details))
            : null;

        const res = await db.runAsync(`
            INSERT INTO system_audit_logs (
                company_id, user_id, user_name, user_role,
                action, entity_type, entity_id, entity_ref,
                summary, details_json, ip_address
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            companyId,
            userId,
            userName,
            userRole,
            String(action).toUpperCase(),
            String(entityType).toUpperCase(),
            entityId !== null && entityId !== undefined ? String(entityId) : null,
            entityRef ? String(entityRef) : null,
            summary || '',
            detailsJson,
            ipAddress
        ]);
        return res?.lastID || null;
    } catch (err) {
        console.warn('[SystemAudit] Non-fatal log warning:', err.message);
        return null;
    }
}

async function listSystemAuditLogs({
    companyId = 1,
    entityType = '',
    action = '',
    search = '',
    from = '',
    to = '',
    limit = 100,
    offset = 0
} = {}) {
    const where = ['company_id = ?'];
    const params = [companyId];

    if (entityType && entityType !== 'ALL') {
        where.push('entity_type = ?');
        params.push(String(entityType).toUpperCase());
    }
    if (action && action !== 'ALL') {
        where.push('action = ?');
        params.push(String(action).toUpperCase());
    }
    if (from) {
        where.push('substr(CAST(created_at AS TEXT), 1, 10) >= ?');
        params.push(from);
    }
    if (to) {
        where.push('substr(CAST(created_at AS TEXT), 1, 10) <= ?');
        params.push(to);
    }
    if (search && String(search).trim()) {
        const s = `%${String(search).trim()}%`;
        where.push('(user_name LIKE ? OR entity_ref LIKE ? OR summary LIKE ? OR action LIKE ?)');
        params.push(s, s, s, s);
    }

    const whereSql = where.join(' AND ');
    const safeLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 100));
    const safeOffset = Math.max(0, parseInt(offset, 10) || 0);

    const totalRow = await db.getAsync(`SELECT COUNT(*) as total FROM system_audit_logs WHERE ${whereSql}`, params);
    const rows = await db.allAsync(`
        SELECT *
        FROM system_audit_logs
        WHERE ${whereSql}
        ORDER BY id DESC
        LIMIT ? OFFSET ?
    `, [...params, safeLimit, safeOffset]);

    return {
        total: Number(totalRow?.total) || 0,
        limit: safeLimit,
        offset: safeOffset,
        logs: (rows || []).map(r => {
            let parsedDetails = null;
            if (r.details_json) {
                try { parsedDetails = JSON.parse(r.details_json); } catch (_) { parsedDetails = r.details_json; }
            }
            return { ...r, details: parsedDetails };
        })
    };
}

module.exports = {
    recordStatusLog,
    recordSystemAudit,
    listSystemAuditLogs
};
