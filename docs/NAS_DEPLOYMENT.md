# Synology DS923+ 部署與維運手冊

本指南針對 **Synology DS923+（AMD Ryzen R1600 2C/4T x86-64、8GB ECC RAM、Btrfs、DSM Container Manager）** 設計，並考量 NAS 同時作為公司檔案伺服器、未來另部署 ERP 與 MySQL 的資源與隔離需求。

---

## 1. 架構與資源配置

```text
[員工瀏覽器]
   │  (HTTP :18080 或 DSM 反向代理 HTTPS :443 → 127.0.0.1:18080)
   ▼
[attendance-web]  Nginx Alpine (僅開放單一主機埠 18080)
   │  /         → React SPA 靜態檔
   │  /api/*    → 內部反代 http://attendance-backend:4000
   │  /health   → 內部反代 http://attendance-backend:4000/health
   ▼  (Docker 獨立橋接網路 attendance_net)
[attendance-backend]  Node 20 Alpine (不對外開放埠)
   ▼
[attendance-db]       PostgreSQL 16 Alpine (不對外開放埠)
```

| 容器 | 映像 | 主機埠 | CPU 權重 | RAM 上限 | 持久化掛載 |
| --- | --- | --- | --- | --- | --- |
| `attendance-web` | `nginx:alpine` | `18080:80` | `cpu_shares: 256` | `64 MB` | 無 |
| `attendance-backend` | `node:20-alpine` | 無（僅內部） | `cpu_shares: 512` | `384 MB`（Heap 上限 256MB） | `${DATA_DIR}/uploads:/app/uploads` |
| `attendance-db` | `postgres:16-alpine` | 無（僅內部） | `cpu_shares: 512` | `512 MB`（`shared_buffers=128MB`） | `${DATA_DIR}/postgres:/var/lib/postgresql/data` |

- **總記憶體硬上限**：**960 MB**（不到 8GB ECC RAM 的 12%，為 DSM、SMB 檔案服務與未來 ERP + MySQL 保留 > 7GB 空間）。
- **連接埠隔離**：僅使用 `18080`，完全避開 DSM (`5000/5001`)、Web (`80/443/8080`)、MySQL (`3306`)、PostgreSQL (`5432`) 與常見開發埠 (`3000/4000`)。
- **網路隔離**：使用獨立 `attendance_net`，未來 ERP 請另建 `erp_net`，資料庫均不對外映射埠號。

---

## 2. 前置準備（NAS 端）

透過 SSH 登入 NAS（或透過 File Station 建立目錄後再執行 `chattr`）：

```bash
# 1. 建立持久化目錄與備份目錄
sudo mkdir -p /volume1/docker/attendance/postgres \
              /volume1/docker/attendance/uploads/leave-attachments \
              /volume1/backups/attendance

# 2. Btrfs 最佳實踐：對「空的」PostgreSQL 資料目錄停用 Copy-on-Write (CoW)
#    可避免資料庫隨機寫入在 Btrfs 上產生嚴重碎片與 I/O 放大
#    注意：必須在 postgres 目錄尚為空時執行才有效
sudo chattr +C /volume1/docker/attendance/postgres
```

將專案原始碼放到 `/volume1/docker/attendance/app`（透過 `git clone` 或上傳）。

---

## 3. 設定環境變數

```bash
cd /volume1/docker/attendance/app
cp .env.nas.example .env

# 產生高強度隨機密鑰與密碼
openssl rand -hex 32   # 填入 JWT_SECRET
openssl rand -hex 16   # 填入 POSTGRES_PASSWORD
```

編輯 `.env`，依實際存取模式選擇下列設定：

### 情境 A：純公司內網 HTTP 直接存取（`http://<NAS-IP>:18080`）

```env
APP_PORT=18080
FRONTEND_URL=http://192.168.1.100:18080
CORS_ORIGIN=http://192.168.1.100:18080
COOKIE_SECURE=false
COOKIE_SAME_SITE=lax
TRUST_PROXY=127.0.0.1,::1,172.16.0.0/12
```

### 情境 B：透過 DSM 反向代理掛載 HTTPS 網域（強烈建議）

在 DSM「控制台 → 登入入口 → 進階 → 反向代理伺服器」新增規則：
- 來源：HTTPS、主機名稱 `attendance.company.com`、埠 `443`（或自訂 HTTPS 埠）
- 目的地：HTTP、`127.0.0.1`、埠 `18080`

`.env` 設定：

```env
APP_PORT=18080
FRONTEND_URL=https://attendance.company.com
CORS_ORIGIN=https://attendance.company.com
COOKIE_SECURE=true
COOKIE_SAME_SITE=lax
TRUST_PROXY=127.0.0.1,::1,172.16.0.0/12
```

