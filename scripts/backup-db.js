/**
 * Production-Grade Automated Backup System (PostgreSQL 16 + MinIO S3 + SQLite + Off-Site S3 Upload)
 * - Auto-detects Docker PostgreSQL containers (omnichannel-postgres-mam / giftory-postgres) or direct DATABASE_URL
 * - Compresses SQL dumps with gzip (.sql.gz)
 * - Backs up MinIO S3 buckets (products, documents, slips) via @aws-sdk/client-s3 + manifest with SHA-256
 * - Optional Off-Site sync to Cloudflare R2 / AWS S3 / Backblaze B2 via BACKUP_S3_* env vars
 * - Retention cleanup (default 30 days) + optional LINE Admin alert on failure
 */

require('../server/config/env');

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
    S3Client,
    ListObjectsV2Command,
    GetObjectCommand,
    PutObjectCommand
} = require('@aws-sdk/client-s3');
const { getBangkokParts } = require('../server/utils/datetime');

const backupRootDir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));
const retentionDays = Math.max(1, Number(process.env.BACKUP_RETENTION_DAYS) || 30);

function getBangkokTimestamp() {
    const p = getBangkokParts(new Date());
    return `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}`;
}

function sha256Buffer(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function findRunningDockerContainer(candidates) {
    try {
        const out = execFileSync('docker', ['ps', '--format', '{{.Names}}'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        });
        const running = new Set(out.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
        for (const name of candidates) {
            if (name && running.has(name)) return name;
        }
    } catch (_) {}
    return null;
}

function dumpPostgres({ label, containerCandidates, user, database, databaseUrl, targetDir }) {
    const outFile = path.join(targetDir, `${label}.sql.gz`);

    // 1) ลองผ่าน Docker Container ก่อน (รองรับทั้ง omnichannel-postgres-mam และ giftory-postgres)
    const container = findRunningDockerContainer(containerCandidates);
    if (container) {
        const rawDump = execFileSync('docker', ['exec', container, 'pg_dump', '-U', user, database], {
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        const gz = zlib.gzipSync(rawDump, { level: 6 });
        fs.writeFileSync(outFile, gz);
        return {
            status: 'OK',
            source: `docker:${container}`,
            file: outFile,
            sizeBytes: gz.length,
            sha256: sha256Buffer(gz)
        };
    }

    // 2) ลอง pg_dump ตรงผ่าน DATABASE_URL (กรณีมี postgresql-client บนเครื่อง)
    if (databaseUrl) {
        const rawDump = execFileSync('pg_dump', [databaseUrl], {
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        const gz = zlib.gzipSync(rawDump, { level: 6 });
        fs.writeFileSync(outFile, gz);
        return {
            status: 'OK',
            source: 'direct:pg_dump',
            file: outFile,
            sizeBytes: gz.length,
            sha256: sha256Buffer(gz)
        };
    }

    return { status: 'SKIPPED', reason: 'PostgreSQL container not running and pg_dump unavailable' };
}

function backupSqlite(targetDir) {
    const defaultDbPath = path.resolve(__dirname, '..', 'server', 'flowaccount.db');
    const sqliteSource = process.env.DB_PATH
        ? path.resolve(__dirname, '..', process.env.DB_PATH)
        : defaultDbPath;

    if (!fs.existsSync(sqliteSource)) {
        return { status: 'SKIPPED', reason: 'SQLite file not present' };
    }

    const raw = fs.readFileSync(sqliteSource);
    const gz = zlib.gzipSync(raw, { level: 6 });
    const outFile = path.join(targetDir, 'flowaccount_sqlite.db.gz');
    fs.writeFileSync(outFile, gz);
    return {
        status: 'OK',
        source: sqliteSource,
        file: outFile,
        sizeBytes: gz.length,
        sha256: sha256Buffer(gz)
    };
}

async function streamToBuffer(body) {
    if (!body) return Buffer.alloc(0);
    if (Buffer.isBuffer(body)) return body;
    if (typeof body.transformToByteArray === 'function') {
        return Buffer.from(await body.transformToByteArray());
    }
    const chunks = [];
    for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
}

async function backupMinioBuckets(targetDir) {
    const rawMinioHost = process.env.MINIO_ENDPOINT || '';
    const minioPort = process.env.MINIO_API_PORT || 9000;
    const endpoint = process.env.S3_ENDPOINT || (
        rawMinioHost
            ? (rawMinioHost.startsWith('http') ? rawMinioHost : `http://${rawMinioHost}:${minioPort}`)
            : 'http://localhost:9000'
    );
    const accessKeyId = process.env.MINIO_ROOT_USER || 'minioadmin';
    const secretAccessKey = process.env.MINIO_ROOT_PASSWORD || 'minioadmin123';

    const buckets = [
        process.env.MINIO_BUCKET_PRODUCTS || 'giftory-products',
        process.env.MINIO_BUCKET_DOCUMENTS || 'giftory-documents',
        process.env.MINIO_BUCKET_SLIPS || 'giftory-slips'
    ];
    if (process.env.WEB_S3_BUCKET) {
        buckets.push(process.env.WEB_S3_BUCKET);
    }

    const s3 = new S3Client({
        endpoint,
        region: 'us-east-1',
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: true
    });

    const minioTargetDir = path.join(targetDir, 'minio');
    const summary = { status: 'OK', endpoint, buckets: {}, totalFiles: 0, totalBytes: 0 };

    for (const bucket of buckets) {
        let count = 0;
        let bytes = 0;
        let continuationToken = undefined;
        try {
            do {
                const listed = await s3.send(new ListObjectsV2Command({
                    Bucket: bucket,
                    ContinuationToken: continuationToken
                }));
                for (const item of (listed.Contents || [])) {
                    if (!item.Key || item.Key.endsWith('/')) continue;
                    const objRes = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: item.Key }));
                    const buf = await streamToBuffer(objRes.Body);
                    const safeRel = item.Key.replace(/^\/+/, '').replace(/\.\./g, '_');
                    const destPath = path.join(minioTargetDir, bucket, safeRel);
                    fs.mkdirSync(path.dirname(destPath), { recursive: true });
                    fs.writeFileSync(destPath, buf);
                    count += 1;
                    bytes += buf.length;
                }
                continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
            } while (continuationToken);
            summary.buckets[bucket] = { status: 'OK', files: count, bytes };
            summary.totalFiles += count;
            summary.totalBytes += bytes;
        } catch (err) {
            summary.buckets[bucket] = { status: 'SKIPPED_OR_ERROR', error: err.message };
        }
    }

    // ถ้ามีไฟล์ Local Fallback uploads ในดิสก์ ให้สำรองไว้ด้วย
    const localFallbackDir = path.resolve(__dirname, '..', 'public', 'assets', 'uploads');
    if (fs.existsSync(localFallbackDir)) {
        const destLocalDir = path.join(targetDir, 'local-uploads');
        fs.cpSync(localFallbackDir, destLocalDir, { recursive: true });
        summary.localFallbackCopied = true;
    }

    return summary;
}

async function uploadOffsiteToS3(timestamp, targetDir, manifestFile, uploadedFiles) {
    const bucket = String(process.env.BACKUP_S3_BUCKET || '').trim();
    const accessKeyId = String(process.env.BACKUP_S3_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = String(process.env.BACKUP_S3_SECRET_ACCESS_KEY || '').trim();

    if (!bucket || !accessKeyId || !secretAccessKey) {
        return { status: 'SKIPPED', reason: 'BACKUP_S3_* not configured' };
    }

    const endpoint = String(process.env.BACKUP_S3_ENDPOINT || '').trim() || undefined;
    const region = String(process.env.BACKUP_S3_REGION || 'auto').trim();
    const prefix = String(process.env.BACKUP_S3_PREFIX || 'mam-backups').replace(/^\/+|\/+$/g, '');

    const client = new S3Client({
        endpoint,
        region,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: Boolean(endpoint)
    });

    const filesToPush = [...uploadedFiles, manifestFile].filter(f => f && fs.existsSync(f));
    const pushed = [];
    for (const filePath of filesToPush) {
        const rel = path.relative(targetDir, filePath).replace(/\\/g, '/');
        const key = `${prefix}/${timestamp}/${rel}`;
        const body = fs.readFileSync(filePath);
        await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: body
        }));
        pushed.push({ key, bytes: body.length });
    }

    return { status: 'OK', bucket, prefix: `${prefix}/${timestamp}`, uploadedCount: pushed.length, files: pushed };
}

function cleanupOldBackups() {
    const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
    const nowTime = Date.now();
    let deletedCount = 0;

    if (!fs.existsSync(backupRootDir)) return 0;

    for (const entry of fs.readdirSync(backupRootDir)) {
        const fullPath = path.join(backupRootDir, entry);
        const stat = fs.statSync(fullPath);
        if (nowTime - stat.mtimeMs > retentionMs) {
            fs.rmSync(fullPath, { recursive: true, force: true });
            deletedCount += 1;
        }
    }
    return deletedCount;
}

async function notifyLineOnFailure(message) {
    try {
        const { getLineConfig, pushLineMessage } = require('../server/services/line.service');
        const cfg = getLineConfig();
        if (cfg.configured && cfg.hasAdminTarget) {
            await pushLineMessage(cfg.adminUserId, [{ type: 'text', text: `[MAM BACKUP ALERT]\n${message}` }]);
        }
    } catch (_) {}
}

async function runBackup() {
    fs.mkdirSync(backupRootDir, { recursive: true });
    const timestamp = getBangkokTimestamp();
    const targetDir = path.join(backupRootDir, `backup_${timestamp}`);
    fs.mkdirSync(targetDir, { recursive: true });

    console.log('===============================================================');
    console.log(`   MAM Automated Backup [${timestamp} Asia/Bangkok]`);
    console.log(`   Target Directory: ${targetDir}`);
    console.log('===============================================================\n');

    const manifest = {
        timestamp,
        timezone: 'Asia/Bangkok',
        retentionDays,
        databases: {},
        storage: {},
        offsite: {}
    };
    const dbArtifactFiles = [];
    let anyDbBackedUp = false;

    // 1. PostgreSQL (MAM ERP)
    try {
        const mamPg = dumpPostgres({
            label: 'mam_postgres',
            containerCandidates: [
                process.env.POSTGRES_CONTAINER,
                'omnichannel-postgres-mam',
                'giftory-postgres'
            ],
            user: process.env.MAM_POSTGRES_USER || process.env.POSTGRES_USER || 'giftory_user',
            database: process.env.MAM_POSTGRES_DB || process.env.POSTGRES_DB || 'giftory_db',
            databaseUrl: process.env.DATABASE_URL || '',
            targetDir
        });
        manifest.databases.mam_postgres = mamPg;
        if (mamPg.status === 'OK') {
            anyDbBackedUp = true;
            dbArtifactFiles.push(mamPg.file);
            console.log(`1. [OK] MAM PostgreSQL (${mamPg.source}) -> ${(mamPg.sizeBytes / 1024).toFixed(1)} KB`);
        } else {
            console.log(`1. [SKIP] MAM PostgreSQL: ${mamPg.reason}`);
        }
    } catch (err) {
        manifest.databases.mam_postgres = { status: 'ERROR', error: err.message };
        console.error(`1. [ERROR] MAM PostgreSQL backup failed: ${err.message}`);
    }

    // 2. PostgreSQL (Storefront Web - optional)
    try {
        const webPg = dumpPostgres({
            label: 'web_postgres',
            containerCandidates: [process.env.WEB_POSTGRES_CONTAINER, 'omnichannel-postgres-web'],
            user: process.env.WEB_POSTGRES_USER || 'giftoryth',
            database: process.env.WEB_POSTGRES_DB || 'giftoryth',
            databaseUrl: '',
            targetDir
        });
        manifest.databases.web_postgres = webPg;
        if (webPg.status === 'OK') {
            dbArtifactFiles.push(webPg.file);
            console.log(`2. [OK] Web PostgreSQL (${webPg.source}) -> ${(webPg.sizeBytes / 1024).toFixed(1)} KB`);
        }
    } catch (err) {
        manifest.databases.web_postgres = { status: 'ERROR', error: err.message };
        console.warn(`2. [WARN] Web PostgreSQL backup error: ${err.message}`);
    }

    // 3. SQLite (Dev / Local DB)
    try {
        const sqliteRes = backupSqlite(targetDir);
        manifest.databases.sqlite = sqliteRes;
        if (sqliteRes.status === 'OK') {
            anyDbBackedUp = true;
            dbArtifactFiles.push(sqliteRes.file);
            console.log(`3. [OK] SQLite -> ${(sqliteRes.sizeBytes / 1024).toFixed(1)} KB`);
        } else {
            console.log(`3. [SKIP] SQLite: ${sqliteRes.reason}`);
        }
    } catch (err) {
        manifest.databases.sqlite = { status: 'ERROR', error: err.message };
        console.error(`3. [ERROR] SQLite backup failed: ${err.message}`);
    }

    // 4. MinIO S3 Object Storage (products, documents, slips)
    try {
        const minioRes = await backupMinioBuckets(targetDir);
        manifest.storage = minioRes;
        console.log(`4. [OK] MinIO Storage -> ${minioRes.totalFiles} files (${(minioRes.totalBytes / 1024).toFixed(1)} KB)`);
    } catch (err) {
        manifest.storage = { status: 'ERROR', error: err.message };
        console.warn(`4. [WARN] MinIO backup warning: ${err.message}`);
    }

    // 5. Write Manifest
    const manifestFile = path.join(targetDir, 'manifest.json');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8');

    // 6. Optional Off-Site S3 Upload (R2 / AWS S3 / Backblaze B2)
    try {
        const offsite = await uploadOffsiteToS3(timestamp, targetDir, manifestFile, dbArtifactFiles);
        manifest.offsite = offsite;
        fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8');
        if (offsite.status === 'OK') {
            console.log(`5. [OK] Off-Site S3 Upload -> ${offsite.bucket}/${offsite.prefix} (${offsite.uploadedCount} files)`);
        } else {
            console.log(`5. [SKIP] Off-Site S3 Upload: ${offsite.reason}`);
        }
    } catch (err) {
        manifest.offsite = { status: 'ERROR', error: err.message };
        console.error(`5. [ERROR] Off-Site S3 upload failed: ${err.message}`);
        await notifyLineOnFailure(`Off-Site S3 upload failed: ${err.message}`);
    }

    // 7. Retention Cleanup
    const deleted = cleanupOldBackups();
    console.log(`6. [OK] Cleanup: removed ${deleted} expired backups (> ${retentionDays} days).`);

    if (!anyDbBackedUp) {
        const msg = 'No database (PostgreSQL or SQLite) was backed up!';
        console.error(`\n[FAILED] ${msg}`);
        await notifyLineOnFailure(msg);
        process.exit(1);
    }

    console.log('\n===============================================================');
    console.log('   Backup Completed Successfully!');
    console.log('===============================================================');
    return manifest;
}

if (require.main === module) {
    runBackup().catch(async (err) => {
        console.error('[FATAL BACKUP ERROR]', err);
        await notifyLineOnFailure(err.message || String(err));
        process.exit(1);
    });
}

module.exports = { runBackup };
