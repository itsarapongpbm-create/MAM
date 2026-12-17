#!/usr/bin/env bash
# ==============================================================================
# MAM Automated Daily Backup Script for Linux Cloud VPS (Cron)
# ตัวอย่างการตั้ง Cron (รันทุกวันเวลา 02:00 น. ตามเวลาไทย):
#   chmod +x /srv/giftory/MAM/deploy/backup-cron.sh
#   crontab -e
#   0 2 * * * TZ=Asia/Bangkok /srv/giftory/MAM/deploy/backup-cron.sh >> /var/log/mam-backup.log 2>&1
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env.production"

if [ -f "${ENV_FILE}" ]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

cd "${PROJECT_DIR}"
export TZ=Asia/Bangkok
exec node "${PROJECT_DIR}/scripts/backup-db.js"
