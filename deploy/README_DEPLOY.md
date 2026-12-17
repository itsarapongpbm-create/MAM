# คู่มือการนำระบบ Giftory TH + MAM Omnichannel ขึ้น Cloud VPS

ชุดไฟล์ในโฟลเดอร์ `deploy/` นี้ออกแบบมาเพื่อรัน **หน้าร้าน (`giftoryth-admin`)**, **ระบบหลังบ้าน/สต็อกกลาง (`MAM`)**, **PostgreSQL 16**, **MinIO**, และ **Caddy Auto-HTTPS** บน Cloud VPS เครื่องเดียว (แนะนำสเปกขั้นต่ำ RAM 4GB / 2 vCPU / Ubuntu 24.04)

## 1. เตรียม DNS (Domain Records)
ชี้ DNS `A Record` ทั้งหมดไปยัง IP ของ VPS:
- `giftoryth.com` -> `<VPS_IP>`
- `www.giftoryth.com` -> `<VPS_IP>`
- `api.giftoryth.com` -> `<VPS_IP>` (หน้า Dashboard MAM + API + Webhook ของ Shopee / LINE)
- `images.giftoryth.com` -> `<VPS_IP>` (รูปสินค้า MinIO)

## 2. Clone ทั้ง 2 Repository บน VPS
```bash
mkdir -p /srv/giftory && cd /srv/giftory
git clone https://github.com/itsarapongpbm-create/MAM.git
git clone https://github.com/itsarapongpbm-create/giftory2027.git giftoryth-admin
```

## 3. ตั้งค่า Environment Variables
```bash
cd /srv/giftory/MAM/deploy
cp .env.production.example .env.production
nano .env.production
```
ตรวจสอบให้กรอกรหัสผ่านฐานข้อมูล, `MAM_INTEGRATION_API_KEY`, และ Key ที่ต้องการให้ครบ

## 4. รันระบบทั้งหมดและทำ Migration
```bash
docker compose --env-file .env.production -f docker-compose.omnichannel.yml up -d --build
docker exec omnichannel-giftoryth-web npx prisma db push
```

## 5. ตั้งค่า Webhook ในแต่ละแพลตฟอร์ม (เมื่อพร้อมเปิดใช้งาน)
- **Shopee Open Platform**:
  - Redirect URL: `https://api.giftoryth.com/api/shopee/callback`
  - Push Webhook URL: `https://api.giftoryth.com/api/shopee/webhook`
- **LINE Developers Console**:
  - Messaging API Webhook URL: `https://api.giftoryth.com/api/line/webhook`
  - LIFF Endpoint URL: `https://www.giftoryth.com` (นำ LIFF ID มาใส่ใน `NEXT_PUBLIC_LINE_LIFF_ID`)
- **จัดการช่องทางและผูก SKU**:
  - เข้าหน้า `https://api.giftoryth.com/channels/index.html`
  - เข้าหน้าจัดการออเดอร์ออนไลน์ที่ `https://api.giftoryth.com/orders/index.html`

## 6. ตั้งเวลาสำรองข้อมูลอัตโนมัติ (PostgreSQL + MinIO + Off-Site S3)
สำรองทั้งฐานข้อมูล PostgreSQL (บีบอัด `.sql.gz`) และไฟล์ใน MinIO (`giftory-products`, `giftory-documents`, `giftory-slips`) อัตโนมัติทุกคืนเวลา 02:00 น. พร้อมส่งออกนอกเครื่อง (Off-Site R2/S3 หากตั้งค่า `BACKUP_S3_*` ใน `.env.production`):
```bash
chmod +x /srv/giftory/MAM/deploy/backup-cron.sh
(crontab -l 2>/dev/null; echo "0 2 * * * TZ=Asia/Bangkok /srv/giftory/MAM/deploy/backup-cron.sh >> /var/log/mam-backup.log 2>&1") | crontab -
```
ทดสอบรันด้วยมือทันที:
```bash
/srv/giftory/MAM/deploy/backup-cron.sh
```

## 7. กู้คืนข้อมูลจาก Backup (Disaster Recovery Restore)
```bash
# 1. ดูรายการไฟล์สำรองที่มีอยู่
node scripts/restore-db.js --list

# 2. ทดสอบความสมบูรณ์และ SHA-256 โดยยังไม่ทับข้อมูลจริง
node scripts/restore-db.js --backup backup_YYYY-MM-DD_HHMMSS --dry-run

# 3. กู้คืนจริง (PostgreSQL + MinIO)
node scripts/restore-db.js --backup backup_YYYY-MM-DD_HHMMSS --target all --confirm
```
