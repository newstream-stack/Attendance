#!/bin/sh
# =============================================================
# 出缺勤管理系統 — Synology NAS 每日自動備份腳本
# 建議透過 DSM「控制台 → 任務排程表」每日 02:30 以 root 排程執行
# =============================================================
set -eu

DATA_DIR="${DATA_DIR:-/volume1/docker/attendance}"
BACKUP_DIR="${BACKUP_DIR:-/volume1/backups/attendance}"
DB_CONTAINER="${DB_CONTAINER:-attendance-db}"
DB_NAME="${POSTGRES_DB:-attendance}"
DB_USER="${POSTGRES_USER:-attendance_user}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

STAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "${BACKUP_DIR}/db" "${BACKUP_DIR}/uploads"

DB_BACKUP_FILE="${BACKUP_DIR}/db/attendance_${STAMP}.dump"
UPLOADS_BACKUP_FILE="${BACKUP_DIR}/uploads/uploads_${STAMP}.tar.gz"

echo "[$(date -Iseconds)] 開始備份 PostgreSQL (${DB_CONTAINER}/${DB_NAME})..."
docker exec "${DB_CONTAINER}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc --no-owner --no-acl > "${DB_BACKUP_FILE}"

# 驗證 dump 檔可正常讀取
docker exec -i "${DB_CONTAINER}" pg_restore --list < "${DB_BACKUP_FILE}" >/dev/null
echo "[$(date -Iseconds)] DB 備份完成並驗證通過：${DB_BACKUP_FILE}"

if [ -d "${DATA_DIR}/uploads" ]; then
  echo "[$(date -Iseconds)] 開始備份請假附件 (${DATA_DIR}/uploads)..."
  tar -czf "${UPLOADS_BACKUP_FILE}" -C "${DATA_DIR}" uploads
  echo "[$(date -Iseconds)] 附件備份完成：${UPLOADS_BACKUP_FILE}"
fi

# 清除超過保留天數的舊備份
find "${BACKUP_DIR}/db" -type f -name "*.dump" -mtime "+${RETENTION_DAYS}" -delete
find "${BACKUP_DIR}/uploads" -type f -name "*.tar.gz" -mtime "+${RETENTION_DAYS}" -delete

echo "[$(date -Iseconds)] 備份作業完成（保留 ${RETENTION_DAYS} 天）。"
