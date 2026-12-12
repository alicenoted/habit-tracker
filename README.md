# 📒 生活習慣紀錄（LINE Bot + 網頁）

做完一件事 → 傳給 LINE Bot → 自動分類存檔 → 網頁看頻率、修正錯誤。
用來追蹤生活習慣多久做一次：運動、倒垃圾、買菜、買肉、讀書、工作……（分類可自訂）。

```
你（LINE）──「跑步 30分鐘」──▶ LINE 平台 ──webhook──▶ 本服務 ──▶ SQLite
                                                   │
你（瀏覽器）◀──── 總覽／紀錄編輯／分類管理 ────────────┘
```

## 功能

**LINE Bot**
- 直接打字就記錄，會自動判斷：
  - **分類**：用關鍵字比對（「跑步」→ 運動、「豬肉」→ 買肉），可在網頁自訂
  - **時間**：`昨天`、`前天`、`昨晚`、`12/8`、`21:00`、`早上7點半`、`下午三點`；沒寫就是現在
  - **時長**：`30分鐘`、`1小時`、`1個半小時`、`半小時`、`2h 30min`
  - **金額**：`350元`、`$1,250`、`花了 200`；分類可設定「沒寫單位的數字」，所以 `買菜 350` 也行
- 回覆「本週第幾次、距上次幾天、每週目標達成了沒」
- 回覆附按鈕：**✏️ 改分類**、**↩️ 復原**；認不出分類時直接跳出分類按鈕讓你選
- 指令：`今天`、`本週`、`本月`、`復原`、`分類`、`網址`（取得網頁登入連結）、`我的ID`、`說明`

**網頁**（不用密碼：在 LINE 傳「網址」拿一次性登入連結，登入後記住一年）
- 總覽：每個習慣本週次數／每週目標進度、上次是幾天前、平均幾天一次、「比平常久了」提醒、每日熱度圖（點格子看當天紀錄）
- 紀錄：依分類／日期／關鍵字篩選，點一筆就能改分類、時間、備註、時長、金額或刪除；也可手動新增
- 分類：新增／修改／封存分類、關鍵字、每週目標

## 範例

| 傳給 LINE | 存成 |
|---|---|
| `倒垃圾` | 🗑️ 倒垃圾，現在 |
| `跑步 5公里 30分鐘` | 🏃 運動，備註「跑步 5公里」，30 分鐘 |
| `買菜 350` | 🥬 買菜，$350 |
| `昨天 21:00 買肉 豬肉 280元` | 🥩 買肉，昨天 21:00，備註「豬肉」，$280 |
| `讀書 1個半小時 原子習慣` | 📚 讀書，90 分鐘，備註「原子習慣」 |
| `看牙醫` | ❔ 未分類 → 跳出分類按鈕讓你選 |

## 先在本機試玩（不需要 LINE）

需要 Node.js 22.13 以上，**不用 `npm install`**（零套件依賴，資料庫用 Node 內建 SQLite）。

```bash
git clone https://github.com/alicenoted/habit-tracker.git && cd habit-tracker
npm run demo      # 產生 8 週示範資料，開 http://localhost:3000
npm test          # 單元＋整合測試
```

想用同一套測試驗證 Supabase 資料層，可以對**另一個測試用的** Supabase 專案跑（會清空資料表）：
`TEST_SUPABASE_URL=... TEST_SUPABASE_KEY=... node --test --test-concurrency=1 test/bot.test.js test/api.test.js`

## 正式使用：Vercel + Supabase（免費方案即可）

```
LINE ──webhook──▶ Vercel（東京 hnd1，有訊息才執行）──REST──▶ Supabase Postgres（東京）
```

資料表已建立在 Supabase 專案 `habit-tracker`（東京）。資料表開了 RLS 且沒有公開權限，**只有伺服器用的 secret key 讀得到**。
建表 SQL 在 `supabase/schema.sql`，要重建或搬到別的專案時用。

