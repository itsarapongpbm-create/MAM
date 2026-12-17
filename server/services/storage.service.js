/**
 * MinIO / S3 Object Storage Service (Hardened)
 * - Bucket Allowlist + Public vs Private Bucket Separation
 * - Strict Key Sanitization & Path Traversal Prevention
 * - File Type / MIME Validation
 */

const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    HeadBucketCommand,
    CreateBucketCommand,
    PutBucketPolicyCommand
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('../config/env');

const rawMinioHost = process.env.MINIO_ENDPOINT || '';
const minioPort = process.env.MINIO_API_PORT || 9000;
const s3Endpoint = process.env.S3_ENDPOINT || (
    rawMinioHost
        ? (rawMinioHost.startsWith('http://') || rawMinioHost.startsWith('https://')
            ? rawMinioHost
            : `http://${rawMinioHost}:${minioPort}`)
        : 'http://localhost:9000'
);
const rootUser = process.env.MINIO_ROOT_USER || 'minioadmin';
const rootPassword = process.env.MINIO_ROOT_PASSWORD || 'minioadmin123';

const BUCKET_PRODUCTS = process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products';
const BUCKET_DOCUMENTS = process.env.MINIO_BUCKET_DOCUMENTS || 'giftory-documents';
const BUCKET_SLIPS = process.env.MINIO_BUCKET_SLIPS || 'giftory-slips';
const defaultBucket = BUCKET_PRODUCTS;

// แยก Public Bucket (รูปสินค้าแสดงหน้าร้าน) กับ Private Bucket (เอกสารบัญชี, สลิปโอนเงิน)
const PUBLIC_BUCKETS = new Set([BUCKET_PRODUCTS]);
const PRIVATE_BUCKETS = new Set([BUCKET_DOCUMENTS, BUCKET_SLIPS]);
const ALLOWED_BUCKETS = new Set([...PUBLIC_BUCKETS, ...PRIVATE_BUCKETS]);

const FALLBACK_BASE_DIR = path.resolve(__dirname, '..', '..', 'public', 'assets', 'uploads');

const ALLOWED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.webp', '.gif',
    '.pdf', '.csv', '.xls', '.xlsx', '.doc', '.docx', '.txt'
]);

const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/csv',
    'text/plain',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);

const s3 = new S3Client({
    endpoint: s3Endpoint,
    region: 'us-east-1',
    credentials: {
        accessKeyId: rootUser,
        secretAccessKey: rootPassword
    },
    forcePathStyle: true
});

const ensuredBuckets = new Set();

function isAllowedBucket(bucket) {
    return typeof bucket === 'string' && ALLOWED_BUCKETS.has(bucket.trim());
}

function isPublicBucket(bucket) {
    return typeof bucket === 'string' && PUBLIC_BUCKETS.has(bucket.trim());
}

function sanitizePrefix(prefix = 'uploads') {
    const cleaned = String(prefix || 'uploads')
        .replace(/\\/g, '/')
        .split('/')
        .map(seg => seg.trim().replace(/[^a-zA-Z0-9_-]/g, ''))
        .filter(seg => seg && seg !== '.' && seg !== '..')
        .join('/');
    return cleaned || 'uploads';
}

function sanitizeObjectKey(key) {
    if (typeof key !== 'string' || !key.trim()) return null;
    if (key.includes('\0') || key.includes('\\') || /^[a-zA-Z]:/.test(key)) return null;

    const normalized = key.replace(/^\/+/, '');
    const segments = normalized.split('/');
    for (const seg of segments) {
        if (!seg || seg === '.' || seg === '..' || seg.includes('..')) {
            return null;
        }
    }
    return segments.join('/');
}

function resolveSafeFallbackPath(bucket, key) {
    if (!isAllowedBucket(bucket)) {
        const err = new Error('ไม่อนุญาตให้เข้าถึง Bucket นี้');
        err.statusCode = 400;
        throw err;
    }
    const safeKey = sanitizeObjectKey(key);
    if (!safeKey) {
        const err = new Error('ชื่อไฟล์หรือเส้นทาง (Key) ไม่ถูกต้อง');
        err.statusCode = 400;
        throw err;
    }

    const bucketDir = path.resolve(FALLBACK_BASE_DIR, bucket);
    const resolved = path.resolve(bucketDir, safeKey);
    if (resolved !== bucketDir && !resolved.startsWith(bucketDir + path.sep)) {
        const err = new Error('ตรวจพบเส้นทางไฟล์ไม่ปลอดภัย (Path Traversal Blocked)');
        err.statusCode = 400;
        throw err;
    }

    return { safeKey, resolved };
}

