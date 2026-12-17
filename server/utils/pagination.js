/**
 * Backward-Compatible Server-Side Pagination Utility
 * - หากไม่ส่ง ?page=... คืนข้อมูลแบบเดิม (Array) พร้อมแนบ Header X-Total-Count (ไม่กระทบหน้าเก่า)
 * - หากส่ง ?page=1&limit=50 จะแบ่งหน้าด้วย SQL LIMIT/OFFSET และแนบ Header X-Total-Count, X-Page, X-Limit, X-Total-Pages
 * - หากส่ง ?envelope=true จะคืนรูปแบบ { data, pagination: { page, limit, total, totalPages } }
 */

function parsePagination(query = {}, { defaultLimit = 50, maxLimit = 200 } = {}) {
    const hasPage = query.page !== undefined && query.page !== '';
    const hasLimit = query.limit !== undefined && query.limit !== '';
    const enabled = hasPage || String(query.paginate || '').toLowerCase() === 'true';

    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
    const offset = (page - 1) * limit;
    const envelope = String(query.envelope || '').toLowerCase() === 'true';

    return {
        enabled,
        hasLimit,
        page,
        limit,
        offset,
        envelope
    };
}

function sendPaginated(res, rows, total, pg) {
    const safeTotal = Number(total) || (Array.isArray(rows) ? rows.length : 0);
    const totalPages = pg.enabled ? Math.max(1, Math.ceil(safeTotal / pg.limit)) : 1;

    res.setHeader('X-Total-Count', String(safeTotal));
    res.setHeader('X-Page', String(pg.enabled ? pg.page : 1));
    res.setHeader('X-Limit', String(pg.enabled ? pg.limit : safeTotal));
    res.setHeader('X-Total-Pages', String(totalPages));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count, X-Page, X-Limit, X-Total-Pages');

    if (pg.envelope) {
        return res.json({
            data: rows || [],
            pagination: {
                page: pg.enabled ? pg.page : 1,
                limit: pg.enabled ? pg.limit : safeTotal,
                total: safeTotal,
                totalPages
            }
        });
    }

    return res.json(rows || []);
}

module.exports = {
    parsePagination,
    sendPaginated
};
