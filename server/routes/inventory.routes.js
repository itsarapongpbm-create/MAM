/**
 * Inventory & Stock Management Routes (ERP Grade)
 * Endpoint: /api/inventory
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('../config/db');
const { scheduleStockBroadcast } = require('../services/stock-broadcaster.service');
const { getBangkokPeriodYm } = require('../utils/datetime');
const { parsePagination, sendPaginated } = require('../utils/pagination');

// 1. ดึงสถิติภาพรวมคลังสินค้า (Total SKUs, Stock Value, Normal, Low Stock, Out of Stock)
router.get('/stats', async (req, res) => {
    try {
        const { scope } = req.query;
        let sql = "SELECT * FROM products WHERE type IN ('PRODUCT', 'SERVICE')";
        if (scope === 'RAW') {
            sql += " AND (code IS NULL OR code NOT LIKE 'HMP-%')";
        }
        const products = await db.allAsync(sql);
        let totalValue = 0;
        let totalRetailValue = 0;
        let lowStockCount = 0;
        let outOfStockCount = 0;
        let normalCount = 0;
        let serviceCount = 0;

        products.forEach(p => {
            if (p.type === 'SERVICE') {
                serviceCount++;
                return;
            }
            const qty = Number(p.quantity_on_hand) || 0;
            const min = p.min_stock_level !== null && p.min_stock_level !== undefined ? Number(p.min_stock_level) : 5;
            const cost = Number(p.cost_price) || 0;
            const price = Number(p.unit_price) || 0;

            totalValue += cost * qty;
            totalRetailValue += price * qty;

            if (qty <= 0) {
                outOfStockCount++;
            } else if (qty <= min) {
                lowStockCount++;
            } else {
                normalCount++;
            }
        });

        res.json({
            total_skus: products.length,
            service_count: serviceCount,
            total_stock_value: totalValue,
            total_retail_value: totalRetailValue,
            normal_stock_count: normalCount,
            in_stock_count: normalCount + lowStockCount,
            low_stock_count: lowStockCount,
            out_of_stock_count: outOfStockCount
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. แนะนำรหัส SKU ถัดไปอัตโนมัติ (Next SKU Suggestion)
router.get('/next-sku', async (req, res) => {
    try {
        let { prefix, category, type } = req.query;
        let targetPrefix = 'PRD';

        if (prefix) {
            targetPrefix = prefix.toUpperCase().trim();
        } else if (type === 'SERVICE') {
            targetPrefix = 'SRV';
        } else if (category) {
            const cat = category.trim();
            if (cat.includes('บริการ') || cat.includes('จัดส่ง') || cat.includes('ออกแบบ')) targetPrefix = 'SRV';
            else if (cat.includes('ขนม')) targetPrefix = 'SNK';
            else if (cat.includes('กระเป๋า') || cat.includes('กระเช้า')) targetPrefix = 'BAG';
            else if (cat.includes('พรีเมียม') || cat.includes('แก้ว') || cat.includes('โบว์') || cat.includes('ตกแต่ง')) targetPrefix = 'PRM';
            else if (cat.includes('ของขวัญ') || cat.includes('ชุดกระเช้า')) targetPrefix = 'HMP';
            else targetPrefix = 'PRD';
        }

        const rows = await db.allAsync("SELECT code FROM products WHERE code LIKE ?", [`${targetPrefix}-%`]);
        let maxNum = 0;
        const regex = new RegExp(`^${targetPrefix}-(\\d+)`, 'i');
        rows.forEach(r => {
            const match = (r.code || '').match(regex);
            if (match) {
                const num = parseInt(match[1], 10);
                if (num > maxNum) maxNum = num;
            }
        });

        const nextSku = `${targetPrefix}-` + String(maxNum + 1).padStart(3, '0');
        res.json({ next_sku: nextSku, prefix: targetPrefix });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3. ดึงหมวดหมู่สินค้าทั้งหมดที่มีในระบบ
router.get('/categories', async (req, res) => {
    try {
        const { scope } = req.query;
        let sql = "SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND category != ''";
        if (scope === 'RAW') {
            sql += " AND (code IS NULL OR code NOT LIKE 'HMP-%')";
        }
        sql += " ORDER BY category ASC";
        const rows = await db.allAsync(sql);
        const businessDefaultCats = scope === 'RAW'
            ? ['สินค้าทั่วไป', 'งานบริการ', 'ขนมและของทานเล่น', 'แบบกระเป๋าและกระเช้า', 'สินค้าพรีเมียมและแก้วน้ำ']
            : ['สินค้าทั่วไป', 'งานบริการ', 'ขนมและของทานเล่น', 'แบบกระเป๋าและกระเช้า', 'สินค้าพรีเมียมและแก้วน้ำ', 'ชุดกระเช้าของขวัญ'];
        const existingCats = rows.map(r => r.category).filter(Boolean);
        const combined = Array.from(new Set([...existingCats, ...businessDefaultCats]));
        res.json(combined);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4. ดึงประวัติความเคลื่อนไหวสินค้าในสต็อก (Stock Card Movements)
router.get('/movements', async (req, res) => {
    try {
        const { product_id, movement_type, search, limit } = req.query;
        let query = `
            SELECT sm.*, p.name as product_name, p.code as product_code, p.unit
            FROM stock_movements sm
            JOIN products p ON sm.product_id = p.id
            WHERE 1=1
        `;
        const params = [];

        if (product_id) {
            query += ' AND sm.product_id = ?';
            params.push(product_id);
        }

        if (movement_type && movement_type !== 'ALL') {
            query += ' AND sm.movement_type = ?';
            params.push(movement_type);
        }

        if (search) {
            query += ' AND (p.name LIKE ? OR p.code LIKE ? OR sm.ref_doc_number LIKE ? OR sm.remarks LIKE ?)';
            const pattern = `%${search}%`;
            params.push(pattern, pattern, pattern, pattern);
        }

        query += ' ORDER BY sm.created_at DESC, sm.id DESC';
        query += ` LIMIT ${parseInt(limit) || 50}`;

        const movements = await db.allAsync(query, params);
        res.json(movements);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. ปรับปรุงจำนวนสินค้าในคลัง (Atomic Transaction + Row Lock + Omnichannel Stock Broadcast)
router.post('/adjust', async (req, res) => {
    try {
        const {
            product_id,
            mode, // 'COUNT', 'IN', 'OUT'
            new_quantity,
            add_quantity,
            deduct_quantity,
            reason,
            ref_doc_number,
            movement_type,
            user_name
        } = req.body;

        if (!product_id) {
            return res.status(400).json({ error: 'product_id is required' });
        }

        const actorName = req.user?.name || req.user?.username || user_name || 'ผู้ดูแลระบบ';
        const datePrefix = getBangkokPeriodYm();

        const txResult = await db.withTransaction(async () => {
            const product = await db.getAsync(`SELECT * FROM products WHERE id = ?${db.lockClause()}`, [product_id]);
            if (!product) {
                const err = new Error('ไม่พบข้อมูลสินค้าที่ระบุ');
                err.statusCode = 404;
                throw err;
            }

            const currentQty = Number(product.quantity_on_hand) || 0;
            let targetQty = currentQty;
            let diffQty = 0;
            let actualMovementType = movement_type || 'ADJUST_COUNT';

            if (mode === 'IN') {
                const add = parseFloat(add_quantity) || 0;
                if (add <= 0) {
                    const err = new Error('จำนวนรับเข้าต้องมากกว่า 0');
                    err.statusCode = 400;
                    throw err;
                }
                diffQty = add;
                targetQty = currentQty + add;
                actualMovementType = 'IN_PURCHASE';
            } else if (mode === 'OUT') {
                const deduct = parseFloat(deduct_quantity) || 0;
                if (deduct <= 0) {
                    const err = new Error('จำนวนตัดจ่ายต้องมากกว่า 0');
                    err.statusCode = 400;
                    throw err;
                }
                if (deduct > currentQty) {
                    const err = new Error('จำนวนที่ตัดจ่ายมากกว่ายอดสต็อกคงเหลือปัจจุบัน');
                    err.statusCode = 400;
                    throw err;
                }
                diffQty = -deduct;
                targetQty = currentQty - deduct;
                actualMovementType = movement_type || 'DAMAGE';
            } else {
                const parsedNewQty = parseFloat(new_quantity);
                if (new_quantity === undefined || new_quantity === null || new_quantity === '' || !Number.isFinite(parsedNewQty)) {
                    const err = new Error('กรุณาระบุจำนวนสต็อกที่ตรวจนับได้จริงเป็นตัวเลขที่ถูกต้อง');
                    err.statusCode = 400;
                    throw err;
                }
                targetQty = Math.max(0, parsedNewQty);
                diffQty = targetQty - currentQty;
                actualMovementType = diffQty >= 0 ? 'ADJUST_COUNT' : 'DAMAGE';
            }

            await db.runAsync('UPDATE products SET quantity_on_hand = ?, stock_quantity = ? WHERE id = ?', [targetQty, targetQty, product_id]);

            const autoDocNo = ref_doc_number || (actualMovementType === 'IN_PURCHASE' ? `RCV-${datePrefix}-${Math.floor(100 + Math.random() * 900)}` : `ADJ-${datePrefix}-${Math.floor(100 + Math.random() * 900)}`);

            await db.runAsync(`
                INSERT INTO stock_movements (
                    product_id, company_id, movement_type, change_qty, balance_after,
                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                ) VALUES (?, 1, ?, ?, ?, ?, 'MANUAL_ADJUST', ?, ?, ?)
            `, [
                product_id,
                actualMovementType,
                diffQty,
                targetQty,
                product.cost_price || 0,
                autoDocNo,
                reason || 'ตรวจนับสต็อกสินค้าหน้างาน',
                actorName
            ]);

            if (diffQty !== 0) {
                db.afterCommit(() => scheduleStockBroadcast([Number(product_id)], `inventory_adjust:${autoDocNo}`));
            }

            const updatedProduct = await db.getAsync('SELECT * FROM products WHERE id = ?', [product_id]);
            return { updatedProduct, diffQty, targetQty };
        });

        res.json({
            message: 'ปรับปรุงยอดสต็อกสินค้าเรียบร้อยแล้ว',
            product: txResult.updatedProduct,
            diff_qty: txResult.diffQty,
            balance: txResult.targetQty
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message });
    }
});

// 5.1 อัปโหลดไฟล์รูปภาพสินค้าเข้า MinIO Object Storage (S3)
router.post('/upload-image', async (req, res) => {
    try {
        const { image, filename } = req.body;
        if (!image) {
            return res.status(400).json({ error: 'ไม่พบข้อมูลรูปภาพ (Missing image data)' });
        }

        const { uploadFile } = require('../services/storage.service');

        // Match base64 data URI format (อนุญาตเฉพาะรูปภาพ jpg/png/webp/gif ห้าม svg/html)
        const ALLOWED_IMAGE_MIMES = {
            'image/jpeg': '.jpg',
            'image/jpg': '.jpg',
            'image/png': '.png',
            'image/webp': '.webp',
            'image/gif': '.gif'
        };
        const matches = String(image).match(/^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/);
        let buffer;
        let mimeType = 'image/jpeg';
        let ext = '.jpg';

        if (matches && matches.length === 3) {
            mimeType = matches[1].toLowerCase();
            if (!ALLOWED_IMAGE_MIMES[mimeType]) {
                return res.status(400).json({ error: `ชนิดไฟล์รูปภาพไม่รองรับ (${mimeType}) กรุณาใช้ JPG, PNG, WebP หรือ GIF` });
            }
            ext = ALLOWED_IMAGE_MIMES[mimeType];
            buffer = Buffer.from(matches[2], 'base64');
        } else {
            buffer = Buffer.from(String(image), 'base64');
        }

        if (!buffer || buffer.length === 0) {
            return res.status(400).json({ error: 'ข้อมูลรูปภาพไม่ถูกต้อง' });
        }
        if (buffer.length > 10 * 1024 * 1024) {
            return res.status(413).json({ error: 'ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB' });
        }

        const safeRandom = crypto.randomBytes(4).toString('hex');
        const timestamp = Date.now();
        const rawName = (filename || 'item').replace(/\.[^/.]+$/, '');
        const cleanName = rawName.replace(/[^a-zA-Z0-9_\u0E00-\u0E7F-]/g, '_').slice(0, 25);
        const finalFilename = `${timestamp}_${safeRandom}_${cleanName}${ext}`;

        // อัปโหลดเข้า MinIO Bucket: giftory-products
        const uploadResult = await uploadFile({
            buffer,
            filename: finalFilename,
            mimetype: mimeType,
            bucket: process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products',
            prefix: 'products'
        });

        res.json({
            success: true,
            url: uploadResult.publicUrl,
            filename: finalFilename,
            key: uploadResult.key,
            size: buffer.length
        });
    } catch (err) {
        console.error('Upload image error:', err);
        res.status(500).json({ error: 'ไม่สามารถอัปโหลดรูปภาพได้: ' + err.message });
    }
});

// 6. เพิ่มสินค้าหรือบริการใหม่เข้าคลัง (Create Product / Service with optional opening stock)
router.post('/', async (req, res) => {
    try {
        const {
            code,
            name,
            type,
            category,
            description,
            unit,
            unit_price,
            cost_price,
            quantity_on_hand,
            min_stock_level,
            image_url,
            vat_rate,
            user_name
        } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({ error: 'กรุณาระบุชื่อสินค้าหรือบริการ' });
        }

        const itemType = (String(type || 'PRODUCT').toUpperCase() === 'SERVICE') ? 'SERVICE' : 'PRODUCT';

        // Determine SKU code
        let skuCode = (code || '').trim();
        if (!skuCode) {
            let pfx = itemType === 'SERVICE' ? 'SRV' : 'PRD';
            const cat = (category || '').trim();
            if (itemType === 'SERVICE' || cat.includes('บริการ') || cat.includes('จัดส่ง') || cat.includes('ออกแบบ')) pfx = 'SRV';
            else if (cat.includes('ขนม')) pfx = 'SNK';
            else if (cat.includes('กระเป๋า') || cat.includes('กระเช้า')) pfx = 'BAG';
            else if (cat.includes('พรีเมียม') || cat.includes('แก้ว') || cat.includes('โบว์') || cat.includes('ตกแต่ง')) pfx = 'PRM';
            else if (cat.includes('ของขวัญ') || cat.includes('ชุดกระเช้า')) pfx = 'HMP';

            const rows = await db.allAsync("SELECT code FROM products WHERE code LIKE ?", [`${pfx}-%`]);
            let maxNum = 0;
            const regex = new RegExp(`^${pfx}-(\\d+)`, 'i');
            rows.forEach(r => {
                const match = (r.code || '').match(regex);
                if (match) {
                    const num = parseInt(match[1], 10);
                    if (num > maxNum) maxNum = num;
                }
            });
            skuCode = `${pfx}-` + String(maxNum + 1).padStart(3, '0');
        } else {
            // Check uniqueness
            const exist = await db.getAsync('SELECT id FROM products WHERE code = ?', [skuCode]);
            if (exist) {
                return res.status(400).json({ error: `รหัสสินค้า (SKU) "${skuCode}" มีอยู่ในระบบแล้ว` });
            }
        }

        const openingQty = itemType === 'SERVICE'
            ? 0
            : ((!isNaN(parseFloat(quantity_on_hand)) && quantity_on_hand !== '' && quantity_on_hand !== null) ? Math.max(0, parseFloat(quantity_on_hand)) : 0);
        const costVal = (!isNaN(parseFloat(cost_price)) && cost_price !== '' && cost_price !== null) ? parseFloat(cost_price) : 0;
        const priceVal = (!isNaN(parseFloat(unit_price)) && unit_price !== '' && unit_price !== null) ? parseFloat(unit_price) : 0;
        const minVal = itemType === 'SERVICE'
            ? 0
            : ((min_stock_level !== undefined && min_stock_level !== null && min_stock_level !== '' && !isNaN(parseFloat(min_stock_level))) ? parseFloat(min_stock_level) : 5);
        const vatVal = (vat_rate !== undefined && vat_rate !== null && vat_rate !== '' && !isNaN(parseFloat(vat_rate))) ? parseFloat(vat_rate) : 7;
        const finalImg = image_url && image_url.trim() ? image_url.trim() : '';

        const result = await db.runAsync(`
            INSERT INTO products (
                company_id, code, name, type, category, description, unit,
                unit_price, cost_price, quantity_on_hand, stock_quantity, min_stock_level, min_stock, image_url, vat_rate
            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            skuCode,
            name.trim(),
            itemType,
            category ? category.trim() : (itemType === 'SERVICE' ? 'งานบริการ' : 'สินค้าทั่วไป'),
            description ? description.trim() : '',
            unit ? unit.trim() : (itemType === 'SERVICE' ? 'งาน' : 'ชิ้น'),
            priceVal,
            costVal,
            openingQty,
            openingQty,
            minVal,
            minVal,
            finalImg,
            vatVal
        ]);

        const productId = result.lastID;

        // Record opening stock movement if PRODUCT and quantity > 0
        if (itemType === 'PRODUCT' && openingQty > 0) {
            await db.runAsync(`
                INSERT INTO stock_movements (
                    product_id, company_id, movement_type, change_qty, balance_after,
                    unit_cost, ref_doc_type, ref_doc_number, remarks, created_by
                ) VALUES (?, 1, 'IN_PURCHASE', ?, ?, ?, 'INITIAL_STOCK', ?, 'ยอดยกมาเริ่มต้น / เพิ่มสินค้าใหม่เข้าคลัง', ?)
            `, [
                productId,
                openingQty,
                openingQty,
                costVal,
                `INIT-${skuCode}`,
                user_name || 'ผู้ดูแลระบบ'
            ]);
        }

        const created = await db.getAsync('SELECT * FROM products WHERE id = ?', [productId]);
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 7. แก้ไขข้อมูลสินค้าหรือบริการ (Update Product / Service details)
router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const {
            code,
            name,
            type,
            category,
            description,
            unit,
            unit_price,
            cost_price,
            min_stock_level,
            image_url,
            vat_rate
        } = req.body;

        const product = await db.getAsync('SELECT * FROM products WHERE id = ?', [id]);
        if (!product) return res.status(404).json({ error: 'ไม่พบสินค้าที่ต้องการแก้ไข' });

        if (!name || !name.trim()) {
            return res.status(400).json({ error: 'กรุณาระบุชื่อสินค้าหรือบริการ' });
        }

        // Check if changing SKU code conflicts with another product
        if (code && code.trim() !== product.code) {
            const conflict = await db.getAsync('SELECT id FROM products WHERE code = ? AND id != ?', [code.trim(), id]);
            if (conflict) {
                return res.status(400).json({ error: `รหัสสินค้า (SKU) "${code.trim()}" มีอยู่ในระบบแล้ว` });
            }
        }

        const itemType = type ? (String(type).toUpperCase() === 'SERVICE' ? 'SERVICE' : 'PRODUCT') : (product.type || 'PRODUCT');
        const priceVal = (unit_price !== undefined && unit_price !== null && unit_price !== '' && !isNaN(parseFloat(unit_price))) ? parseFloat(unit_price) : product.unit_price;
        const costVal = (cost_price !== undefined && cost_price !== null && cost_price !== '' && !isNaN(parseFloat(cost_price))) ? parseFloat(cost_price) : product.cost_price;
        const minVal = itemType === 'SERVICE'
            ? 0
            : ((min_stock_level !== undefined && min_stock_level !== null && min_stock_level !== '' && !isNaN(parseFloat(min_stock_level))) ? parseFloat(min_stock_level) : product.min_stock_level);
        const vatVal = (vat_rate !== undefined && vat_rate !== null && vat_rate !== '' && !isNaN(parseFloat(vat_rate))) ? parseFloat(vat_rate) : (product.vat_rate !== undefined && product.vat_rate !== null ? product.vat_rate : 7);
        const imgVal = image_url !== undefined ? String(image_url || '').trim() : (product.image_url || '');

        await db.runAsync(`
            UPDATE products SET
                code = ?,
                name = ?,
                type = ?,
                category = ?,
                description = ?,
                unit = ?,
                unit_price = ?,
                cost_price = ?,
                min_stock_level = ?,
                min_stock = ?,
                image_url = ?,
                vat_rate = ?
            WHERE id = ?
        `, [
            code ? code.trim() : product.code,
            name.trim(),
            itemType,
            category ? category.trim() : product.category,
            description !== undefined ? description.trim() : product.description,
            unit ? unit.trim() : product.unit,
            priceVal,
            costVal,
            minVal,
            minVal,
            imgVal,
            vatVal,
            id
        ]);

        const updated = await db.getAsync('SELECT * FROM products WHERE id = ?', [id]);
        res.json({ message: 'แก้ไขข้อมูลสำเร็จ', product: updated });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8. ลบสินค้าออกจากระบบ (Delete Product with dependency checks)
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const product = await db.getAsync('SELECT * FROM products WHERE id = ?', [id]);
        if (!product) return res.status(404).json({ error: 'ไม่พบสินค้าที่ต้องการลบ' });

        // Check if product is referenced in document_items
        const docUsage = await db.getAsync('SELECT COUNT(*) as cnt FROM document_items WHERE product_id = ?', [id]);
        if (docUsage && docUsage.cnt > 0) {
            return res.status(400).json({
                error: `ไม่สามารถลบสินค้า "${product.name}" ได้ เนื่องจากมีประวัติถูกอ้างอิงในเอกสารทางการค้าแล้ว (${docUsage.cnt} รายการ)\n\nแนะนำให้ตรวจนับและปรับยอดคงเหลือเป็น 0 แทน`
            });
        }

        // Delete associated movements and then delete product
        await db.runAsync('DELETE FROM stock_movements WHERE product_id = ?', [id]);
        await db.runAsync('DELETE FROM products WHERE id = ?', [id]);

        res.json({ message: `ลบสินค้า [${product.code}] ${product.name} สำเร็จ` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8.1 ดึงข้อมูลสินค้าชิ้นเดียวตาม ID หรือ Code (SKU)
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const isNum = /^\d+$/.test(id);
        const product = isNum
            ? await db.getAsync('SELECT * FROM products WHERE id = ?', [id])
            : await db.getAsync('SELECT * FROM products WHERE code = ?', [id]);
        if (!product) return res.status(404).json({ error: 'ไม่พบสินค้าที่ระบุ' });
        res.json(product);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 9. ดึงรายการสต็อกสินค้าและบริการทั้งหมด
router.get('/', async (req, res) => {
    try {
        const { category, status, search, scope } = req.query;
        let query = "SELECT * FROM products WHERE type IN ('PRODUCT', 'SERVICE')";
        const params = [];

        if (scope === 'RAW') {
            query += " AND (code IS NULL OR code NOT LIKE 'HMP-%')";
        }

        if (category && category !== 'ALL') {
            if (category === 'GENERAL_OR_SERVICE') {
                query += " AND (type = 'SERVICE' OR category IS NULL OR category NOT IN ('ขนมและของทานเล่น', 'แบบกระเป๋าและกระเช้า', 'สินค้าพรีเมียมและแก้วน้ำ'))";
            } else {
                query += ' AND category = ?';
                params.push(category);
            }
        }

        if (search && String(search).trim()) {
            query += ' AND (name LIKE ? OR code LIKE ? OR description LIKE ? OR category LIKE ?)';
            const pattern = `%${String(search).trim()}%`;
            params.push(pattern, pattern, pattern, pattern);
        }

        query += ' ORDER BY id ASC';
        let products = await db.allAsync(query, params);

        products = products.map(p => {
            const isService = p.type === 'SERVICE';
            const qty = isService ? 0 : (Number(p.quantity_on_hand) || 0);
            const minLevel = p.min_stock_level !== null && p.min_stock_level !== undefined ? Number(p.min_stock_level) : 5;
            let stockStatus = 'NORMAL';
            if (isService) {
                stockStatus = 'SERVICE';
            } else if (qty <= 0) {
                stockStatus = 'OUT_OF_STOCK';
            } else if (qty <= minLevel) {
                stockStatus = 'LOW_STOCK';
            }
            return {
                ...p,
                quantity_on_hand: qty,
                cost_price: Number(p.cost_price) || 0,
                unit_price: Number(p.unit_price) || 0,
                vat_rate: p.vat_rate !== undefined && p.vat_rate !== null ? Number(p.vat_rate) : 7,
                stock_status: stockStatus,
                stock_value: isService ? 0 : (Number(p.cost_price) || 0) * qty,
                retail_value: isService ? 0 : (Number(p.unit_price) || 0) * qty
            };
        });

        if (status && status !== 'ALL') {
            products = products.filter(p => p.stock_status === status);
        }

        const pg = parsePagination(req.query);
        const total = products.length;
        const pageRows = pg.enabled ? products.slice(pg.offset, pg.offset + pg.limit) : products;
        return sendPaginated(res, pageRows, total, pg);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
