# ListSweep — Agent 開發指南與工程規範 (AGENTS.md)

本文件為未來執行 **ListSweep** 實作、重構與測試的 AI Agent 提供**具約束力的技術規範、資料結構契約與實作邊界**。請嚴格依照本文件與 [SPEC.md](./SPEC.md) 實作，不得自行猜測或變更架構決策。

---

## 1. 技術棧與工具鏈 (Tech Stack & Tooling)

| 項目 | 指定選型 | 規範說明 |
| :--- | :--- | :--- |
| **框架** | **WXT** (Manifest V3) | 使用 WXT `entrypoints/` 慣例與 `defineContentScript` / `defineBackground` |
| **UI** | **React 18+ & TypeScript** | 開啟 `strict: true` 與 `noUncheckedIndexedAccess: true` |
| **樣式與圖示** | **Tailwind CSS + Inline SVG** | 於 Content Script Shadow DOM 內獨立注入 Tailwind CSS，採 Icon-first 極簡設計，僅使用輕量 Inline SVG（禁止引入第三方肥大 icon 套件） |
| **虛擬列表** | **@tanstack/react-virtual** | 用於網頁內嵌面板數千筆影片之虛擬捲動渲染 |
| **套件管理** | **pnpm** | 禁止使用 `npm` / `yarn` 或產生 `package-lock.json` |
| **測試** | **Vitest** | 核心純函數、LIS 排序演算法、雙佇列狀態機必須有完整單元測試 |
| **品質檢查** | **ESLint + Prettier** | 禁止關閉型別檢查或使用 `any` |
| **多語系** | **Chrome `_locales` (`zh_TW`, `en`)** | 透過 `chrome.i18n.getMessage` 取得所有 UI 文案 |

---

## 2. 專案目錄結構 (Directory Structure)

嚴格將「Chrome/DOM 副作用層」與「純業務邏輯層 (`src/core/`)」分離：

```text
ListSweep/
├── docs/
│   ├── SPEC.md
│   └── AGENTS.md
├── entrypoints/
│   ├── ytcfg-bridge.content.ts     # world: 'MAIN' — 讀取 window.ytcfg 並派發 CustomEvent
│   ├── content.ts                  # world: 'ISOLATED' — SPA 監聽、Shadow DOM 內嵌面板懶載入、InnerTube fetch
│   └── background.ts               # Service Worker — 工具列展開控制、全域 FIFO 排程與分清單雙佇列
├── src/
│   ├── ui/                         # 網頁內嵌 React 應用程式（掛載於 Shadow DOM）
│   │   ├── App.tsx
│   │   ├── style.css
│   │   ├── hooks/                  # usePlaylistLoader, useBackgroundTasks 等
│   │   └── components/             # FilterBar, VirtualVideoList, DryRunModal, BatchProgressBanner 等
│   ├── core/
│   │   ├── innertube/              # SAPISIDHASH 計算、InnerTube payload 組裝與防禦性 Parser
│   │   ├── content/                # ytcfg 解析、DOM 宿主偵測與原生列同步移除工具
│   │   ├── filters/                # 純函數：多維度篩選與本地排序
│   │   ├── cleanup/                # 純函數：去重掃描、死鏈偵測、LIS 最小移動序列計算
│   │   └── queues/                 # 純函數／狀態機：多清單雙佇列與全域 FIFO 排程器
│   ├── shared/
│   │   ├── types.ts                # 核心資料模型契約（見第 3 節）
│   │   ├── messaging.ts            # 型別安全的 Runtime 訊息聯合型別（見第 3 節）
│   │   └── i18n.ts
│   └── test/                       # Vitest 測試與 InnerTube Mock Fixtures
└── public/
    └── _locales/
        ├── zh_TW/messages.json
        └── en/messages.json
```

---

## 3. 核心資料模型與通訊契約 (Contracts)

實作時請直接在 `src/shared/types.ts` 與 `src/shared/messaging.ts` 採用以下型別定義，確保三端（Content / Background / Side Panel）完全一致：

### 3.1 資料模型 (`src/shared/types.ts`)

