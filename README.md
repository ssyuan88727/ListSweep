# ListSweep

**ListSweep** 是一個專為 YouTube 播放清單設計的 Chrome 瀏覽器擴充功能（Manifest V3），旨在解決大型播放清單（數百至數千部影片）缺乏批次整理、去重、死鏈清理與進階排序的痛點。

---

## 核心功能亮點

- **YouTube `/playlist` Shadow DOM 網頁內嵌**：直接嵌入播放清單頁面運作，預設收合為輕量控制列，展開後懶載入 Shadow DOM 隔離的 React + Tailwind CSS 介面，並以 `@tanstack/react-virtual` 支援數千部影片流暢捲動。
- **零 OAuth / 沿用既有 Session**：透過 `MAIN` World `ytcfg` 橋接與 `SAPISIDHASH` 驗證直接呼叫 YouTube InnerTube API，無需建立 Google Cloud 專案、無需 OAuth 授權，也沒有 Data API v3 每日配額限制。
- **純記憶體雙佇列不落地**：`deleteQueue` 與 `undoQueue` 依 `playlistId` 獨立存活於 Background Service Worker 記憶體中，刪除可一鍵復原，且絕不寫入 `chrome.storage`、`localStorage` 或 `IndexedDB`。
- **LIS 最小移動排序**：支援多維度本地預覽排序，並可透過最長遞增子序列（Longest Increasing Subsequence）演算法計算最少移動步驟，寫回 YouTube 播放清單順序。
- **去重與死鏈掃描**：
  - **去重掃描**：依 `videoId` 分組，支援「保留較早加入」或「保留最新加入」策略，自動勾選重複項目。
  - **死鏈掃描**：自動辨識私人影片、已刪除影片與不可播放項目，一鍵選取清理。
- **Dry-Run 預覽確認**：所有批次刪除、移動、複製與寫回排序在執行前皆須經過預覽確認，顯示受影響筆數、預估耗時與不可復原警告。
- **原子性移動保護**：將影片「移動」至其他清單時，嚴格執行「先成功加入目標清單、再從原清單移除」，避免失敗造成資料遺失，並支援略過目標清單已存在影片。
- **跨分頁背景 FIFO 排程**：全域單線寫入排程器搭配 `350ms + 0–250ms` 請求節流與 HTTP `429` 指數退避重試，嚴格鎖定來源分頁，支援暫停、繼續與中止。

---

## 安裝方式（從 GitHub Release 直接匯入 Chrome）

1. 前往本專案的 [GitHub Releases](https://github.com/ssyuan88727/ListSweep/releases) 頁面，下載最新版本的 `listsweep-1.0.0-chrome.zip`。
2. 將下載的 `.zip` 檔案解壓縮至本機資料夾。
3. 在 Chrome 瀏覽器開啟 `chrome://extensions/`。
4. 開啟右上角的 **「開發人員模式」(Developer mode)**。
5. 點擊左上角的 **「載入未封裝項目」(Load unpacked)**，選擇剛剛解壓縮出的資料夾。
6. 開啟任一 YouTube 播放清單頁面（`https://www.youtube.com/playlist?list=...`），點擊清單上方的展開按鈕或瀏覽器工具列擴充功能圖示即可開始使用。

---

## 權限與隱私說明

- **最小權限設計**：僅宣告 `activeTab`、`tabs` 與 `https://www.youtube.com/*`（不使用 `sidePanel` 與 `storage` 權限）。
- **零後端與零遙測**：所有請求皆由使用者瀏覽器直接對 `youtube.com` 同源發送，無任何外部伺服器或分析追蹤。
- **純記憶體運作**：所有清單快取、任務狀態與 `undoQueue` 僅暫存於記憶體中，無任何本地持久化儲存，關閉瀏覽器即自動釋放。

---

## 開發與驗證指令

本專案使用 `pnpm` 與 WXT 框架開發（Node.js + TypeScript strict mode）：

```bash
# 安裝依賴
pnpm install

# 啟動開發模式（自動重載）
pnpm dev

# 執行單元測試（Vitest）
pnpm test

# 型別檢查、Lint 與格式檢查
pnpm typecheck
pnpm lint
pnpm format:check

# 建置正式版擴充功能（輸出至 .output/chrome-mv3/）
pnpm build

# 打包為可發布的 .zip（輸出至 .output/listsweep-1.0.0-chrome.zip）
pnpm zip
```
