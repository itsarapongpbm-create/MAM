/**
 * Customers CRUD Routes
 * Endpoint: /api/customers
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { parsePagination, sendPaginated } = require('../utils/pagination');

const JURISTIC_SQL = "(entity_type = 'JURISTIC' OR ((entity_type IS NULL OR entity_type = '') AND (name LIKE '%บริษัท%' OR name LIKE '%บจก%' OR name LIKE '%ห้างหุ้นส่วน%' OR name LIKE '%หจก%' OR name LIKE '%จำกัด%' OR LENGTH(COALESCE(tax_id, '')) = 13)))";
const CREDIT_SQL = "(COALESCE(credit_days, 0) > 0 OR (COALESCE(credit_terms, '') NOT LIKE '%เงินสด%' AND (COALESCE(credit_terms, '') LIKE '%วัน%' OR COALESCE(credit_terms, '') LIKE '%เครดิต%')))";

// สรุปสถิติลูกค้า (สำหรับ Server-Side Pagination KPI & Tabs)
router.get('/stats', async (req, res) => {
    try {
        const { type } = req.query;
        const params = [];
        let baseCond = "(contact_type IN ('CUSTOMER', 'BOTH') OR contact_type IS NULL OR contact_type = '')";
        if (type) {
            baseCond = "(contact_type = ? OR contact_type = 'BOTH')";
            params.push(type);
        }
        const row = await db.getAsync(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN ${JURISTIC_SQL} THEN 1 ELSE 0 END) AS juristic,
                SUM(CASE WHEN NOT ${JURISTIC_SQL} THEN 1 ELSE 0 END) AS individual,
                SUM(CASE WHEN ${CREDIT_SQL} THEN 1 ELSE 0 END) AS credit
            FROM customers
            WHERE ${baseCond}
        `, params);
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

// ดึงรายการลูกค้าทั้งหมด
router.get('/', async (req, res) => {
    try {
        const { type, search, filter } = req.query;
        let sql = 'SELECT * FROM customers';
        let params = [];
        let conditions = [];

        if (type) {
            conditions.push("(contact_type = ? OR contact_type = 'BOTH')");
            params.push(type);
        } else {
            conditions.push("(contact_type IN ('CUSTOMER', 'BOTH') OR contact_type IS NULL OR contact_type = '')");
        }

        const f = String(filter || '').toUpperCase();
        if (f === 'JURISTIC') {
            conditions.push(JURISTIC_SQL);
        } else if (f === 'INDIVIDUAL') {
            conditions.push(`NOT ${JURISTIC_SQL}`);
        } else if (f === 'CREDIT') {
            conditions.push(CREDIT_SQL);
        }

        if (search && search.trim()) {
            const term = `%${search.trim()}%`;
            conditions.push('(name LIKE ? OR code LIKE ? OR tax_id LIKE ? OR email LIKE ? OR phone LIKE ? OR contact_person LIKE ? OR mobile_phone LIKE ? OR office_phone LIKE ?)');
            params.push(term, term, term, term, term, term, term, term);
        }

        if (conditions.length > 0) {
            sql += ' WHERE ' + conditions.join(' AND ');
        }
        const pg = parsePagination(req.query);
        const countSql = sql.replace(/^SELECT\s+\*\s+FROM/i, 'SELECT COUNT(*) as total FROM');
        const countRow = await db.getAsync(countSql, params);
        const total = Number(countRow?.total) || 0;

        sql += ' ORDER BY id DESC';
        const queryParams = [...params];
        if (pg.enabled) {
            sql += ' LIMIT ? OFFSET ?';
            queryParams.push(pg.limit, pg.offset);
        }
        const customers = await db.allAsync(sql, queryParams);
        return sendPaginated(res, customers, total, pg);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ดึงข้อมูลลูกค้ารายบุคคลตาม ID
router.get('/:id', async (req, res) => {
    try {
        const customer = await db.getAsync('SELECT * FROM customers WHERE id = ?', [req.params.id]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });
        res.json(customer);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// เพิ่มลูกค้าใหม่
router.post('/', async (req, res) => {
    try {
        const {
            code: inputCode, name, contact_type, entity_type, credit_days, credit_terms,
            business_location, tax_id, branch, address, postal_code, shipping_address,
            office_phone, fax, website, contact_person, email, phone, mobile_phone
        } = req.body;

        if (!name) return res.status(400).json({ error: 'Name is required' });

        let code = inputCode ? inputCode.trim() : '';
        if (!code) {
            const maxRow = await db.getAsync("SELECT MAX(CAST(substr(code, 6) AS INTEGER)) as max_num FROM customers WHERE code LIKE 'CUST-%'");
            const nextNum = (Number(maxRow && maxRow.max_num) || 0) + 1;
            code = `CUST-${String(nextNum).padStart(3, '0')}`;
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
            code, name, contact_type || 'CUSTOMER', entity_type || 'JURISTIC', days, terms,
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

// แก้ไขข้อมูลลูกค้า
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
            WHERE id = ?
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

// ลบข้อมูลลูกค้า
router.delete('/:id', async (req, res) => {
    try {
        await db.runAsync('DELETE FROM customers WHERE id = ?', [req.params.id]);
        res.json({ message: 'Customer deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
