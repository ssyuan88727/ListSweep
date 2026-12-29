# ListSweep — 產品與技術規格書 (SPEC.md)

## 1. 專案概述 (Overview)

**ListSweep** 是一個專為 YouTube 播放清單設計的 Chrome 瀏覽器擴充套件（Manifest V3）。旨在解決 YouTube 原生播放清單介面在面對大型清單（數百至數千部影片）時，缺乏批次整理、去重、死鏈清理與進階篩選排序的痛點。

### 1.1 核心設計原則
- **零設定即用**：沿用使用者瀏覽器中已登入的 YouTube Session，不引入 Google OAuth 與 YouTube Data API v3，無每日配額限制。
- **權限模式分級**：明確區分「可編輯清單」、「唯讀清單」與「未登入狀態」，不對不支援的清單開放無效操作。
- **安全可復原且不留痕**：所有寫入操作皆須經過 **Dry-Run 預覽確認**；刪除操作採用**純記憶體雙佇列復原機制**，不將任何影片或操作紀錄寫入硬碟。

---

## 2. 系統架構與跨環境通訊 (System Architecture)

### 2.1 三層架構圖

```text
+-----------------------------------------------------------------------+
|  YouTube 頁面 (https://www.youtube.com/playlist?list=...)              |
|                                                                       |
|  [MAIN World Bridge] (entrypoints/ytcfg-bridge.content.ts, world:MAIN)|
|   └─ 讀取 window.ytcfg -> 透過 CustomEvent 傳遞給 Isolated Script     |
|                                                                       |
|  [Isolated Content Script & Shadow DOM UI] (entrypoints/content.ts)   |
|   ├─ 監聽 SPA 導覽 (yt-navigate-finish) 與 DOM 宿主 (MutationObserver) |
|   ├─ 注入輕量「展開 ListSweep」按鈕，展開後於原生清單上方懶載入 Shadow DOM |
|   ├─ 頁面內嵌 React UI (Tailwind CSS 隔離 + @tanstack/react-virtual)  |
|   ├─ 分頁內獨立記憶體快取（同分頁看影片後返回免重掃）與即時 DOM 同步    |
|   └─ 計算 SAPISIDHASH 並以同源 fetch 呼叫 InnerTube API               |
+----------------------------------+------------------------------------+
                                   | chrome.runtime Messaging
                                   v
+-----------------------------------------------------------------------+
|  Background Service Worker (entrypoints/background.ts)                |
|   ├─ 工具列圖示點擊 (action.onClicked) 通知當前分頁展開／收合內嵌面板   |
|   ├─ 依 playlistId 管理獨立雙佇列 (deleteQueue / undoQueue) 純記憶體    |
|   └─ 全域單線 FIFO 寫入排程器（嚴格鎖定 sourceTabId，關閉分頁即中止）    |
+-----------------------------------------------------------------------+
```

### 2.2 MV3 Isolated World 與 `ytcfg` 橋接
- Chrome MV3 的標準 Content Script 執行於 `ISOLATED` world，無法直接存取 YouTube 頁面上的 `window.ytcfg`。
- **橋接方案**：透過 WXT 註冊極輕量的 `MAIN` world script，僅負責擷取 `INNERTUBE_API_KEY`、`INNERTUBE_CONTEXT` 與 `SESSION_INDEX`，並透過特定 `CustomEvent`（如 `listsweep:ytcfg`）傳遞給 `ISOLATED` world 的 `content.ts`；同時保留從頁面 `<script>` 標籤內文正則解析 `ytcfg.set(...)` 的降級備援（Fallback）。
- **寫入驗證標頭**：`content.ts` 從 Cookie 讀取 `SAPISID`（或 `__Secure-3PAPISID`），使用 Web Crypto API（`SHA-1`）計算 `SAPISIDHASH <timestamp>_<sha1>`，連同 `X-Goog-AuthUser` 附帶於 InnerTube `POST` 請求標頭。

---

## 3. 清單權限模式 (Permission Modes)

網頁內嵌面板載入播放清單後，必須依據登入狀態與清單屬性判定為以下三種模式之一，並據此控制 UI 行為：

