# GEMINI.md

# 出缺勤管理系統（Attendance System）

- **溝通語言**：繁體中文（zh-TW）
- **文件關係**：本檔案整合並延續既有 `CLAUDE.md`（保留不刪）之有效開發規範，並以實際程式碼盤點結果為準。若日後發現文件與程式碼不一致，須先向使用者回報再動手。

---

## 接手與維護原則

1. 保留現有技術架構與程式設計模式，不擅自重構、替換框架或改動既有業務邏輯。
2. 保留現有 UI、操作流程、所有功能、RBAC 權限控管與登入驗證機制。
3. 保留既有出勤工時、午休扣除、特約排程、補休早上、年假計算與報表邏輯。
4. 不得擅自修改資料庫結構，不得刪除現有資料或任何 Migration 紀錄。
5. 新增 schema 變更一律透過 Knex migration，禁止修改 `db/init/001_schema.sql`。

---

## 技術架構（實際程式碼現況）

- **Frontend**：React 18、TypeScript、Vite 5、Tailwind CSS 3、shadcn/ui（Radix UI）、React Router v6、TanStack Query v5、Zustand、React Hook Form、Zod、Axios、lucide-react
- **Backend**：Node.js 20、Express 4、TypeScript 5、Knex.js 3（僅 Query Builder，無 ORM）、Zod、bcryptjs、jsonwebtoken、helmet、cors、cookie-parser、multer + sharp（請假附件上傳與圖片壓縮）
- **Database**：PostgreSQL 16（`pg` driver，UUID 主鍵使用 `pgcrypto` `gen_random_uuid()`）
- **Auth**：JWT Access Token（15m，HS256，`type: 'access'`，僅存前端記憶體變數，禁止放 `localStorage`）+ Refresh Token（7d，HS256，`type: 'refresh'`，httpOnly cookie `refreshToken`，`COOKIE_SECURE` / `COOKIE_SAME_SITE` 依環境設定）
- **Email**：Resend API（`resend` 套件，使用 `RESEND_API_KEY`、`SMTP_FROM`、`FRONTEND_URL`；未設定 `RESEND_API_KEY` 時會略過寄信並記錄警告；`nodemailer` 為殘留未用依賴）
- **Dev / Deploy**：
  - 本地開發：`docker-compose.local.yml`（PostgreSQL 16 + pgAdmin 4）搭配本地前後端 dev server
  - Synology NAS 生產部署：`docker-compose.nas.yml` + `.env.nas.example` + `frontend/nginx.conf` + `scripts/nas-backup.sh`（詳見 `docs/NAS_DEPLOYMENT.md`）
  - 完整開發 Docker：`docker-compose.yml`（含 postgres、pgadmin、backend、frontend、mailhog，僅供舊本地開發參考）
  - 前端靜態部署：亦保留 `frontend/vercel.json` SPA rewrite 設定

---

## 常用指令

```bash
# 啟動本地 DB + pgAdmin（localhost:5432 / localhost:5050）
docker compose -f docker-compose.local.yml up -d

# 重置本地 DB（會清空所有資料，慎用）
docker compose -f docker-compose.local.yml down -v && docker compose -f docker-compose.local.yml up -d

# Backend（port 4000，health check: /health）
cd backend && npm run dev

# Frontend（port 3000）
cd frontend && npm run dev

# 執行 Knex Migrations（開發模式不會自動套用，須手動執行）
cd backend && npm run migrate
# 若需明確指定 DATABASE_URL：
cd backend && DATABASE_URL=postgres://attendance_user:change_me_in_production@localhost:5432/attendance npx knex --knexfile src/config/knexfile.ts migrate:latest

# 建立新 Migration（package.json 未設 alias，直接用 npx knex）
cd backend && npx knex --knexfile src/config/knexfile.ts migrate:make <migration_name> -x ts

# Rollback 上一批 Migration
cd backend && npx knex --knexfile src/config/knexfile.ts migrate:rollback

# Backend 建置（同時編譯 src 與 migrations 至 dist/）
cd backend && npm run build

# Backend 生產啟動（會自動先執行 dist/config/knexfile.js migrate:latest）
cd backend && npm start

# Frontend lint / build
cd frontend && npm run lint
cd frontend && npm run build
```

### 實際使用的環境變數

- **Backend（`backend/src/config/env.ts`、`app.ts`）**：
  - 必填：`DATABASE_URL`、`JWT_SECRET`
  - 選填：`PORT`（預設 `4000`）、`NODE_ENV`（預設 `development`）、`JWT_ACCESS_EXPIRES_IN`（`15m`）、`JWT_REFRESH_EXPIRES_IN`（`7d`）、`RESEND_API_KEY`、`SMTP_FROM`（`noreply@company.com`）、`FRONTEND_URL`（`http://localhost:3000`）、`CORS_ORIGIN`（逗號分隔白名單，未設時允許 reflection origin）、`COOKIE_SECURE`（預設依 `FRONTEND_URL` 是否為 HTTPS 或 `COOKIE_SAME_SITE=none` 判斷）、`COOKIE_SAME_SITE`（`lax` | `strict` | `none`，預設 `lax`）、`TRUST_PROXY`（生產預設 `1`，開發預設 `false`，決定 `req.ip` 信任之反代層數）
