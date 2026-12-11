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
- 指令：`今天`、`本週`、`本月`、`復原`、`分類`、`網址`、`我的ID`、`說明`

**網頁**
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
cd habit-tracker
npm run demo      # 產生 8 週示範資料，開 http://localhost:3000
npm test          # 單元＋整合測試
```

## 正式使用：部署步驟

### 1. 建立 LINE Bot
1. 到 [LINE Official Account Manager](https://manager.line.biz/) 建立一個官方帳號（免費方案就夠用）
2. 在官方帳號的「設定 → Messaging API」啟用 Messaging API（會連到 [LINE Developers](https://developers.line.biz/console/) 的 channel）
3. 在 LINE Developers 的 channel 裡取得：
   - **Basic settings → Channel secret** → `LINE_CHANNEL_SECRET`
   - **Messaging API → Channel access token (long-lived) → Issue** → `LINE_CHANNEL_ACCESS_TOKEN`
4. 在官方帳號「回應設定」把**自動回應訊息關掉**（不然每則訊息都會多一則罐頭回覆）

> 免費方案每月有主動推播則數限制，但本服務只用「回覆訊息」（reply），不佔推播額度。

### 2. 部署伺服器

需要一台**一直開著、有 HTTPS、有持久化硬碟**的主機（資料存在 SQLite 檔案）。任何能跑 Docker 或 Node.js 的平台都可以，例如 Zeabur、Railway、Fly.io、自己的 VPS／NAS。

- 用 Docker：本資料夾有 `Dockerfile`，資料庫在 `/data/habits.db`，**記得把持久化磁碟（volume）掛到 `/data`**，否則重新部署資料會消失
- 不用 Docker：`npm start`，並設定 `DB_PATH` 到會保留的位置

環境變數（見 `.env.example`）：

| 變數 | 說明 |
|---|---|
| `LINE_CHANNEL_SECRET` | 必填，驗證 webhook 是 LINE 送來的 |
| `LINE_CHANNEL_ACCESS_TOKEN` | 必填，用來回覆訊息 |
| `DASHBOARD_PASSWORD` | **強烈建議**，網頁登入密碼；沒設的話網頁任何人都看得到 |
| `SESSION_SECRET` | 建議，隨機長字串（`openssl rand -hex 32`） |
| `PUBLIC_URL` | 你的服務網址，LINE 傳「網址」時回覆 |
| `ALLOWED_USER_IDS` | 建議，只允許這些 LINE ID 記錄（傳「我的ID」給 Bot 取得） |
| `TIMEZONE` | 預設 `Asia/Taipei` |
| `DB_PATH` / `PORT` | 預設 `./data/habits.db` / `3000` |

### 3. 設定 Webhook
1. LINE Developers → Messaging API → **Webhook URL** 填 `https://你的網址/webhook` → 按 **Verify** 應該顯示成功
2. 打開 **Use webhook**
3. 用 QR code 加 Bot 好友，傳「說明」試試
4. 傳「我的ID」，把 ID 填進 `ALLOWED_USER_IDS` 後重啟，從此只有你能記錄

### 本機接 LINE 測試
LINE 只能打 HTTPS 公開網址，本機開發可以用 [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) 或 ngrok：

```bash
cp .env.example .env    # 填入 LINE 金鑰與密碼
npm run dev             # 改檔自動重啟
cloudflared tunnel --url http://localhost:3000   # 把產生的網址 + /webhook 填到 LINE
```

## 專案結構

```
server.js         進入點
demo.js           試玩模式（記憶體資料庫＋示範資料）
src/parser.js     把一句話解析成：分類、時間、時長、金額、備註
src/bot.js        LINE 對話邏輯（指令、快速回覆按鈕、改分類、復原）
src/line.js       LINE 簽章驗證與回覆 API
src/db.js         SQLite 資料表與存取（預設分類在這裡）
src/stats.js      統計：本週／上週／本月次數、平均間隔、每日熱度
src/app.js        HTTP 路由：/webhook、/api/*、靜態網頁
src/auth.js       網頁密碼登入（簽章 cookie）
src/time.js       時區工具（資料一律存 UTC，依 TIMEZONE 判斷「哪一天」）
public/           網頁（原生 HTML/CSS/JS）
test/             node --test 測試
```

## API

全部需要登入（有設 `DASHBOARD_PASSWORD` 時）；修改類請求需 `Content-Type: application/json`。

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/stats?days=28` | 統計 |
| GET | `/api/records?category=&from=YYYY-MM-DD&to=YYYY-MM-DD&q=` | 查紀錄（`category=none` 查未分類） |
| POST / PATCH / DELETE | `/api/records`、`/api/records/:id` | 新增／修改／刪除紀錄（時間用 `local: "YYYY-MM-DDTHH:MM"`） |
| GET / POST / PATCH / DELETE | `/api/categories`、`/api/categories/:id` | 分類管理（刪除分類時紀錄會變未分類） |

## 備份

資料都在一個 SQLite 檔（`DB_PATH`），定期複製這個檔案即可備份。
