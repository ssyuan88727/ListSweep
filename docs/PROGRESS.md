# ListSweep — 專案開發進度看板 (PROGRESS.md)

> **最後更新時間**：2026-12-29T15:35:00+08:00  
> **狀態圖例**：`[ ]` 待處理 ｜ `[/]` 進行中 ｜ `[x]` 已完成 ｜ `[!]` 受阻

---

## 整體進度總覽 (Overview)

| 階段 | 說明 | 完成項數 | 完成度 | 狀態 |
| :--- | :--- | :---: | :---: | :--- |
| **Phase 0** | 需求訪談與規格／規範文件制定 | 3 / 3 | 100% | `[x]` 已完成 |
| **Phase 1** | 專案初始化、共用契約與核心純邏輯 (`src/core/`) | 6 / 6 | 100% | `[x]` 已完成 |
| **Phase 2** | InnerTube 整合、MAIN World Bridge 與 Content Script | 5 / 5 | 100% | `[x]` 已完成 |
| **Phase 3** | Background 與 Side Panel UI、雙佇列與操作精靈 | 6 / 6 | 100% | `[x]` 已完成 |
| **Phase 4** | 多語系補齊、整合測試與最終驗收 | 4 / 4 | 100% | `[x]` 已完成 |
| **Phase 5** | 網頁內嵌 Shadow DOM UI 遷移與 UX 升級 | 2 / 2 | 100% | `[x]` 已完成 |

---

## 詳細任務清單 (Milestone Checklist)

### Phase 0：需求訪談與規格／規範文件
- [x] 完成產品與技術規格書 ([SPEC.md](./SPEC.md))
- [x] 完成 Agent 開發指南與工程紅線 ([AGENTS.md](./AGENTS.md))
- [x] 建立交接報告 ([HANDOFF.md](./HANDOFF.md)) 與進度看板 ([PROGRESS.md](./PROGRESS.md))

### Phase 1：專案初始化、共用契約與核心純邏輯 (`src/core/`)
- [x] 初始化 WXT + React + TypeScript + Tailwind CSS 專案（`pnpm`、`strict: true`、`noUncheckedIndexedAccess: true`）
- [x] 配置 ESLint、Prettier、Vitest 與 `package.json` 驗證腳本（`typecheck`, `lint`, `format:check`, `test`, `build`）
- [x] 建立共用契約：`src/shared/types.ts`、`src/shared/messaging.ts`、`src/shared/i18n.ts`
- [x] 實作 `src/core/filters/`（多維度篩選與本地排序純函數）＋ Vitest 測試
- [x] 實作 `src/core/cleanup/`（去重掃描 `oldest`/`newest`、死鏈偵測、LIS 最小移動序列計算）＋ Vitest 測試
- [x] 實作 `src/core/queues/`（純記憶體雙佇列 `deleteQueue`/`undoQueue` 狀態機與節流／退避排程器）＋ Vitest 測試

### Phase 2：InnerTube 整合、MAIN World Bridge 與 Content Script
- [x] 實作 `src/core/innertube/auth.ts`（`SAPISIDHASH` 計算）＋ Vitest 測試
- [x] 實作 `src/core/innertube/`（`browse` 分頁解析、`browse/edit_playlist` 移除／新增／移動、`playlist/get_add_to_playlist` 目標清單列表與防禦性 Parser）＋ Vitest Fixture 測試（2026-12-29 修正寫入端點由 `playlist/edit_playlist` 改為 `browse/edit_playlist` 解決 HTTP 404；同日再修正目標清單列表端點由 `browse` `FEplaylists` 改為 `playlist/get_add_to_playlist` 夾帶 `sampleVideoId` 並含 `FElibrary` 降級與 `listItemViewModel` 解析，徹底解決開啟轉移視窗 HTTP 400）
- [x] 實作 `entrypoints/ytcfg-bridge.content.ts`（`world: 'MAIN'` 擷取 `ytcfg` 並派發 `CustomEvent`，含 `<script>` fallback）
- [x] 實作 `entrypoints/content.ts`（`yt-navigate-finish` SPA 偵測、三種權限模式判定、InnerTube 請求執行）
- [x] 實作 YouTube 頁面內嵌 UI（`MutationObserver` 注入 `listsweep-*` 勾選框、`Shift+Click` 連選、開啟 Side Panel 按鈕與雙向選取同步）