- **Frontend**：
  - `VITE_API_BASE_URL`（本地預設 `http://localhost:4000/api/v1`；NAS Nginx 同源反代建置為 `/api/v1`）

---

## 資料庫結構與 Migration 生命週期

- 初始 Schema：`db/init/001_schema.sql`（PostgreSQL 容器初次啟動由 `docker-entrypoint-initdb.d` 載入，**禁止修改做增量變更**）
- 初始 Seed：`db/init/002_seed.sql`（建立 6 種預設假別與初始管理員 `admin@company.com`，初始密碼 `Admin@1234`，首次登入強制改密碼）
- Knex 設定：`backend/src/config/knexfile.ts`（開發 TS 模式讀取 `../../migrations`，編譯 JS 模式讀取 `../migrations` 即 `dist/migrations`）

### 資料表總覽（初始 Schema + 17 個 Migrations）

- **初始表（`001_schema.sql`）**：
  - `users`（後續 migration 新增 `track_attendance`、`is_special_dispatch`；`department` 為名稱字串非 FK；採 `deleted_at` 軟刪除）
  - `allowed_ips`
  - `attendance_records`（後續新增 `is_late`）
  - `leave_types`（後續新增 `requires_attachment`，並於 `20260608000000` 新增 `official` 公假）
  - `leave_balances`（後續新增 `statutory_days_override`）
  - `leave_requests`（後續新增 `proxy_status`、`proxy_comment`、`proxy_acted_at`、`attachment_path`）
  - `leave_approvals`
  - `overtime_requests`、`overtime_approvals`
  - `proxy_assignments`
  - `public_holidays`
  - `notifications`（有查詢/已讀 API，目前尚無自動寫入邏輯）
  - `email_logs`（Schema 存在，目前程式碼未寫入）
- **Migration 新增表（`backend/migrations/`）**：
  - `departments`
  - `makeup_punch_rules`（單列全域設定）、`makeup_punch_requests`
  - `system_settings`（單列 `id = 1`，含 `work_start_time`、`work_end_time`、`late_tolerance_mins`、`hours_per_day`、`base_bonus_days`、`notification_cc_emails`）
  - `outing_records`（含 `outing_time`、`outing_type`：`公出` | `出差`）
  - `dispatch_dates`（含 `clock_in_time`、`clock_out_time`）、`dispatch_schedules`（`days_of_week` 逗號分隔 0–6）
  - `comp_morning_dates`、`comp_morning_schedules`

---

## 後端架構（`backend/src/`）

### 分層規範與現況

- **標準三層模式（新功能優先遵守）**：
  - `routes/*.routes.ts`：Zod 驗證（`validate({ body, query, params })`）、`authMiddleware`、`requireRole(...)`，委派給 service。
  - `services/*.service.ts`：業務邏輯，預期錯誤拋出 `new AppError(statusCode, message)`，由 `middleware/errorHandler.ts` 統一處理。
  - `repositories/*.repository.ts`：純 Knex 查詢，不含業務邏輯。
- **現況備註**：18 個路由模組中，10 個採完整三層（`auth`、`user`、`attendance`、`leave`、`overtime`、`department`、`makeupPunch`、`systemSettings`、`publicHoliday`、`outing`）；其餘 8 個較單純或報表型路由（`allowedIp`、`proxy`、`notification`、`report`、`dispatchDates`、`dispatchSchedules`、`compMorningDates`、`compMorningSchedules`）直接由 `routes/` 呼叫 `repositories/` 或 `db`。維持現況即可，勿擅自重構。
- **認證中介層**：各 router 檔案頂部統一 `router.use(authMiddleware)`；公開端點只放在 `auth.routes.ts`（`login`、`refresh`、`logout`、`forgot-password`、`reset-password`）。
- **API 前綴**：統一掛載於 `/api/v1/*`（共 18 組路由，見 `backend/src/app.ts`）；CORS 允許方法為 `GET, POST, PUT, DELETE, OPTIONS`（不含 `PATCH`）。
- **附件上傳**：`middleware/upload.ts`（multer memoryStorage，上限 10MB，允許 JPEG/PNG/WebP/PDF；圖片經 `sharp` 縮至 800×800、65% JPEG 存於 `uploads/leave-attachments/`）。

---

## 前端架構（`frontend/src/`）

```text
api/*.api.ts          — TanStack Query hooks (useQuery / useMutation) + 型別定義
api/client.ts         — Axios 實例、記憶體 accessToken、401 queue 自動 refresh
pages/*.tsx           — 頁面元件（共 31 支）
components/layouts/   — PrivateLayout、PublicLayout、Sidebar、TopBar
components/shared/    — ClockInCard、ConfirmDialog、DataTable、FormField、MonthCalendar、NotificationBell、PageSkeleton、StatusBadge
components/ui/        — shadcn/ui 基礎元件
store/authStore.ts    — Zustand auth 狀態（user、isLoading）
hooks/useAuth.ts      — authStore + login/logout/changePassword 封裝
router.tsx            — React Router 路由定義（PrivateRoute / PublicRoute / RootRedirect）
```