function validateUploadFile({ filename, mimetype }) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    const mime = String(mimetype || '').toLowerCase().split(';')[0].trim();

    if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
        const err = new Error(`ไม่อนุญาตให้อัปโหลดไฟล์นามสกุล "${ext || 'ไม่ระบุ'}" (อนุญาตเฉพาะรูปภาพ jpg/png/webp/gif, PDF, CSV, Excel, Word)`);
        err.statusCode = 400;
        throw err;
    }
    if (mime && mime !== 'application/octet-stream' && !ALLOWED_MIME_TYPES.has(mime)) {
        const err = new Error(`ชนิดไฟล์ (${mime}) ไม่ได้รับอนุญาตให้อัปโหลด`);
        err.statusCode = 400;
        throw err;
    }
    return { ext, mime: mime || 'application/octet-stream' };
}

/**
 * ตรวจสอบและสร้าง Bucket (ตั้งค่า Public Read เฉพาะ Public Bucket เท่านั้น — Private Bucket ห้ามตั้ง Public)
 */
async function ensureBucket(bucket = defaultBucket) {
    if (!isAllowedBucket(bucket)) {
        const err = new Error(`Bucket "${bucket}" ไม่ได้รับอนุญาตในระบบ`);
        err.statusCode = 400;
        throw err;
    }
    if (ensuredBuckets.has(bucket)) return;

    try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
        ensuredBuckets.add(bucket);
    } catch (err) {
        const statusCode = err?.$metadata?.httpStatusCode;
        const code = err?.name || err?.Code;
        if (statusCode === 404 || code === 'NotFound' || code === 'NoSuchBucket') {
            await s3.send(new CreateBucketCommand({ Bucket: bucket }));

            // ตั้งค่า Public Read Policy เฉพาะ Bucket สินค้าสาธารณะเท่านั้น (ห้ามเปิด public ให้เอกสาร/สลิป!)
            if (isPublicBucket(bucket)) {
                const policy = {
                    Version: '2012-10-17',
                    Statement: [
                        {
                            Effect: 'Allow',
                            Principal: { AWS: ['*'] },
                            Action: ['s3:GetObject'],
                            Resource: [`arn:aws:s3:::${bucket}/*`]
                        }
                    ]
                };
                try {
                    await s3.send(new PutBucketPolicyCommand({
                        Bucket: bucket,
                        Policy: JSON.stringify(policy)
                    }));
                } catch (_) {}
            }
            ensuredBuckets.add(bucket);
        } else {
            throw err;
        }
    }
}

/**
 * สุ่มชื่อไฟล์ใหม่เพื่อป้องกันชื่อซ้ำและป้องกันอักขระอันตราย
 */
function generateUniqueKey(originalFilename, prefix = 'uploads') {
    const ext = path.extname(originalFilename || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '';
    const safePrefix = sanitizePrefix(prefix);
    const timestamp = Date.now();
    const randomHex = crypto.randomBytes(6).toString('hex');
    return `${safePrefix}/${timestamp}-${randomHex}${safeExt}`;
}

/**
 * อัปโหลดไฟล์แบบ Buffer ตรงเข้าสู่ MinIO (พร้อม Local Fallback กรณี MinIO ปิดอยู่)
 */
async function uploadFile({ buffer, filename, mimetype, bucket = defaultBucket, prefix = 'uploads' }) {
    if (!isAllowedBucket(bucket)) {
        const err = new Error(`Bucket "${bucket}" ไม่ได้รับอนุญาต`);
        err.statusCode = 400;
        throw err;
    }
    const { mime } = validateUploadFile({ filename, mimetype });
    const key = generateUniqueKey(filename, prefix);
    const publicUrl = `/api/storage/${bucket}/${key}`;

    try {
        await ensureBucket(bucket);
        await s3.send(new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: buffer,
            ContentType: mime
        }));
    } catch (s3Err) {
        if (s3Err.statusCode === 400) throw s3Err;
        // Fallback บันทึกลงดิสก์แบบปลอดภัย (ผ่าน path containment check)
        const { resolved } = resolveSafeFallbackPath(bucket, key);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, buffer);
    }

    return {
        key,
        bucket,
        publicUrl,
        size: buffer.length
    };
}