### Phase 3：Background 與 Side Panel UI
- [x] 實作 `entrypoints/background.ts`（Side Panel 開啟控制、分頁訊息路由，2026-12-29 升級為純記憶體多清單獨立雙佇列＋全域單線 FIFO 寫入排程器 `BackgroundTaskScheduler`、嚴格鎖定 `sourceTabId` 與 `tabs.onRemoved` 即時中止、MV3 `paused` keep-alive）
- [x] 實作 Side Panel 基礎框架與三種權限模式視圖（`editable` / `readonly` 橫幅 / `unauthenticated` 引導）
- [x] 實作大型清單分頁載入進度與 `@tanstack/react-virtual` 虛擬捲動影片列表
- [x] 實作搜尋列、多維度篩選器、雙軌排序與「套用排序至 YouTube（LIS）」觸發介面
- [x] 實作去重掃描精靈、死鏈掃描精靈與「移動（先加後刪原子保護）／複製到其他清單」操作介面（2026-12-29 完成全站 Icon-first 極簡 UI 重構，改為輕量 Inline SVG Icon-only 工具列與精簡詞組）
- [x] 實作 Dry-Run 預覽確認 Modal、批次節流進度條（Pause / Resume / Cancel）與「復原上次刪除 (`undoQueue`)」按鈕及結果摘要（2026-12-29 Side Panel 全面接軌 Background `ENQUEUE_BATCH_TASK` / `CONTROL_BATCH_TASK` / `BACKGROUND_STATE_UPDATED` 訂閱、Sticky Context 與依 `playlistId` 純記憶體多清單快取）

### Phase 4：多語系、整合打磨與最終驗收
- [x] 補齊 `public/_locales/zh_TW/messages.json` 與 `public/_locales/en/messages.json`（2026-12-29 補充跨清單背景排隊與來源分頁關閉中止文案，三處 154 組鍵值與 placeholder 100% 同步）
- [x] 審查並確認 `undoQueue` 與多清單快取無任何 `chrome.storage` / `localStorage` / `IndexedDB` 寫入
- [x] 確認 Manifest V3 最小權限設定（`sidePanel`, `activeTab`, `tabs`, `youtube.com/*`）
- [x] 執行完整驗證通過：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm test`（10 檔 / 101 測項）、`pnpm build`、`pnpm exec wxt zip`（產出 `.output/listsweep-0.1.0-chrome.zip` 157.75 kB）；2026-12-29 QA 唯讀紅線稽核與 5 項驗證指令複跑全數 **PASS**

### Phase 5：網頁內嵌 Shadow DOM UI 遷移與 UX 升級
- [x] 第 1 階段底層準備：`wxt.config.ts` 移除 `sidePanel` 權限、`BackgroundActiveTaskSnapshot.removedUids` 逐筆即時串流同步、`TOGGLE_EMBEDDED_PANEL` 與 `browser.action.onClicked` 工具列觸發、`findEmbeddedHostAnchor` / `hideRemovedPlaylistRows` 原生 DOM 工具與 Vitest 測試（10 檔 / 107 測項全數通過）
- [x] 第 2 階段遷移與升級：已修復逐筆即時刪除原生 DOM 隱藏索引漂移（改以依 `playlistId` 維護之不可變初始 DOM 索引對照表查詢，並於重整／Undo／換頁還原隱藏列）與 `TOGGLE_EMBEDDED_PANEL` 宿主未就緒競態；2026-12-29 再完成「移動／複製至清單」`InnerTube browse failed with HTTP 400` 根因修復（改用 `playlist/get_add_to_playlist`＋`sampleVideoId` 與 `FElibrary` 降級），補齊 5 項回歸測試並通過全部 6 項驗證（10 檔 / 115 測項全數通過，重新產出 `.output/chrome-mv3/` 與 `.output/listsweep-0.1.0-chrome.zip`，詳見 [HANDOFF.md](./HANDOFF.md)）