- 新增頁面流程：於 `api/` 建立 hooks → `pages/` 建立頁面 → `router.tsx` 註冊路由 → `components/layouts/Sidebar.tsx` 新增導覽項目（以 `roles` 陣列控制可見角色）。
- **App 初始化與恢復（`App.tsx`）**：啟動時以原生 `axios` 呼叫 `/auth/refresh` 恢復 session，並監聽 `visibilitychange`（切回前景）與 `online` 事件自動 refresh token 並 `invalidateQueries()`。
- **登入導向規則**：
  - `mustChangePassword === true` 強制導向 `/change-password`。
  - 登入後 `admin` 導向 `/admin/reports`，`manager` / `employee` 導向 `/dashboard`。
- **空目錄與未掛載頁面備註**：`features/` 與 `types/` 目前為空目錄；`AdminCompMorningDatesPage.tsx` 未掛載路由（實際整合在 `AdminUsersPage.tsx` 彈窗內）；`/proxy` 有路由但不在 Sidebar 中。

---

## 核心業務邏輯（嚴禁擅改）

1. **RBAC 權限**：三角色 `admin` > `manager` > `employee`。後端以 `requireRole()` 強制檢查，前端以 `Sidebar.tsx` `roles` 與元件條件渲染控制 UI。
2. **打卡與 IP 白名單**：上下班打卡皆檢查 `allowed_ips`（解析 `x-forwarded-for` 與 IPv4-mapped IPv6）；前端 `ClockInCard` 於上班後 1 分鐘內點擊下班會跳確認彈窗防誤觸。
3. **午休扣除與工時重算**：午休固定為 **12:30–13:30**（`backend/src/utils/workingDays.ts` `deductLunchBreak`）。適用範圍包含下班打卡、個人/全員打卡紀錄查詢、報表查詢（皆由原始 `clock_in` / `clock_out` 即時重算，不盲信欄位值）以及加班申請時數計算（扣午休後至少 30 分鐘）。
4. **遲到／早退／特殊排班優先順序（`attendance.service.ts`、`report.routes.ts`）**：
   - `track_attendance === false`：不計遲到與早退。
   - **補休早上**（特定日 `comp_morning_dates` 或週排程 `comp_morning_schedules`）：上班起算為 `13:30 + late_tolerance_mins`，當日不計早退。
   - **特約人員**（`is_special_dispatch === true`）：優先查 `dispatch_dates.clock_in_time` → fallback `dispatch_schedules` 對應星期 → 若非預定出勤日不計遲到；報表 CSV 僅列出其排程/例外日。
   - **一般員工**：依 `system_settings.work_start_time + late_tolerance_mins` 計遲到、`work_end_time` 計早退。
5. **年假計算（`backend/src/utils/annualLeave.ts`）**：依台灣勞基法第 38 條採**曆年制比例計算**（若到職週年落在年度內，依前後比例加權並無條件進位至小數第一位），支援管理員單人覆蓋法定天數（`statutory_days_override`）、直接設定配發分鐘數或手動調整。
6. **請假與代理人簽核流程**：
   - 支援半天假（240 分鐘）與自動排除週末及 `public_holidays` 計算工作日分鐘數。
   - 若指定 `work_proxy_user_id`：`proxy_status` 初始為 `pending` 並寄信通知代理人；代理人同意後才出現在主管待審清單，代理人拒絕則整張假單轉為 `rejected` 並通知申請人。
   - 主管核准後扣除 `requires_balance` 假別餘額；已核准假單取消時會回補餘額。
7. **加班與轉補休**：核准時若 `convert_to_comp === true`，於 transaction 內自動累加至該年度 `comp` 假別 `allocated_mins`。
8. **補打卡規則**：依 `makeup_punch_rules` 檢查申請期限（依工作日計算，排除週末與 `public_holidays`，截止至台北時間 23:59:59）、理由必填及防重複申請；核准後寫回 `attendance_records`。
9. **Email 通知**：透過 Resend API 發送歡迎信、密碼重設信、代理人確認/拒絕信，以及請假/加班/補打卡審核通知信（自動附加 `system_settings.notification_cc_emails` 為 CC）。

---

## 開發規範（延續自 CLAUDE.md）

- 保持回應精簡、直接給重點與實際程式碼／指令。
- 寫入或查詢日期時間一律注意 **Asia/Taipei（+08:00）** 時區處理，避免 UTC 跨日誤差。
- 後端輸入驗證統一用 Zod `validate()`，錯誤處理統一丟 `AppError`，查詢邏輯不混入 `routes/`（除既有已直接呼叫 repo 的模組外，新功能遵守三層架構）。
- 前端 API 呼叫一律走 `api/client.ts`（自動帶 Bearer token 與 401 refresh queue），並以 TanStack Query 管理 server state 與 cache invalidation。