```typescript
export type PlaylistPermissionMode = 'editable' | 'readonly' | 'unauthenticated';

export interface PlaylistMeta {
  playlistId: string;
  title: string;
  totalCount: number;
  permissionMode: PlaylistPermissionMode;
}

export interface PlaylistItem {
  /** 清單項目唯一識別鍵：優先使用 InnerTube setVideoId；唯讀清單無該欄位時以 `${videoId}::${originalIndex}` 代替 */
  uid: string;
  videoId: string;
  setVideoId?: string;
  title: string;
  channelName: string;
  channelId?: string;
  thumbnailUrl: string;
  durationSeconds: number;
  /** 觀看進度百分比 (0-100) */
  watchedPercent: number;
  /** 是否正常可播放；false 代表已下架、私人或地區/版權封鎖 */
  isPlayable: boolean;
  unplayableReason?: string;
  /** 在 YouTube 原始播放清單中的 0-based 位置 */
  originalIndex: number;
}

export type DedupeKeepStrategy = 'oldest' | 'newest';

export type SortField =
  | 'original'
  | 'originalReverse'
  | 'titleAsc'
  | 'titleDesc'
  | 'channelAsc'
  | 'durationAsc'
  | 'durationDesc'
  | 'watchedDesc';

export interface FilterState {
  keyword: string;
  channels: string[];
  durationRange: 'all' | 'short' | 'medium' | 'long' | 'custom';
  customDurationMin?: number;
  customDurationMax?: number;
  watchStatus: 'all' | 'unwatched' | 'watching' | 'watched';
  availability: 'all' | 'playable' | 'unplayable';
}

export type QueueTaskStatus = 'idle' | 'running' | 'paused' | 'completed' | 'cancelled';

export interface QueueExecutionReport {
  total: number;
  succeeded: number;
  failed: Array<{ item: PlaylistItem; reason: string }>;
}
```

### 3.2 跨情境訊息協定 (`src/shared/messaging.ts`)
- 所有 `chrome.runtime.sendMessage` / `chrome.tabs.sendMessage` 必須使用 Discriminated Union 型別（含 `type` 與 `payload`），涵蓋：
  - `TOGGLE_EMBEDDED_PANEL`（Background 工具列圖示點擊通知目前分頁展開／收合內嵌面板）
  - `LOAD_PLAYLIST_PAGE` / `LIST_USER_PLAYLISTS`（Content Script 直接透過 `InnerTubeClient` 同源執行，或保留供內部模組呼叫）
  - `EXECUTE_REMOVE_ITEM` / `EXECUTE_ADD_ITEM` / `EXECUTE_MOVE_ITEM`（Background 全域排程器轉發給鎖定 `sourceTabId` 之 `content.ts` 執行單筆 InnerTube 寫入）
  - `ENQUEUE_BATCH_TASK`（內嵌面板將刪除／復原／複製／移動／LIS 排序任務派發至 Background 全域 FIFO 排程器，綁定 `sourceTabId` 與 `playlistId`）
  - `CONTROL_BATCH_TASK`（Pause / Resume / Cancel 指定任務或清理報告）
  - `GET_BACKGROUND_STATE` / `BACKGROUND_STATE_UPDATED`（內嵌面板查詢與即時訂閱 Background 全域排程狀態、當前清單獨立 `undoQueue` 數量、逐筆即時刪除項與最近執行報告）

---

## 4. 嚴格開發規範與紅線 (Guardrails & Prohibitions)

### 4.1 絕對禁止事項
1. **禁止引入 Google OAuth / YouTube Data API v3**：僅使用瀏覽器端 InnerTube API 與 DOM。
2. **禁止持久化 `undoQueue`**：各清單的 `deleteQueue` 與 `undoQueue` **只能存在於 Background Service Worker 純記憶體**；**嚴禁**寫入 `chrome.storage.local`、`chrome.storage.session`、`localStorage` 或 `IndexedDB`。
3. **禁止跳過 Dry-Run 預覽**：任何刪除、移動、複製或寫回排序必須先經由預覽確認 Modal。
4. **禁止無節流並發請求**：所有寫入端點（`browse/edit_playlist`）必須透過 Background 全域單線 FIFO 排程器循序執行，單筆間隔 `350ms + jitter(0..250ms)`，遇到 `429` 或網路錯誤採指數退避（最多 3 次）。
5. **禁止使用 `any` 或硬編碼 UI 文字**：JSON 解析使用 `unknown` + Type Guard；UI 文字一律走 `_locales`。
6. **禁止引入第三方肥大 Icon 套件與冗長 UI 文案（Icon-first 極簡 UI 規範）**：
   - 所有可用圖示表達的操作按鈕（如：重整、展開／重置篩選、套用排序、全選／清除、去重、死鏈掃描、移動、複製、刪除、復原、暫停／繼續／中止、關閉視窗等）**僅顯示統一尺寸與風格之輕量 Inline SVG Icon**，並透過 `title` 與 `aria-label` 提供 `_locales` 多語系懸浮提示與無障礙標籤。
   - 盡可能移除冗長說明段落、輔助提示與副標題，讓虛擬列表在 `320px–450px` 窄版面獲得最大可視高度；必須保留文字處（如狀態徽章、數量計數、Dry-Run 關鍵確認、錯誤訊息）應壓縮至最短詞組。