| 模式 | 判定條件 | 允許功能 | 停用／隱藏功能與 UI 提示 |
| :--- | :--- | :--- | :--- |
| **`editable`**（可編輯） | 已登入，且為使用者擁有的自訂清單或「稍後觀看 (`WL`)」 | 全部功能（載入、篩選、雙軌排序、去重、死鏈清理、批次刪除、移動／複製、寫回排序、復原） | 無 |
| **`readonly`**（唯讀） | 已登入，但為他人公開清單或系統唯讀清單（如「喜歡的影片 (`LL`)」） | 載入、篩選、本地預覽排序、**複製到我的播放清單** | 停用／隱藏「批次刪除」、「移動（從原清單移除）」、「去重／死鏈移除」、「套用排序至 YouTube」，並於頂部顯示唯讀說明橫幅 |
| **`unauthenticated`**（未登入） | 未偵測到 `SAPISID` / 登入 Session | 顯示引導畫面 | 引導使用者登入 YouTube 後點擊重新偵測 |

---

## 4. 功能規格 (Functional Specifications)

### F1. 播放清單偵測、懶載入與分頁獨立快取
1. **SPA 自動偵測與頁面歸屬**：監聽分頁 URL 變化與 `yt-navigate-finish` 事件，當網址符合 `https://www.youtube.com/playlist?list=<ID>` 時取得清單 Metadata 與權限模式，並於清單標頭下方／原生影片列表正上方注入輕量控制列。若使用者離開 `/playlist` 頁（例如點開影片）或切換至其他分頁，內嵌面板自然隨播放清單頁隱藏，背景寫入任務仍由 Background SW 持續執行；清單 A 與清單 B 各自歸屬於對應分頁與頁面，進度條與 `undoQueue` 完全隔離、互不干擾。
2. **分頁內記憶體快取（返回免重掃）**：`content.ts` 於當前分頁記憶體依 `playlistId` 快取已載入清單；同分頁點看影片後按上一頁返回 `/playlist` 時，立即還原快取並向 Background 接回進行中進度與 `undoQueue`，**不自動從第 1 頁重掃**；僅在點擊手動重整或重新整理網頁時重抓。
3. **分頁全量抓取與即時同步**：透過 InnerTube `/youtubei/v1/browse` 與 `continuation` token 逐頁載入所有影片，即時顯示載入進度（`已載入 N / 總計 M 部影片`）。刪除進行中**逐筆即時從內嵌列表移除項目並更新片數**，同時同步隱藏／移除對應的 YouTube 原生 DOM 列；執行 `undo` 成功後自動重刷當前清單以同步新 `setVideoId`。
4. **唯一識別鍵 (`setVideoId`)**：播放清單中可能存在多筆相同 `videoId` 的重複影片，因此所有清單項目**必須**以 InnerTube 回傳的 **`setVideoId`** 作為唯一識別鍵（`readonly` 清單若無 `setVideoId` 則以 `${videoId}::${originalIndex}` 作為複合鍵）。

### F2. 進階搜尋、篩選與雙軌排序
1. **多維度即時篩選（純記憶體毫秒級過濾）**：
   - **關鍵字**：比對影片標題、頻道名稱（大小寫不敏感）。
   - **頻道（單選）**：動態彙整當前清單內的所有頻道與片數，以單選下拉選單篩選。
   - **時長區間**：全部 / 短片（`< 4 min`）/ 中長片（`4–20 min`）/ 長片（`> 20 min`）/ 自訂秒數區間。
   - **觀看狀態**：全部 / 未觀看（`watchedPercent === 0`）/ 觀看中（`0 < watchedPercent < 90`）/ 已觀看（`watchedPercent >= 90`）。
   - **可用性狀態**：全部 / 正常可播放 / 已下架・私人・無法觀看。
   - **防呆清空規則**：每次修改或重置任何篩選條件時，**自動清空已勾選項目 (`selectedUids`)**，避免誤操作先前隱藏的項目。
2. **虛擬捲動列表與影片連結**：內嵌面板展開時提供固定高度（如 `520px`）之虛擬捲動列表（`@tanstack/react-virtual`），確保 3,000+ 部影片仍流暢無卡頓；每筆影片列提供外開影片超連結 Icon 按鈕（`https://www.youtube.com/watch?v=${videoId}&list=${playlistId}`，點擊須阻止冒泡避免誤觸勾選）。
3. **雙軌排序機制**：
   - **本地預覽排序**：支援「原始順序」、「加入順序反轉」、「標題 (A-Z / Z-A)」、「頻道名稱」、「時長（短→長 / 長→短）」、「觀看進度」。僅重排內嵌面板檢視順序，不更動 YouTube。
   - **寫回 YouTube 順序（「套用目前排序至 YouTube 播放清單」）**：
     - 僅於 `editable` 模式且目前排序異於原始順序時啟用。
     - **最小移動演算法 (LIS)**：以最長遞增子序列（Longest Increasing Subsequence）計算最少搬移步驟，跳過相對順序已正確的項目，僅對其餘項目呼叫 InnerTube `ACTION_MOVE_VIDEO_BEFORE`。
     - 執行前須於 Dry-Run Modal 顯示「預計搬移筆數」與「預估耗時」，執行時顯示進度條並支援暫停／中止。