### 1. 建立 LINE Bot
1. 到 [LINE Official Account Manager](https://manager.line.biz/) 建立官方帳號（免費方案就夠用）
2. 官方帳號「設定 → Messaging API」啟用 Messaging API
3. 到 [LINE Developers](https://developers.line.biz/console/) 的 channel 取得：
   - **Basic settings → Channel secret**
   - **Messaging API → Channel access token (long-lived) → Issue**
4. 官方帳號「回應設定」把**自動回應訊息關掉**

> 本服務只用「回覆訊息」（reply），不佔免費方案的主動推播額度。

### 2. 取得 Supabase secret key
Supabase 專案 `habit-tracker` → **Project Settings → API Keys** → **Secret keys**，複製 `sb_secret_...` 開頭的金鑰（舊版介面叫 `service_role`）。
這把金鑰等於資料庫的萬能鑰匙，**只放進 Vercel 的環境變數，不要貼到任何其他地方**。

### 3. 在 Vercel 匯入專案
1. [vercel.com/new](https://vercel.com/new) → Import `alicenoted/habit-tracker`
2. Framework Preset 選 **Other**（其餘設定由 `vercel.json` 決定，Root Directory 保持預設）
3. **Environment Variables** 加入：

| 變數 | 值 |
|---|---|
| `SUPABASE_URL` | `https://cgxsjnfmwoleubgxpdof.supabase.co` |
| `SUPABASE_SECRET_KEY` | 步驟 2 的 secret key |
| `LINE_CHANNEL_SECRET` | 步驟 1 的 Channel secret |
| `LINE_CHANNEL_ACCESS_TOKEN` | 步驟 1 的 access token |
| `NODEJS_HELPERS` | `0`（讓程式能讀到 LINE 簽章用的原始內容） |
| `ALLOWED_USER_IDS` | 先留空，步驟 5 再填 |

4. Deploy。完成後打開 `https://<專案名>.vercel.app`，應該看到「在 LINE 傳『網址』給 Bot」的登入畫面

> 之後每次推到 `main` 都會自動重新部署。

### 4. 設定 LINE Webhook
LINE Developers → Messaging API → **Webhook URL** 填 `https://<專案名>.vercel.app/webhook` → **Verify** → 打開 **Use webhook**。
要用正式網址（`<專案名>.vercel.app`），不要用每次部署產生的預覽網址，預覽網址有 Vercel 登入保護，LINE 進不去。

### 5. 設定擁有者並登入網頁
1. 加 Bot 好友，傳「**網址**」。第一次會回覆你的 LINE ID 和設定說明
2. 到 Vercel → Settings → Environment Variables 新增 `ALLOWED_USER_IDS` = 那串 ID，然後到 Deployments 按 **Redeploy**（環境變數要重新部署才生效）
3. 再傳一次「網址」，Bot 會回**一次性登入連結**（10 分鐘內有效、只能用一次），點了就登入，這個瀏覽器會記住一年

從此只有你能記錄、只有你拿得到登入連結。換手機或清掉瀏覽器資料時，再傳一次「網址」即可。

### 其他部署方式
也可以自己架（Docker / VPS / NAS）：不設 Supabase 變數時會改用本機 SQLite（`DB_PATH`），需要持久化硬碟；資料夾裡有 `Dockerfile`（資料在 `/data`）。

### 環境變數一覽

| 變數 | 說明 |
|---|---|
| `LINE_CHANNEL_SECRET` / `LINE_CHANNEL_ACCESS_TOKEN` | 必填 |
| `ALLOWED_USER_IDS` | 擁有者的 LINE ID（逗號分隔）。只有他們能記錄、能拿到網頁登入連結 |
| `DASHBOARD_PASSWORD` | 選填。想同時用密碼登入時才設；不設就只用 LINE 登入連結 |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | 用 Supabase 時必填（也接受舊名 `SUPABASE_SERVICE_ROLE_KEY`） |
| `PUBLIC_URL` | LINE 傳「網址」時回覆的網址；Vercel 上會自動用正式網址 |
| `SESSION_SECRET` | 選填，簽登入 cookie 用；沒設會由密碼與 LINE secret 推導 |
| `TIMEZONE` | 預設 `Asia/Taipei` |
| `DB_PATH` / `PORT` | 自架用，預設 `./data/habits.db` / `3000` |

### 本機接 LINE 測試
```bash
cp .env.example .env    # 填入 LINE 金鑰與密碼（可不填 Supabase，改用本機 SQLite）
npm run dev
cloudflared tunnel --url http://localhost:3000   # 產生的網址 + /webhook 填到 LINE
```

## 專案結構

```
server.js         進入點（自架）
api/index.js      進入點（Vercel）
vercel.json       Vercel 設定（東京機房、路由）
supabase/schema.sql  Supabase 建表 SQL
demo.js           試玩模式（記憶體資料庫＋示範資料）
src/parser.js     把一句話解析成：分類、時間、時長、金額、備註
src/bot.js        LINE 對話邏輯（指令、快速回覆按鈕、改分類、復原）
src/line.js       LINE 簽章驗證與回覆 API
src/db.js         本機 SQLite 資料層（預設分類在這裡）＋選擇資料庫
src/supabase-store.js  Supabase 資料層（REST API，同樣的介面）
src/stats.js      統計：本週／上週／本月次數、平均間隔、每日熱度
src/app.js        HTTP 路由：/webhook、/api/*、靜態網頁
src/auth.js       網頁密碼登入（簽章 cookie）
src/time.js       時區工具（資料一律存 UTC，依 TIMEZONE 判斷「哪一天」）
public/           網頁（原生 HTML/CSS/JS）
test/             node --test 測試
```

## API

全部需要登入（有設 LINE channel secret 或 `DASHBOARD_PASSWORD` 時）；修改類請求需 `Content-Type: application/json`。

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/stats?days=28` | 統計 |
| GET | `/api/records?category=&from=YYYY-MM-DD&to=YYYY-MM-DD&q=` | 查紀錄（`category=none` 查未分類） |
| POST / PATCH / DELETE | `/api/records`、`/api/records/:id` | 新增／修改／刪除紀錄（時間用 `local: "YYYY-MM-DDTHH:MM"`） |
| GET / POST / PATCH / DELETE | `/api/categories`、`/api/categories/:id` | 分類管理（刪除分類時紀錄會變未分類） |

## 備份

Supabase：在 Supabase 的 Table Editor 可以直接看資料、匯出 CSV（免費方案沒有自動備份）。
自架 SQLite：資料都在一個檔案（`DB_PATH`），定期複製即可。