### 4.2 關鍵演算法與實作細節
- **InnerTube 認證與 `ytcfg` 橋接**：
  - `entrypoints/ytcfg-bridge.content.ts` 必須設定 `world: 'MAIN'`，從 `window.ytcfg.get(...)` 讀取 `INNERTUBE_API_KEY`、`INNERTUBE_CONTEXT`、`SESSION_INDEX`、`LOGGED_IN`，並透過 `window.dispatchEvent(new CustomEvent('listsweep:ytcfg', { detail }))` 傳給 `content.ts`。
  - `SAPISIDHASH` 計算函式置於 `src/core/innertube/auth.ts`，使用 `crypto.subtle.digest('SHA-1', ...)`，格式為 `SAPISIDHASH ${timestamp}_${hexSha1}`（支援傳入 `origin = 'https://www.youtube.com'` 與 `sapisid` 字串以便 Vitest 單元測試）。
- **雙佇列與跨分頁背景排程 (`src/core/queues/` & `entrypoints/background.ts`)**：
  - `background.ts` 依 `playlistId` 維護各自獨立的 `DualQueueManager`（清單 A 與清單 B 的 `deleteQueue`/`undoQueue` 互不影響），並透過全域單線 FIFO 排程器循序執行任務。
  - `confirmAndExecute()` 啟動時**僅先清空該清單的 `undoQueue = []`**。
  - 每當 `deleteQueue` 中一筆項目**實際刪除成功**時，才將該項目推入該清單的 `undoQueue`。若使用者中途按 `Cancel` 或來源分頁關閉，`undoQueue` 僅包含實際已刪除的項目。
  - `executeUndo()` 依序將該清單 `undoQueue` 項目加回原清單，捕捉不可播放項目加回失敗的錯誤但不中斷其餘項目，結束後清空該清單 `undoQueue`。
  - **嚴格鎖定 `sourceTabId` 與 MV3 防休眠**：每個任務綁定發起時的 `sourceTabId`，監聽 `tabs.onRemoved` 若來源分頁關閉即中止該任務（不轉移其他分頁）；`content.ts` 只要位於 `https://www.youtube.com/*`（含 SPA 離開 `/playlist`）皆可代理 `EXECUTE_*`；任務處於 `paused` 時 `background.ts` 需維持輕量 keep-alive 避免 Service Worker 休眠遺失記憶體狀態。
- **Shadow DOM 網頁內嵌 UI 與分頁獨立快取 (`entrypoints/content.ts` & `src/ui/`)**：
  - 於 `/playlist?list=...` 頁面標頭下方／原生影片列表正上方注入輕量控制列，點擊展開按鈕或工具列圖示後才懶載入掛載 Shadow DOM React UI（獨立注入 Tailwind CSS）。
  - `content.ts` 於當前分頁記憶體依 `playlistId` 快取已載入清單（同分頁點看影片後返回 `/playlist` 免重掃），不同分頁 A / B 完全獨立互不干擾；內嵌面板僅顯示當前頁面所屬 `playlistId` 的背景進度與 `undoQueue`。
  - 刪除進行中收到 Background 單筆成功回報時，**逐筆即時更新**內嵌列表與片數並同步隱藏／移除對應之 YouTube 原生 DOM 列；`undo` 完成後自動重刷當前清單。
  - 頻道篩選為單選下拉；每次修改或重置篩選條件時自動清空 `selectedUids`。
  - 列表每列提供外開影片超連結 Icon（須 `stopPropagation()` 避免誤觸勾選）。
