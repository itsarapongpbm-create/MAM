/**
 * Bulk CSV Import Routes (Customers, Vendors, Products)
 * Endpoint: /api/import (ADMIN + ACCOUNTANT only)
 */

const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { recordSystemAudit } = require('../services/audit.service');
const { scheduleStockBroadcast } = require('../services/stock-broadcaster.service');
const {
    MAX_IMPORT_ROWS,
    parseCsv,
    CONTACT_HEADER_MAP,
    PRODUCT_HEADER_MAP,
    buildColumnIndex,
    normalizeContactRow,
    normalizeProductRow,
    getCsvTemplate
} = require('../utils/csv-import');

const VALID_ENTITIES = new Set(['customers', 'vendors', 'products']);

function validateEntity(req, res) {
    const entity = String(req.params.entity || '').toLowerCase();
    if (!VALID_ENTITIES.has(entity)) {
        res.status(400).json({ error: 'ประเภทข้อมูลไม่ถูกต้อง (รองรับ customers, vendors, products)' });
        return null;
    }
    return entity;
}

async function analyzeImport(entity, csvText, duplicateMode = 'skip') {
    const mode = duplicateMode === 'update' ? 'update' : 'skip';
    const { headers, rows } = parseCsv(csvText);

    if (!headers.length) {
        return { error: 'ไฟล์ CSV ว่างเปล่า หรือไม่พบหัวคอลัมน์' };
    }
    if (rows.length === 0) {
        return { error: 'ไม่พบแถวข้อมูลในไฟล์ CSV (พบเฉพาะหัวคอลัมน์)' };
    }
    if (rows.length > MAX_IMPORT_ROWS) {
        return { error: `นำเข้าได้สูงสุด ${MAX_IMPORT_ROWS} แถวต่อครั้ง (ไฟล์นี้มี ${rows.length} แถว)` };
    }

    const isProduct = entity === 'products';
    const aliasMap = isProduct ? PRODUCT_HEADER_MAP : CONTACT_HEADER_MAP;
    const { colIndex, detected } = buildColumnIndex(headers, aliasMap);

    if (colIndex.name === undefined) {
        return {
            error: isProduct
                ? 'ไม่พบคอลัมน์ชื่อสินค้า (เช่น "ชื่อสินค้า", "ชื่อสินค้า/บริการ", "name")'
                : 'ไม่พบคอลัมน์ชื่อลูกค้า/ผู้ขาย (เช่น "ชื่อธุรกิจ/บริษัท", "ชื่อลูกค้า", "name")'
        };
    }

    // Load existing codes for fast duplicate check
    const existingByCode = new Map();
    if (isProduct) {
        const existing = await db.allAsync('SELECT id, code, name, quantity_on_hand FROM products WHERE code IS NOT NULL AND code != \'\'');
        existing.forEach(r => existingByCode.set(String(r.code).trim().toLowerCase(), r));
    } else {
        const existing = await db.allAsync('SELECT id, code, name, contact_type FROM customers WHERE code IS NOT NULL AND code != \'\'');
        existing.forEach(r => existingByCode.set(String(r.code).trim().toLowerCase(), r));
    }

    const seenCodesInFile = new Set();
    const analyzedRows = [];
    const summary = {
        totalRows: rows.length,
        validNew: 0,
        duplicateUpdate: 0,
        duplicateSkip: 0,
        invalid: 0
    };

    const contactType = entity === 'vendors' ? 'VENDOR' : 'CUSTOMER';

    for (const r of rows) {
        const result = isProduct
            ? normalizeProductRow(r.values, colIndex)
            : normalizeContactRow(r.values, colIndex, contactType);

        const errors = [...result.errors];
        const codeKey = result.normalized.code ? result.normalized.code.toLowerCase() : null;

        if (codeKey && seenCodesInFile.has(codeKey)) {
            errors.push(`รหัส "${result.normalized.code}" ซ้ำกันภายในไฟล์ CSV`);
        } else if (codeKey) {
            seenCodesInFile.add(codeKey);
        }

        let status = 'NEW';
        let existingId = null;

        if (errors.length > 0) {
            status = 'ERROR';
            summary.invalid++;
        } else if (codeKey && existingByCode.has(codeKey)) {
            const existingRow = existingByCode.get(codeKey);
            existingId = existingRow.id;
            if (mode === 'update') {
                status = 'UPDATE';
                summary.duplicateUpdate++;
            } else {
                status = 'SKIP';
                summary.duplicateSkip++;
            }
        } else {
            status = 'NEW';
            summary.validNew++;
        }

        analyzedRows.push({
            rowNum: r.rowNum,
            status,
            existingId,
            errors,
            stockProvided: !!result.stockProvided,
            normalized: result.normalized
        });
    }

    return {
        entity,
        duplicateMode: mode,
        detectedColumns: detected,
        summary,
        analyzedRows
    };
}