### F3. 批次清理與整理
1. **去重掃描 (Deduplicate)**：
   - 依 `videoId` 分組找出出現次數 `> 1` 的影片。
   - **保留策略**：預設保留**較早加入（`originalIndex` 最小的第一筆）**，其餘重複項自動勾選進入待清理列表；UI 提供切換開關改為「保留最新加入（`originalIndex` 最大的最後一筆）」。
2. **死鏈掃描 (Unavailable / Private / Deleted)**：
   - 標記 `isPlayable === false`、`unplayableReason` 存在，或標題符合系統不可播放特徵（`[Private video]`、`[Deleted video]`、`[私人影片]`、`[已刪除的影片]`）的項目，一鍵全選進入清理預覽。
3. **批次移動／複製到其他播放清單**：
   - 讀取使用者可編輯的其他播放清單列表作為目標清單。
   - **複製 (Copy)**：依序呼叫 `ACTION_ADD_VIDEO` 加入目標清單。
   - **移動 (Move) 原子性保護**：對每一筆影片**必須先確認 `ACTION_ADD_VIDEO` 成功加入目標清單後，才呼叫 `ACTION_REMOVE_VIDEO` 從原清單移除**；若加入目標清單失敗，**絕對不可**從原清單移除，並在結果報告中標示失敗。
   - **目標重複檢查**：提供「略過目標清單已存在的影片」選項（預設開啟），先載入目標清單 `videoId` 集合進行比對過濾。

### F4. YouTube 頁面內嵌工作區 (Embedded Shadow DOM UI)
- 不使用瀏覽器 Side Panel；所有功能直接嵌入 YouTube `/playlist?list=...` 頁面運作。
- **嵌入位置與懶載入**：於播放清單標頭下方、原生影片列表正上方注入可收合容器（預設收合為輕量展開按鈕／狀態列，零 React 渲染開銷；點擊展開按鈕或瀏覽器工具列擴充功能圖示後才懶載入掛載 React UI）。
- **Shadow DOM 樣式隔離**：使用 Shadow Root 獨立注入 Tailwind CSS，確保不受 YouTube 全域 CSS 覆寫，也不污染原生頁面；SPA 導覽切換回 `/playlist` 時自動偵測宿主節點並重新掛載。
- 取消在 YouTube 原生列注入額外勾選框與雙向同步；全選、`Shift + Click` 連選與勾選操作皆於內嵌面板之虛擬列表內完成。

---

## 5. 安全防護、節流與雙佇列復原機制

### 5.1 Dry-Run 預覽確認
任何批次刪除、移動、複製或寫回排序動作，在發送寫入請求前**必須**顯示預覽確認視窗：
- 顯示操作名稱、受影響影片總數、預計 API 請求次數與預估耗時。
- 列出受影響影片摘要清單（支援於確認前最後取消個別勾選）。
- 若包含不可播放（已下架／私人）影片，顯示明確警告：「已下架或私人影片自清單移除後，無法透過復原功能重新加回」。

### 5.2 雙佇列復原機制與跨分頁背景執行 (Background Dual-Queue — 純記憶體不落地)
為確保寫入操作不因離開 `/playlist` 頁面或切換分頁而中斷，同時不在使用者本地留下任何操作歷史紀錄，採用以下 Background 純記憶體雙佇列與全域排程設計：

1. **生命週期與儲存邊界**：
   - 各清單的 `deleteQueue`、`undoQueue` 與執行狀態皆**依 `playlistId` 獨立管理**，**僅存活於 Background Service Worker 記憶體**中，清單 A 與清單 B 的佇列完全隔離、互不影響；內嵌面板僅顯示**當前頁面所屬 `playlistId`** 的任務進度與 `undoQueue`。
   - **嚴禁**寫入 `chrome.storage.local`、`chrome.storage.session`、`localStorage` 或 `IndexedDB`。
   - 收合內嵌面板、在同分頁點看影片暫離 `/playlist` 或切換分頁**均不會中斷進行中／排隊中任務，也不清空各清單的 `undoQueue`**；回到對應播放清單頁時自動同步最新進度與該清單 `undoQueue`。僅在該清單發起下一次新刪除時覆寫該清單的 `undoQueue`，或於瀏覽器關閉／重啟時自然釋放。
