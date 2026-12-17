/**
 * Disaster Recovery & Database Restore Script (PostgreSQL 16 + SQLite + MinIO)
 *
 * Usage:
 *   node scripts/restore-db.js --list
 *   node scripts/restore-db.js --backup backup_2026-12-15_020000 --dry-run
 *   node scripts/restore-db.js --backup backup_2026-12-15_020000 --target sqlite --confirm
 *   node scripts/restore-db.js --backup backup_2026-12-15_020000 --target postgres --confirm
 *   node scripts/restore-db.js --backup backup_2026-12-15_020000 --target all --confirm
 */

require('../server/config/env');

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

const backupRootDir = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'));

function parseArgs(argv) {
    const args = { list: false, dryRun: false, confirm: false, backup: '', target: 'auto' };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--list') args.list = true;
        else if (a === '--dry-run') args.dryRun = true;
        else if (a === '--confirm') args.confirm = true;
        else if (a === '--backup' && argv[i + 1]) args.backup = argv[++i];
        else if (a === '--target' && argv[i + 1]) args.target = argv[++i].toLowerCase();
    }
    return args;
}

function sha256Buffer(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function listAvailableBackups() {
    if (!fs.existsSync(backupRootDir)) return [];
    return fs.readdirSync(backupRootDir)
        .filter(name => name.startsWith('backup_') && fs.statSync(path.join(backupRootDir, name)).isDirectory())
        .sort()
        .reverse();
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

function verifyArtifact(filePath, expectedSha256 = null) {
    if (!fs.existsSync(filePath)) return { ok: false, reason: 'File not found' };
    const buf = fs.readFileSync(filePath);
    const actualSha = sha256Buffer(buf);
    if (expectedSha256 && actualSha !== expectedSha256) {
        return { ok: false, reason: `SHA-256 mismatch (expected ${expectedSha256}, got ${actualSha})` };
    }
    // ทดสอบแตกไฟล์ gzip ว่าไม่เสียหาย
    const raw = zlib.gunzipSync(buf);
    return { ok: true, gzBytes: buf.length, rawBytes: raw.length, rawBuffer: raw };
}

function restorePostgres(sqlBuffer) {
    const user = process.env.MAM_POSTGRES_USER || process.env.POSTGRES_USER || 'giftory_user';
    const database = process.env.MAM_POSTGRES_DB || process.env.POSTGRES_DB || 'giftory_db';
    const container = findRunningDockerContainer([
        process.env.POSTGRES_CONTAINER,
        'omnichannel-postgres-mam',
        'giftory-postgres'
    ]);

    if (container) {
        execFileSync('docker', ['exec', '-i', container, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database], {
            input: sqlBuffer,
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['pipe', 'inherit', 'inherit']
        });
        return { restoredTo: `docker:${container}` };
    }

    if (process.env.DATABASE_URL) {
        execFileSync('psql', ['-v', 'ON_ERROR_STOP=1', process.env.DATABASE_URL], {
            input: sqlBuffer,
            maxBuffer: 256 * 1024 * 1024,
            stdio: ['pipe', 'inherit', 'inherit']
        });
        return { restoredTo: 'direct:psql' };
    }

    throw new Error('ไม่พบ PostgreSQL Docker container ที่ทำงานอยู่ และไม่พบคำสั่ง psql + DATABASE_URL');
}

function restoreSqlite(dbBuffer) {
    if (!dbBuffer.slice(0, 15).toString('utf8').includes('SQLite format 3')) {
        throw new Error('ไฟล์ที่แตกออกมาไม่ใช่ไฟล์ฐานข้อมูล SQLite 3 ที่ถูกต้อง');
    }
    const defaultDbPath = path.resolve(__dirname, '..', 'server', 'flowaccount.db');
    const targetDb = process.env.DB_PATH
        ? path.resolve(__dirname, '..', process.env.DB_PATH)
        : defaultDbPath;

    fs.mkdirSync(path.dirname(targetDb), { recursive: true });
    let safetyCopy = null;
    if (fs.existsSync(targetDb)) {
        safetyCopy = `${targetDb}.pre-restore-${Date.now()}.bak`;
        fs.copyFileSync(targetDb, safetyCopy);
    }

    const tmpTarget = `${targetDb}.restoring`;
    fs.writeFileSync(tmpTarget, dbBuffer);
    fs.renameSync(tmpTarget, targetDb);
    return { targetDb, safetyCopy };
}

async function restoreMinioFiles(backupFolder) {
    const minioDir = path.join(backupFolder, 'minio');
    if (!fs.existsSync(minioDir)) return { restoredFiles: 0, skipped: true };

    const endpoint = process.env.S3_ENDPOINT || 'http://localhost:9000';
    const s3 = new S3Client({
        endpoint,
        region: 'us-east-1',
        credentials: {
            accessKeyId: process.env.MINIO_ROOT_USER || 'minioadmin',
            secretAccessKey: process.env.MINIO_ROOT_PASSWORD || 'minioadmin123'
        },
        forcePathStyle: true
    });

    let count = 0;
    const buckets = fs.readdirSync(minioDir).filter(b => fs.statSync(path.join(minioDir, b)).isDirectory());

    async function walk(bucket, dir, relPrefix = '') {
        for (const entry of fs.readdirSync(dir)) {
            const full = path.join(dir, entry);
            const rel = relPrefix ? `${relPrefix}/${entry}` : entry;
            if (fs.statSync(full).isDirectory()) {
                await walk(bucket, full, rel);
            } else {
                const body = fs.readFileSync(full);
                await s3.send(new PutObjectCommand({ Bucket: bucket, Key: rel, Body: body }));
                count += 1;
            }
        }
    }

    for (const bucket of buckets) {
        await walk(bucket, path.join(minioDir, bucket));
    }
    return { restoredFiles: count, buckets };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const available = listAvailableBackups();

    if (args.list || !args.backup) {
        console.log(`Available backups in ${backupRootDir}:`);
        if (available.length === 0) {
            console.log('  (none)');
        } else {
            available.forEach((b, i) => console.log(`  ${i + 1}. ${b}`));
        }
        if (!args.backup) {
            console.log('\nUsage: node scripts/restore-db.js --backup <folder_name> [--target auto|postgres|sqlite|minio|all] [--dry-run | --confirm]');
        }
        return;
    }

    const folderPath = path.isAbsolute(args.backup) ? args.backup : path.join(backupRootDir, args.backup);
    if (!fs.existsSync(folderPath)) {
        throw new Error(`Backup folder not found: ${folderPath}`);
    }

    const manifestPath = path.join(folderPath, 'manifest.json');
    const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};

    const pgFile = path.join(folderPath, 'mam_postgres.sql.gz');
    const sqliteFile = path.join(folderPath, 'flowaccount_sqlite.db.gz');

    const wantPg = args.target === 'postgres' || args.target === 'all' || (args.target === 'auto' && fs.existsSync(pgFile));
    const wantSqlite = args.target === 'sqlite' || args.target === 'all' || (args.target === 'auto' && !wantPg && fs.existsSync(sqliteFile));
    const wantMinio = args.target === 'minio' || args.target === 'all';

    console.log(`=== MAM Disaster Recovery Restore (${args.dryRun ? 'DRY-RUN VERIFY' : 'LIVE RESTORE'}) ===`);
    console.log(`Source: ${folderPath}`);

    let pgCheck = null;
    if (wantPg && fs.existsSync(pgFile)) {
        pgCheck = verifyArtifact(pgFile, manifest?.databases?.mam_postgres?.sha256 || null);
        if (!pgCheck.ok) throw new Error(`PostgreSQL backup verification failed: ${pgCheck.reason}`);
        console.log(`  [VERIFY OK] mam_postgres.sql.gz -> ${(pgCheck.rawBytes / 1024).toFixed(1)} KB SQL`);
    }

    let sqliteCheck = null;
    if (wantSqlite && fs.existsSync(sqliteFile)) {
        sqliteCheck = verifyArtifact(sqliteFile, manifest?.databases?.sqlite?.sha256 || null);
        if (!sqliteCheck.ok) throw new Error(`SQLite backup verification failed: ${sqliteCheck.reason}`);
        console.log(`  [VERIFY OK] flowaccount_sqlite.db.gz -> ${(sqliteCheck.rawBytes / 1024).toFixed(1)} KB DB`);
    }

    if (args.dryRun) {
        console.log('\n[DRY-RUN COMPLETE] Backup archives and checksums verified successfully. No live data was modified.');
        return;
    }

    if (!args.confirm) {
        console.error('\n[SAFETY STOP] Refusing to overwrite live database without --confirm flag.');
        console.error('Re-run with --confirm (or --dry-run to verify only).');
        process.exit(1);
    }

    if (pgCheck) {
        const res = restorePostgres(pgCheck.rawBuffer);
        console.log(`  [RESTORED] PostgreSQL restored to ${res.restoredTo}`);
    }
    if (sqliteCheck) {
        const res = restoreSqlite(sqliteCheck.rawBuffer);
        console.log(`  [RESTORED] SQLite restored to ${res.targetDb}${res.safetyCopy ? ` (safety backup: ${path.basename(res.safetyCopy)})` : ''}`);
    }
    if (wantMinio) {
        const res = await restoreMinioFiles(folderPath);
        console.log(`  [RESTORED] MinIO files restored: ${res.restoredFiles}`);
    }

    console.log('\nRestore completed successfully!');
}

main().catch(err => {
    console.error('[RESTORE ERROR]', err.message);
    process.exit(1);
});
