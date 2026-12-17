/**
 * Vendors Routes
 * Endpoint: /api/vendors
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { parsePagination, sendPaginated } = require('../utils/pagination');

const JURISTIC_SQL = "(entity_type = 'JURISTIC' OR ((entity_type IS NULL OR entity_type = '') AND (name LIKE '%บริษัท%' OR name LIKE '%บจก%' OR name LIKE '%ห้างหุ้นส่วน%' OR name LIKE '%หจก%' OR name LIKE '%จำกัด%' OR LENGTH(COALESCE(tax_id, '')) = 13)))";
const CREDIT_SQL = "(COALESCE(credit_days, 0) > 0 OR (COALESCE(credit_terms, '') NOT LIKE '%เงินสด%' AND (COALESCE(credit_terms, '') LIKE '%วัน%' OR COALESCE(credit_terms, '') LIKE '%เครดิต%')))";

// สรุปสถิติคู่ค้า/ผู้จำหน่าย (สำหรับ Server-Side Pagination KPI & Tabs)
router.get('/stats', async (_req, res) => {
    try {
        const row = await db.getAsync(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN ${JURISTIC_SQL} THEN 1 ELSE 0 END) AS juristic,
                SUM(CASE WHEN NOT ${JURISTIC_SQL} THEN 1 ELSE 0 END) AS individual,
                SUM(CASE WHEN ${CREDIT_SQL} THEN 1 ELSE 0 END) AS credit
            FROM customers
            WHERE contact_type IN ('VENDOR', 'BOTH')
        `);
        res.json({
            total: Number(row?.total) || 0,
            juristic: Number(row?.juristic) || 0,
            individual: Number(row?.individual) || 0,
            credit: Number(row?.credit) || 0
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงรายการคู่ค้า/ผู้จำหน่าย (ทั้งจาก Customers ที่เป็น VENDOR/BOTH และจาก Expenses)
router.get('/', async (req, res) => {
    try {
        const { search, filter } = req.query;
        const conditions = ["contact_type IN ('VENDOR', 'BOTH')"];
        const params = [];

        const f = String(filter || '').toUpperCase();
        if (f === 'JURISTIC') {
            conditions.push(JURISTIC_SQL);
        } else if (f === 'INDIVIDUAL') {
            conditions.push(`NOT ${JURISTIC_SQL}`);
        } else if (f === 'CREDIT') {
            conditions.push(CREDIT_SQL);
        }

        if (search && String(search).trim()) {
            const term = `%${String(search).trim()}%`;
            conditions.push('(name LIKE ? OR code LIKE ? OR tax_id LIKE ? OR email LIKE ? OR phone LIKE ? OR contact_person LIKE ? OR mobile_phone LIKE ? OR office_phone LIKE ?)');
            params.push(term, term, term, term, term, term, term, term);
        }
        const whereSql = conditions.join(' AND ');
        const pg = parsePagination(req.query);
        const countRow = await db.getAsync(`SELECT COUNT(*) as total FROM customers WHERE ${whereSql}`, params);
        const total = Number(countRow?.total) || 0;

        let sql = `
            SELECT id, code, name, contact_type, entity_type, credit_days, credit_terms,
                   business_location, tax_id, branch, address, postal_code, shipping_address,
                   office_phone, fax, website, contact_person, email, phone, mobile_phone, created_at
            FROM customers WHERE ${whereSql}
            ORDER BY id DESC
        `;
        const queryParams = [...params];
        if (pg.enabled) {
            sql += ' LIMIT ? OFFSET ?';
            queryParams.push(pg.limit, pg.offset);
        }
        const vendors = await db.allAsync(sql, queryParams);
        return sendPaginated(res, vendors, total, pg);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงข้อมูลผู้จำหน่ายรายบุคคลตาม ID
router.get('/:id', async (req, res) => {
    try {
        const vendor = await db.getAsync("SELECT * FROM customers WHERE id = ? AND contact_type IN ('VENDOR', 'BOTH')", [req.params.id]);
        if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
        res.json(vendor);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// เพิ่มคู่ค้า/ผู้จำหน่ายใหม่
router.post('/', async (req, res) => {
    try {
        const {
            code: inputCode, name, contact_type, entity_type, credit_days, credit_terms,
            business_location, tax_id, branch, address, postal_code, shipping_address,
            office_phone, fax, website, contact_person, email, phone, mobile_phone
        } = req.body;

        if (!name) return res.status(400).json({ error: 'Vendor name is required' });

        let code = inputCode ? inputCode.trim() : '';
        if (!code) {
            const maxRow = await db.getAsync("SELECT MAX(CAST(substr(code, 5) AS INTEGER)) as max_num FROM customers WHERE code LIKE 'VEN-%'");
            const nextNum = (Number(maxRow && maxRow.max_num) || 0) + 1;
            code = `VEN-${String(nextNum).padStart(3, '0')}`;
        }

        const days = credit_days !== undefined ? parseInt(credit_days) || 0 : 30;
        const terms = credit_terms || (days > 0 ? `เครดิต ${days} วัน` : 'เงินสด');
        const effPhone = mobile_phone || phone || office_phone || '';

        const result = await db.runAsync(`
            INSERT INTO customers (
                company_id, code, name, contact_type, entity_type, credit_days, credit_terms,
                business_location, tax_id, branch, address, postal_code, shipping_address,
                office_phone, fax, website, contact_person, email, phone, mobile_phone
            )
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            code, name, contact_type || 'VENDOR', entity_type || 'JURISTIC', days, terms,
            business_location || 'TH', tax_id || '', branch || 'สำนักงานใหญ่', address || '',
            postal_code || '', shipping_address || '', office_phone || '', fax || '',
            website || '', contact_person || '', email || '', effPhone, mobile_phone || ''
        ]);

        const created = await db.getAsync('SELECT * FROM customers WHERE id = ?', [result.lastID]);
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// แก้ไขข้อมูลคู่ค้า/ผู้จำหน่าย
router.put('/:id', async (req, res) => {
    try {
        const {
            code, name, contact_type, entity_type, credit_days, credit_terms,
            business_location, tax_id, branch, address, postal_code, shipping_address,
            office_phone, fax, website, contact_person, email, phone, mobile_phone
        } = req.body;

        const days = credit_days !== undefined ? parseInt(credit_days) || 0 : 30;
        const terms = credit_terms || (days > 0 ? `เครดิต ${days} วัน` : 'เงินสด');
        const effPhone = mobile_phone || phone || office_phone || '';

        await db.runAsync(`
            UPDATE customers
            SET code = COALESCE(?, code),
                name = COALESCE(?, name),
                contact_type = COALESCE(?, contact_type),
                entity_type = COALESCE(?, entity_type),
                credit_days = ?,
                credit_terms = ?,
                business_location = COALESCE(?, business_location),
                tax_id = ?,
                branch = ?,
                address = ?,
                postal_code = ?,
                shipping_address = ?,
                office_phone = ?,
                fax = ?,
                website = ?,
                contact_person = ?,
                email = ?,
                phone = ?,
                mobile_phone = ?
            WHERE id = ? AND contact_type IN ('VENDOR', 'BOTH')
        `, [
            code, name, contact_type, entity_type, days, terms,
            business_location, tax_id || '', branch || 'สำนักงานใหญ่', address || '',
            postal_code || '', shipping_address || '', office_phone || '', fax || '',
            website || '', contact_person || '', email || '', effPhone, mobile_phone || '',
            req.params.id
        ]);

        const updated = await db.getAsync('SELECT * FROM customers WHERE id = ?', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ลบข้อมูลผู้จำหน่าย
router.delete('/:id', async (req, res) => {
    try {
        await db.runAsync("DELETE FROM customers WHERE id = ? AND contact_type IN ('VENDOR', 'BOTH')", [req.params.id]);
        res.json({ message: 'Vendor deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