2. **全域單線排隊與 `sourceTabId` 嚴格鎖定**：
   - 為允許使用者在分頁 A 處理清單 A、同時在分頁 B 處理清單 B 且避免並發觸發 YouTube `429` 限流，Background 維護**全域單線 FIFO 寫入排程器**，所有寫入任務（刪除、復原、複製、移動、LIS 排序）依序排隊執行。
   - 每個任務啟動時**嚴格鎖定發起時的 `sourceTabId`** 作為同源 InnerTube 代理通道。只要該分頁仍停留於 `https://www.youtube.com/*`（含 SPA 導覽離開 `/playlist?list=`），任務即可持續執行；若 **`sourceTabId` 分頁被關閉（`tabs.onRemoved`）**，該任務立即中止（不尋找其他分頁接手），並將實際已刪除項目保留於該清單的 `undoQueue`。
3. **執行與寫入規則（含中途「中止」處理）**：
   - 使用者於 Dry-Run 確認刪除後，觸發該清單的刪除任務：
     1. **立即清空該清單的 `undoQueue = []`**（覆寫丟棄該清單前一次的復原紀錄，不影響其他清單）。
     2. 全域排程器依序從該清單 `deleteQueue` 取出項目，透過 `sourceTabId` 呼叫 `ACTION_REMOVE_VIDEO`。
     3. **僅在該筆刪除請求回傳成功時**，才將該項目推入該清單的 `undoQueue`，並即時通知對應頁面從內嵌列表與原生 DOM 同步移除。若使用者中途點擊 **「中止 (Cancel)」**、關閉來源分頁或部分項目失敗，`undoQueue` 僅包含**實際已成功刪除**的項目，絕不會納入未刪除的項目。
4. **復原執行 (`executeUndo`)**：
   - 該清單刪除結束（完成或中止）且 `undoQueue.length > 0` 時，該清單頁面之內嵌面板顯示「復原上次刪除 (N 部影片)」Icon 按鈕。
   - 點擊後將復原任務加入全域排隊，讀取該清單 `undoQueue` 依序呼叫 `ACTION_ADD_VIDEO` 將影片加回原 `playlistId`（支援節流、暫停與取消）。
   - 若某項目因原為已下架／私人影片導致 YouTube 拒絕加回，記錄該筆錯誤並繼續復原其餘項目，結束後清空該清單 `undoQueue`、自動重刷當前清單並顯示復原結果摘要（成功 X 筆、無法復原 Y 筆與原因）。

### 5.3 節流與執行控制 (Throttling & Execution Control)
- **請求節流**：寫入請求之間強制間隔 `350ms` + 隨機抖動 `0–250ms`。
- **重試機制**：遇到網路異常或 HTTP `429` 時，採指數退避重試（`1s -> 2s -> 4s`，最多 3 次）。
- **即時控制**：所有批次任務皆支援 **暫停 (Pause) / 繼續 (Resume) / 中止 (Cancel)**，並即時更新進度條與成功／失敗計數。

---

## 6. 非功能性需求與權限 (NFRs & Permissions)

- **最小權限**：`activeTab`、`tabs`、`host_permissions: ["https://www.youtube.com/*"]`（無需 `sidePanel` 與 `storage` 權限）。
- **多語系 (`_locales`)**：完整支援 `zh_TW`（預設）與 `en`。
- **網頁內嵌版面**：針對 YouTube 播放清單主欄寬度自適應設計（Shadow DOM + Tailwind CSS 隔離），支援系統與 YouTube 亮／暗主題。
- **Icon-first 極簡 UI 規範**：
  - 所有可用圖示表達的操作按鈕（如：展開／收合面板、重整、展開篩選、重置篩選、套用排序、全選／取消全選、影片外開連結、去重掃描、死鏈掃描、移動、複製、刪除、復原、暫停／繼續／中止、關閉視窗等）**僅顯示清晰的 Inline SVG Icon**，不引入第三方肥大 Icon 套件，並一律透過 `title` 與 `aria-label` 提供 `_locales` 多語系懸浮提示與無障礙標籤。
  - UI **盡可能移除冗長說明段落與副標題**，最大化資訊密度與虛擬列表可視高度；必須保留文字處（如狀態徽章、數量計數、Dry-Run 關鍵確認、錯誤訊息）應壓縮至最短詞組。