- **移動 (Move) 原子性保護**：
  - 批次移動至目標清單時，必須「`EXECUTE_ADD_ITEM` 成功」後才對該項目呼叫 `EXECUTE_REMOVE_ITEM`。加入失敗則保留原清單項目並記錄於 `failed` 報告。
- **LIS 最小移動排序 (`src/core/cleanup/reorder.ts`)**：
  - 給定「目前伺服器順序 ID 陣列」與「目標排序 ID 陣列」，使用 Longest Increasing Subsequence（$O(N \log N)$）找出不需移動的最大子序列，僅針對不在 LIS 內的項目生成 `ACTION_MOVE_VIDEO_BEFORE` 指令序列。此函式必須為純函數並具備完整 Vitest 測試。
- **原生 DOM 同步移除**：刪除成功後可依 `setVideoId` / `(videoId, originalIndex)` 隱藏或移除對應的 `ytd-playlist-video-renderer` 元素，避免使用者在網頁上仍看到已刪除項目。

---

## 5. 交接與進度回報規範 (Handoff & Progress Reporting)

每次 Agent 工作執行完畢（無論完成一個階段、單一功能或中途受阻），**必須**於回報使用者前完成以下兩份文件的更新：

1. **更新 `docs/HANDOFF.md`（覆寫最新交接狀態）**：
   - 採用「覆寫最新狀態」模式，確保下一位接手的 Agent 可快速掌握現況，不累積冗長歷史。
   - 必須包含以下五個固定區塊：
     1. **任務摘要 (Summary)**：執行時間（ISO 8601）、目標任務與完成結論。
     2. **異動檔案清單 (Changed Files)**：以 Markdown 表格列出本次所有 `Created` / `Modified` / `Deleted` 的檔案路徑與變更內容摘要。
     3. **驗證指令結果 (Verification Results)**：如實填入 `typecheck`、`lint`、`format:check`、`test`、`build` 的實際執行結果與通過數（**嚴禁未執行即填寫通過**；若環境尚未初始化或未執行須標註 `Skipped` 與原因）。
     4. **已知問題與風險 (Known Issues & Risks)**：記錄尚未解決的 Bug、技術債、或需人工確認的邊界狀況。
     5. **下一步建議 (Next Steps)**：條列下一位 Agent 接手後應立即執行的具體動作與對應的 `PROGRESS.md` 項目。

2. **更新 `docs/PROGRESS.md`（即時更新專案進度）**：
   - 依據本次實際完成或進行中的項目，更新對應 Phase Checklist 的狀態標記：
     - `[ ]` 待處理 (Todo)
     - `[/]` 進行中 (In Progress)
     - `[x]` 已完成 (Done)
     - `[!]` 受阻 (Blocked — 須於後方簡述原因)
   - 同步更新頂部「整體進度總覽表」的完成數量、百分比、狀態與「最後更新時間」。

---

## 6. 驗證指令與完成定義 (Verification & DoD)

每次完成開發任務前，必須執行並通過以下全部指令：

```bash
pnpm typecheck     # TypeScript 嚴格型別檢查（0 errors）
pnpm lint          # ESLint 檢查（0 errors）
pnpm format:check  # Prettier 格式檢查
pnpm test          # Vitest 單元測試全數通過
pnpm build         # WXT 正式建置成功
```

### 完成檢查清單 (Definition of Done)
- [ ] `src/core/` 下所有純邏輯（篩選、排序、去重、死鏈偵測、LIS 最小移動、雙佇列狀態機、`SAPISIDHASH`）皆有 Vitest 測試覆蓋。
- [ ] 確認 `undoQueue` 完全不觸碰 `chrome.storage` / `localStorage` / `IndexedDB`。
- [ ] 確認 `editable` / `readonly` / `unauthenticated` 三種權限模式在網頁內嵌面板行為正確。
- [ ] 確認 `public/_locales/zh_TW/messages.json` 與 `en/messages.json` 鍵值完全同步。
- [ ] 已依規範覆寫更新 `docs/HANDOFF.md` 並同步更新 `docs/PROGRESS.md`。