// 1. Download UTF-8 BOM CSV Template
router.get('/template/:entity', (req, res) => {
    const entity = validateEntity(req, res);
    if (!entity) return;

    const csv = getCsvTemplate(entity);
    const filename = `MAM_Template_${entity}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
});

// 2. Preview & Validate CSV before commit
router.post('/:entity/preview', async (req, res) => {
    const entity = validateEntity(req, res);
    if (!entity) return;

    try {
        const { csvText, duplicateMode } = req.body || {};
        const analysis = await analyzeImport(entity, csvText, duplicateMode);
        if (analysis.error) {
            return res.status(400).json({ error: analysis.error });
        }

        res.json({
            entity: analysis.entity,
            duplicateMode: analysis.duplicateMode,
            detectedColumns: analysis.detectedColumns,
            summary: analysis.summary,
            previewRows: analysis.analyzedRows.slice(0, 100).map(r => ({
                rowNum: r.rowNum,
                status: r.status,
                errors: r.errors,
                normalized: r.normalized
            })),
            truncated: analysis.analyzedRows.length > 100
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3. Commit Bulk Import inside a single atomic DB transaction
router.post('/:entity/commit', async (req, res) => {
    const entity = validateEntity(req, res);
    if (!entity) return;

    try {
        const { csvText, duplicateMode } = req.body || {};
        const analysis = await analyzeImport(entity, csvText, duplicateMode);
        if (analysis.error) {
            return res.status(400).json({ error: analysis.error });
        }

        const toProcess = analysis.analyzedRows.filter(r => r.status === 'NEW' || r.status === 'UPDATE');
        if (toProcess.length === 0) {
            return res.status(400).json({
                error: 'ไม่มีรายการที่พร้อมนำเข้า (อาจซ้ำทั้งหมดหรือข้อมูลไม่ถูกต้อง)',
                summary: analysis.summary
            });
        }

        const actor = req.user?.full_name || req.user?.username || 'ADMIN';
        const touchedProductIds = [];
        let inserted = 0;
        let updated = 0;

        await db.withTransaction(async () => {
            if (entity === 'products') {
                for (const row of toProcess) {
                    const p = row.normalized;
                    if (row.status === 'NEW') {
                        const resInsert = await db.runAsync(`
                            INSERT INTO products (
                                company_id, code, name, type, category, description, unit,
                                cost_price, unit_price, quantity_on_hand, stock_quantity,
                                min_stock_level, min_stock, vat_rate
                            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `, [
                            p.code, p.name, p.type, p.category, p.description, p.unit,
                            p.cost_price, p.unit_price, p.quantity_on_hand, p.quantity_on_hand,
                            p.min_stock_level, p.min_stock_level, p.vat_rate
                        ]);
                        const newId = resInsert.lastID;
                        inserted++;
                        if (p.type === 'PRODUCT' && p.quantity_on_hand > 0 && newId) {
                            await db.runAsync(`
                                INSERT INTO stock_movements (
                                    company_id, product_id, movement_type, change_qty, balance_after,
                                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                                ) VALUES (1, ?, 'ADJUST_COUNT', ?, ?, ?, 'BULK_IMPORT', ?, ?, ?)
                            `, [newId, p.quantity_on_hand, p.quantity_on_hand, p.cost_price, p.code || `IMP-${newId}`, 'นำเข้าสต็อกตั้งต้นจาก CSV', actor]);
                            touchedProductIds.push(newId);
                        }
                    } else if (row.status === 'UPDATE' && row.existingId) {
                        const prev = await db.getAsync('SELECT quantity_on_hand FROM products WHERE id = ?', [row.existingId]);
                        const prevQty = Number(prev?.quantity_on_hand) || 0;
                        const nextQty = row.stockProvided ? p.quantity_on_hand : prevQty;

                        await db.runAsync(`
                            UPDATE products
                            SET name = ?, type = ?, category = ?, description = ?, unit = ?,
                                cost_price = ?, unit_price = ?, quantity_on_hand = ?, stock_quantity = ?,
                                min_stock_level = ?, min_stock = ?, vat_rate = ?
                            WHERE id = ?
                        `, [
                            p.name, p.type, p.category, p.description, p.unit,
                            p.cost_price, p.unit_price, nextQty, nextQty,
                            p.min_stock_level, p.min_stock_level, p.vat_rate,
                            row.existingId
                        ]);
                        updated++;

                        if (row.stockProvided && nextQty !== prevQty) {
                            await db.runAsync(`
                                INSERT INTO stock_movements (
                                    company_id, product_id, movement_type, change_qty, balance_after,
                                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                                ) VALUES (1, ?, 'ADJUST_COUNT', ?, ?, ?, 'BULK_IMPORT', ?, ?, ?)
                            `, [row.existingId, nextQty - prevQty, nextQty, p.cost_price, p.code || `IMP-${row.existingId}`, 'ปรับสต็อกจาก CSV Bulk Import', actor]);
                            touchedProductIds.push(row.existingId);
                        }
                    }
                }
            } else {
                // customers or vendors
                for (const row of toProcess) {
                    const c = row.normalized;
                    if (row.status === 'NEW') {
                        await db.runAsync(`
                            INSERT INTO customers (
                                company_id, code, name, contact_type, entity_type, credit_days, credit_terms,
                                tax_id, branch, address, postal_code, shipping_address,
                                office_phone, fax, website, contact_person, email, phone, mobile_phone
                            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `, [
                            c.code, c.name, c.contact_type, c.entity_type, c.credit_days, c.credit_terms,
                            c.tax_id, c.branch, c.address, c.postal_code, c.shipping_address,
                            c.office_phone, c.fax, c.website, c.contact_person, c.email, c.phone, c.mobile_phone
                        ]);
                        inserted++;
                    } else if (row.status === 'UPDATE' && row.existingId) {
                        const existing = await db.getAsync('SELECT contact_type FROM customers WHERE id = ?', [row.existingId]);
                        let mergedType = c.contact_type;
                        if (existing && existing.contact_type && existing.contact_type !== c.contact_type) {
                            mergedType = 'BOTH';
                        }
                        await db.runAsync(`
                            UPDATE customers
                            SET name = ?, contact_type = ?, entity_type = ?, credit_days = ?, credit_terms = ?,
                                tax_id = ?, branch = ?, address = ?, postal_code = ?, shipping_address = ?,
                                office_phone = ?, fax = ?, website = ?, contact_person = ?, email = ?, phone = ?, mobile_phone = ?
                            WHERE id = ?
                        `, [
                            c.name, mergedType, c.entity_type, c.credit_days, c.credit_terms,
                            c.tax_id, c.branch, c.address, c.postal_code, c.shipping_address,
                            c.office_phone, c.fax, c.website, c.contact_person, c.email, c.phone, c.mobile_phone,
                            row.existingId
                        ]);
                        updated++;
                    }
                }
            }

            if (touchedProductIds.length > 0) {
                db.afterCommit(() => {
                    touchedProductIds.forEach(pid => {
                        try { scheduleStockBroadcast({ productId: pid, reason: 'BULK_IMPORT' }); } catch (_) {}
                    });
                });
            }
        });

        await recordSystemAudit({
            req,
            action: 'BULK_IMPORT',
            entityType: entity.toUpperCase(),
            entityId: entity,
            summary: `นำเข้า ${entity} จาก CSV สำเร็จ: เพิ่มใหม่ ${inserted}, อัปเดต ${updated}, ข้าม ${analysis.summary.duplicateSkip}, ผิดพลาด ${analysis.summary.invalid}`,
            after: { inserted, updated, skipped: analysis.summary.duplicateSkip, invalid: analysis.summary.invalid }
        });

        res.json({
            success: true,
            entity,
            inserted,
            updated,
            skipped: analysis.summary.duplicateSkip,
            invalid: analysis.summary.invalid
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