> **打卡 IP 白名單安全提醒**：`attendance-web`（Nginx，`network_mode: host`）僅信任 `127.0.0.1` / `::1`（DSM 反向代理）傳來的 `X-Forwarded-For`，並對所有內網/外網直連自動忽略偽造 Header，將驗證後的單一 `$remote_addr` 轉送給後端。因此無論情境 A 或情境 B，`TRUST_PROXY` 皆保持預設 `127.0.0.1,::1,172.16.0.0/12` 即可。部署完成後請至管理員「IP 白名單」頁面透過「偵測目前 IP」確認回報為真實內網/外網來源 IP（而非 `127.0.0.1` 或 `172.x.x.x`）。

---

## 4. 啟動部署（Container Manager）

### 方式一：SSH 指令（推薦，可直接看建置日誌）

```bash
cd /volume1/docker/attendance/app
sudo docker compose -p attendance -f docker-compose.nas.yml up -d --build

# 確認三個容器皆為 healthy
sudo docker compose -p attendance -f docker-compose.nas.yml ps
curl -s http://127.0.0.1:18080/health
```

### 方式二：DSM Container Manager 圖形介面

1. 開啟 **Container Manager → 專案 → 新增**。
2. 專案名稱填 `attendance`，路徑選 `/volume1/docker/attendance/app`。
3. 來源選「使用現有 `docker-compose.yml`」時，將 `docker-compose.nas.yml` 複製或改名為 `compose.yaml`（或在 CLI 直接指定 `-f docker-compose.nas.yml`）。
4. 啟動後於「容器」分頁確認 `attendance-db`、`attendance-backend`、`attendance-web` 皆正常運行。

> 後端生產啟動（`npm start`）會自動執行所有 Knex migrations。

---

## 5. 首次上線檢查清單

1. 開啟系統網址，以初始管理員登入：
   - Email：`admin@company.com`
   - 初始密碼：`Admin@1234`（首次登入強制修改密碼）
2. 進入「**打卡 IP 管理**」新增公司內網網段或出口 IP（注意：若走純內網，員工來源 IP 為各電腦的內網 IP，或確認 NAT 後實際看到之 IP；可先試打一次卡從錯誤訊息查看系統實際收到的 IP）。
3. 若需從原本外部主機搬移既有資料，請先從舊 DB 匯出並匯入：

```bash
# 在舊主機匯出
pg_dump "$OLD_DATABASE_URL" -Fc --no-owner --no-acl -f attendance_migrate.dump

# 複製到 NAS 後，先停止 backend 再還原，完成後重啟 backend 套用 migration
sudo docker stop attendance-backend
sudo docker exec -i attendance-db pg_restore -U attendance_user -d attendance --clean --if-exists --no-owner --no-acl < attendance_migrate.dump
sudo docker start attendance-backend
```

4. 若舊主機已有請假附件，將舊 `backend/uploads/leave-attachments/*` 複製到 `/volume1/docker/attendance/uploads/leave-attachments/`。

---

## 6. 資料備份與還原

PostgreSQL 運行中**不可直接複製** `/volume1/docker/attendance/postgres` 檔案作為唯一備份（可能因寫入中造成資料頁損毀），請改用內附腳本進行邏輯一致性備份：

1. 在 DSM 開啟「**控制台 → 任務排程表 → 新增 → 排程任務 → 使用者定義指令碼**」。
2. 使用者選 `root`，排程設為每日 `02:30`。
3. 任務設定指令碼填入：

```bash
POSTGRES_DB=attendance POSTGRES_USER=attendance_user /volume1/docker/attendance/app/scripts/nas-backup.sh
```

4. 搭配 **Synology Hyper Backup** 將 `/volume1/backups/attendance` 定期備份至外接 USB 硬碟或異地／雲端空間（符合 3-2-1 備份原則）。

### 災難還原指令

```bash
sudo docker stop attendance-backend
sudo docker exec -i attendance-db pg_restore -U attendance_user -d attendance --clean --if-exists --no-owner --no-acl < /volume1/backups/attendance/db/attendance_YYYYMMDD_HHMMSS.dump
sudo tar -xzf /volume1/backups/attendance/uploads/uploads_YYYYMMDD_HHMMSS.tar.gz -C /volume1/docker/attendance
sudo docker start attendance-backend
```

---

## 7. 更新版本流程

```bash
cd /volume1/docker/attendance/app
# 先執行一次備份
sudo /volume1/docker/attendance/app/scripts/nas-backup.sh

# 拉取新程式碼並重建容器（不影響資料庫與附件）
git pull
sudo docker compose -f docker-compose.nas.yml up -d --build
```

---

## 8. 未來 ERP 與 MySQL 共存建議

- 記憶體規劃（總計 8GB ECC）：
  - DSM + SMB 檔案服務 + Btrfs 快取：預留 ~3.5 GB
  - 出缺勤系統（本專案）：上限 `0.96 GB`
  - 未來 ERP + MySQL：建議限制在 `2.5–3.0 GB`（MySQL `innodb_buffer_pool_size` 設 `512M–1G`，容器 `mem_limit: 1536m–2g`）
- 未來 ERP 使用獨立資料夾（`/volume1/docker/erp`）、獨立網路（`erp_net`）、獨立對外埠（例如 `18081`），MySQL `3306` 同樣不對外開放。
