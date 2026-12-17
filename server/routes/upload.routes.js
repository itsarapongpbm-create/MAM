/**
 * File & Media Upload Routes (MinIO / S3 Storage - Hardened)
 * Endpoint: /api/upload
 * - Strict File Extension & MIME Filter (blocks HTML/SVG/JS/Executable uploads)
 * - Bucket Allowlist & Prefix Sanitization
 */

const express = require('express');
const router = express.Router();
const multer = require('multer');
const {
    uploadFile,
    generatePresignedUploadUrl,
    deleteFile,
    isAllowedBucket,
    sanitizePrefix,
    validateUploadFile
} = require('../services/storage.service');
const { requireRole } = require('../middleware/auth.middleware');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 15 * 1024 * 1024 // จำกัด 15 MB
    },
    fileFilter: (_req, file, cb) => {
        try {
            validateUploadFile({ filename: file.originalname, mimetype: file.mimetype });
            cb(null, true);
        } catch (err) {
            cb(err, false);
        }
    }
});

function handleSingleUpload(req, res, next) {
    upload.single('file')(req, res, (err) => {
        if (err) {
            const status = err.statusCode || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
            const message = err.code === 'LIMIT_FILE_SIZE'
                ? 'ขนาดไฟล์เกินกำหนด (สูงสุด 15 MB)'
                : (err.message || 'ไฟล์ที่อัปโหลดไม่ถูกต้อง');
            return res.status(status).json({ error: message });
        }
        return next();
    });
}

/**
 * 1. อัปโหลดไฟล์ตรงเข้า MinIO ผ่าน Backend
 * POST /api/upload
 */
router.post('/', handleSingleUpload, async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'กรุณาแนบไฟล์ที่ต้องการอัปโหลด' });
        }

        const bucket = String(req.body.bucket || req.query.bucket || process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products').trim();
        if (!isAllowedBucket(bucket)) {
            return res.status(400).json({ error: 'Bucket ที่ระบุไม่ได้รับอนุญาต' });
        }
        const prefix = sanitizePrefix(req.body.prefix || req.query.prefix || 'products');

        const result = await uploadFile({
            buffer: req.file.buffer,
            filename: req.file.originalname,
            mimetype: req.file.mimetype,
            bucket,
            prefix
        });

        res.status(201).json({
            message: 'อัปโหลดไฟล์สำเร็จ',
            url: result.publicUrl,
            fileUrl: result.publicUrl,
            ...result
        });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Upload Error:', err.message);
        res.status(status).json({ error: err.message || 'เกิดข้อผิดพลาดในการอัปโหลดไฟล์' });
    }
});

/**
 * 2. ขอ Presigned URL สำหรับ Direct Upload
 * POST /api/upload/presigned-url
 */
router.post('/presigned-url', async (req, res) => {
    try {
        const { filename, mimetype, bucket, prefix } = req.body || {};
        if (!filename) {
            return res.status(400).json({ error: 'กรุณาระบุชื่อไฟล์ (filename)' });
        }

        const targetBucket = String(bucket || process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products').trim();
        if (!isAllowedBucket(targetBucket)) {
            return res.status(400).json({ error: 'Bucket ที่ระบุไม่ได้รับอนุญาต' });
        }

        const result = await generatePresignedUploadUrl({
            filename,
            mimetype,
            bucket: targetBucket,
            prefix: sanitizePrefix(prefix || 'products')
        });

        res.json(result);
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Presigned URL Error:', err.message);
        res.status(status).json({ error: err.message || 'ไม่สามารถสร้าง Presigned URL ได้' });
    }
});

/**
 * 3. ลบไฟล์ออกจาก MinIO (จำกัดเฉพาะ ADMIN / ACCOUNTANT)
 * DELETE /api/upload
 */
router.delete('/', requireRole('ADMIN', 'ACCOUNTANT'), async (req, res) => {
    try {
        const { key, bucket } = req.body || {};
        if (!key) {
            return res.status(400).json({ error: 'กรุณาระบุ key ของไฟล์ที่ต้องการลบ' });
        }

        const targetBucket = String(bucket || process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products').trim();
        if (!isAllowedBucket(targetBucket)) {
            return res.status(400).json({ error: 'Bucket ที่ระบุไม่ได้รับอนุญาต' });
        }

        const result = await deleteFile({
            key,
            bucket: targetBucket
        });

        res.json({ message: 'ลบไฟล์สำเร็จ', ...result });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Delete File Error:', err.message);
        res.status(status).json({ error: err.message || 'ไม่สามารถลบไฟล์ได้' });
    }
});

module.exports = router;
