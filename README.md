# 原創分發台

一個只為「本人拍攝、本人剪輯、本人持有發布權」內容設計的本地多平台視頻分發 MVP。

它不會下載、去水印或搬運他人的視頻，也不保存平台密碼和 Cookie。抖音、快手、B站只在獲得官方應用權限並完成 OAuth 後調用官方接口；視頻號、小紅書以及任何未配置成功的平台會生成任務包，交由你在官方客戶端發布。

## 已實現

- 原始母版上傳及 HTTPS 對象存儲連結導入，最大 4GB。
- FFprobe 媒體資訊提取、SHA-256 去重和不可變母版追溯。
- 七項原創與權利確認硬門檻，未完成不能轉碼、審核或發布。
- FFmpeg 生成 1080×1920 短視頻、B站版本和 1080×1440 封面。
- 五平台帳號、逐平台文案覆蓋、北京時間排期和發布冪等。
- 視頻號、小紅書及自動降級平台的 ZIP 任務包和作品連結回填。
- 抖音官方普通/分片上傳與創建視頻流程。
- 快手官方初始化、分片上傳、完成上傳和發布流程。
- B站獲批後端點配置式適配器；沒有專屬接口配置時安全降級為任務包。
- OAuth state 簽名、AES-256-GCM Token 加密、Token 刷新、角色守衛和審計記錄。
- BullMQ 重試、任務恢復掃描，以及單平台故障隔離。

## 本地啟動

目前工作機未安裝 Docker 和 FFmpeg。最簡單的方式是先安裝 Docker Desktop，然後：

```powershell
Copy-Item .env.example .env
```

在 `.env` 中把 `CREDENTIAL_ENCRYPTION_KEY` 換成 Base64 編碼的 32 字節隨機密鑰。可以使用任何可信的密鑰生成工具；不要提交 `.env`。

```powershell
docker compose up --build
```

打開：

- Web 控制台：<http://localhost:3000>
- API 健康檢查：<http://localhost:4000/api/health>
- MinIO 控制台：<http://localhost:9001>

首次啟動會建立資料表，並預置五個「我的平台」帳號。前三個是自動模式，但在 OAuth 尚未配置時仍會安全生成任務包。

## 不使用 Docker 的開發方式

需要 Node.js 22、pnpm、PostgreSQL、Redis、MinIO 和 FFmpeg：

```powershell
pnpm install
pnpm db:generate
pnpm db:push
pnpm db:seed
pnpm dev
```

## 執行模式

`PLATFORM_EXECUTION_MODE` 有三個明確值：

- `manual`：默認。所有平台均生成任務包，最安全。
- `sandbox`：三個自動平台生成帶 `simulated: true` 的平台審核狀態，僅供測試，不會冒充真實發布。
- `live`：只有已配置官方應用、有效 OAuth Token 和接口端點的平台才會真實提交；缺失配置會降級為任務包。

切換到 `live` 前，必須先在平台控制台取得相應發布權限。抖音需要 `video.create.bind`，快手需要 `user_video_publish`。B站的上傳與稿件發布 URL 必須以獲批應用文檔為準配置 `BILIBILI_UPLOAD_URL` 和 `BILIBILI_PUBLISH_URL`，不能猜測或使用非官方接口。

## 主要操作流程

1. 在「原創素材」上傳無水印母版，填寫拍攝和剪輯資訊。
2. 逐項確認本人拍攝、本人剪輯、完整發布權以及音樂、肖像、場地和第三方素材權利。
3. Worker 生成平台成品；在作品詳情下載預覽。
4. 選擇平台帳號，必要時覆蓋標題、描述和話題，然後審核排期。
5. 自動平台進入平台審核；人工平台下載任務包，在官方客戶端發布後回填作品連結。
6. 在「審計記錄」按母版摘要追溯整個發布過程。

## 服務結構

- `apps/web`：Next.js 管理介面。
- `apps/api`：NestJS API、OAuth、入庫、審核排期與任務操作。
- `apps/worker`：BullMQ 媒體處理、任務包和平台發布 Worker。
- `packages/core`：原創權利門檻、狀態約束、平台規則和憑據加密。
- `packages/database`：Prisma/PostgreSQL 資料模型。
- `packages/storage`：MinIO/S3 對象存儲封裝。

## 安全與已知邊界

- 本地角色 Header 僅供單機試用；部署到多人或公網環境前，關閉 `ALLOW_ROLE_HEADER` 並接入真正的身份系統。
- 平台接口、字段和審核要求可能變更。每次啟用 `live` 前，應以對應應用後台的最新官方文檔做一次沙盒驗證。
- 定時時間代表開始向平台提交，不保證作品在該秒公開；最終時間由上傳耗時和平台審核決定。
- 平台審核中的狀態輪詢/Webhook 接口因權限和應用文檔差異保留在適配層，取得正式應用後應補充該應用可用的精確查詢能力。
