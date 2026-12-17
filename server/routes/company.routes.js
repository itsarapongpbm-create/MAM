/**
 * Company Information Routes
 * Endpoint: /api/company
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { recordSystemAudit } = require('../services/audit.service');

// ดึงข้อมูลบริษัท (MAM DESIGN AND SERVICE) - ผู้ใช้ที่ล็อกอินแล้วทุกคนดูได้เพื่อออกเอกสาร/พิมพ์
router.get('/', requireAuth, async (req, res) => {
    try {
        const company = await db.getAsync('SELECT * FROM companies ORDER BY id LIMIT 1');
        if (!company) return res.status(404).json({ error: 'Company not found' });
        res.json(company);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// อัปเดตข้อมูลบริษัท (PUT /api/company และ POST /api/company)
async function updateCompanyInfo(req, res) {
    try {
        const existing = await db.getAsync('SELECT * FROM companies ORDER BY id LIMIT 1');
        if (!existing) return res.status(404).json({ error: 'Company not found' });

        const {
            name,
            name_en,
            address,
            tax_id,
            branch,
            phone,
            email,
            website,
            logo_url,
            branding_json,
            branding
        } = req.body;

        let nextBrandingJson = null;
        if (branding_json !== undefined) {
            nextBrandingJson = typeof branding_json === 'string' ? branding_json : JSON.stringify(branding_json);
        } else if (branding !== undefined && branding !== null && typeof branding === 'object') {
            nextBrandingJson = JSON.stringify(branding);
        }

        await db.runAsync(`
            UPDATE companies
            SET name = COALESCE(?, name),
                name_en = COALESCE(?, name_en),
                address = COALESCE(?, address),
                tax_id = COALESCE(?, tax_id),
                branch = COALESCE(?, branch),
                phone = COALESCE(?, phone),
                email = COALESCE(?, email),
                website = COALESCE(?, website),
                logo_url = COALESCE(?, logo_url),
                branding_json = COALESCE(?, branding_json)
            WHERE id = ?
        `, [
            name !== undefined ? name : null,
            name_en !== undefined ? name_en : null,
            address !== undefined ? address : null,
            tax_id !== undefined ? tax_id : null,
            branch !== undefined ? branch : null,
            phone !== undefined ? phone : null,
            email !== undefined ? email : null,
            website !== undefined ? website : null,
            logo_url !== undefined ? logo_url : null,
            nextBrandingJson,
            existing.id
        ]);

        const updated = await db.getAsync('SELECT * FROM companies WHERE id = ?', [existing.id]);
        await recordSystemAudit({
            req,
            action: 'COMPANY_UPDATED',
            entityType: 'COMPANY',
            entityId: existing.id,
            entityRef: updated?.code || 'COMPANY',
            summary: `อัปเดตข้อมูลบริษัท ${updated?.name || ''}`
        });
        res.json({
            message: 'บันทึกข้อมูลบริษัทเรียบร้อยแล้ว',
            company: updated,
            ...updated
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

router.put('/', requireAuth, requireRole('ADMIN'), updateCompanyInfo);
router.post('/', requireAuth, requireRole('ADMIN'), updateCompanyInfo);

module.exports = router;