/**
 * ดึงไฟล์จาก MinIO (หรือ Local Fallback) เพื่อส่งผ่าน Proxy Route /api/storage/:bucket/*
 */
async function getStorageObject({ bucket = defaultBucket, key }) {
    const { safeKey, resolved } = resolveSafeFallbackPath(bucket, key);

    try {
        const response = await s3.send(new GetObjectCommand({
            Bucket: bucket,
            Key: safeKey
        }));
        return {
            stream: response.Body,
            contentType: response.ContentType || 'application/octet-stream',
            contentLength: response.ContentLength
        };
    } catch (s3Err) {
        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
            const stat = fs.statSync(resolved);
            const ext = path.extname(resolved).toLowerCase();
            const mimeMap = {
                '.png': 'image/png',
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.gif': 'image/gif',
                '.webp': 'image/webp',
                '.pdf': 'application/pdf',
                '.csv': 'text/csv; charset=utf-8',
                '.txt': 'text/plain; charset=utf-8'
            };
            return {
                stream: fs.createReadStream(resolved),
                contentType: mimeMap[ext] || 'application/octet-stream',
                contentLength: stat.size
            };
        }
        throw s3Err;
    }
}

/**
 * สร้าง Presigned URL เพื่อให้ Frontend อัปโหลดไฟล์ตรงเข้า MinIO
 */
async function generatePresignedUploadUrl({ filename, mimetype, bucket = defaultBucket, prefix = 'uploads', expiresIn = 300 }) {
    if (!isAllowedBucket(bucket)) {
        const err = new Error(`Bucket "${bucket}" ไม่ได้รับอนุญาต`);
        err.statusCode = 400;
        throw err;
    }
    const { mime } = validateUploadFile({ filename, mimetype });
    const key = generateUniqueKey(filename, prefix);
    try {
        await ensureBucket(bucket);
    } catch (_) {}

    const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: mime
    });

    const uploadUrl = await getSignedUrl(s3, command, { expiresIn });
    const publicUrl = `/api/storage/${bucket}/${key}`;

    return {
        key,
        bucket,
        uploadUrl,
        publicUrl,
        expiresIn
    };
}

/**
 * ลบไฟล์ออกจาก MinIO (หรือ Local Fallback แบบปลอดภัย)
 */
async function deleteFile({ key, bucket = defaultBucket }) {
    const { safeKey, resolved } = resolveSafeFallbackPath(bucket, key);

    try {
        await s3.send(new DeleteObjectCommand({
            Bucket: bucket,
            Key: safeKey
        }));
    } catch (err) {
        if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
            fs.unlinkSync(resolved);
        } else {
            throw err;
        }
    }
    return { success: true, key: safeKey, bucket };
}

/**
 * ตรวจสอบความพร้อมของ MinIO Storage
 */
async function checkStorageHealth() {
    try {
        await s3.send(new HeadBucketCommand({ Bucket: defaultBucket }));
        return { status: 'OK', endpoint: s3Endpoint, bucket: defaultBucket };
    } catch (err) {
        ensuredBuckets.delete(defaultBucket);
        return { status: 'ERROR', error: err.message };
    }
}

module.exports = {
    s3,
    BUCKET_PRODUCTS,
    BUCKET_DOCUMENTS,
    BUCKET_SLIPS,
    ALLOWED_BUCKETS,
    PUBLIC_BUCKETS,
    PRIVATE_BUCKETS,
    isAllowedBucket,
    isPublicBucket,
    sanitizePrefix,
    sanitizeObjectKey,
    resolveSafeFallbackPath,
    validateUploadFile,
    ensureBucket,
    uploadFile,
    getStorageObject,
    generatePresignedUploadUrl,
    deleteFile,
    checkStorageHealth
};
