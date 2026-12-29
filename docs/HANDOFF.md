# ListSweep — 工作交接報告 (HANDOFF.md)

> **規範提醒**：本檔案採「覆寫最新交接狀態」模式。每次 Agent 任務結束後，請覆寫本檔案以供下一位 Agent 或開發者無縫接手。

## 1. 任務摘要 (Summary)
- **最後更新時間**：2026-12-29T15:35:00+08:00
- **執行角色**：ListSweep 除錯與根因分析師 (Debug / RCA)
- **本次目標**：定位於 YouTube 播放清單頁面點擊「移動至清單／複製至清單」時出現 **`InnerTube browse failed with HTTP 400`** 的根本原因，實施最小修補、補齊回歸測試並重新產出 `.output/chrome-mv3/` 與 `.output/listsweep-0.1.0-chrome.zip`。
- **修補結果**：**已完成並通過全部 6 項驗證（Exit 0）** — Vitest **10 檔 / 115 測項 100% 通過**（新增 5 項回歸測試），已重新建置 `.output/chrome-mv3/`（511.42 kB）與 `.output/listsweep-0.1.0-chrome.zip`（156.51 kB）。

---

## 2. 根因分析 (Root Cause Analysis)
1. **主要根因 (`listUserPlaylists` 使用失效的 `FEplaylists` Browse 端點)**：
   - 點擊「移動至清單」或「複製至清單」開啟 `TransferModal` 後，立即觸發 `bridge.listUserPlaylists(sourcePlaylistId)` → `InnerTubeClient.listUserPlaylists()`。
   - 原實作固定對 `/youtubei/v1/browse` 送出 `{ context, browseId: 'FEplaylists' }`；YouTube Web InnerTube 對裸 `FEplaylists` 請求常直接回傳 **HTTP 400 (`INVALID_ARGUMENT`)**，導致 `InnerTubeClient.postJson` 拋出 `InnerTubeHttpError('browse', 400)`，並於 `TransferModal` 顯示原始錯誤字串 `InnerTube browse failed with HTTP 400`。
   - YouTube Web 原生「儲存至播放清單」視窗實際使用 **`POST /youtubei/v1/playlist/get_add_to_playlist`**（傳入 `context`、`excludeWatchLater: false` 與取樣 `videoIds: [sampleVideoId]`），僅回傳使用者可編輯播放清單（含稍後觀看 `WL`），相容性與準確度皆遠高於 `FEplaylists`。
2. **連帶檢核 (`browse`、`VL` 前綴與錯誤診斷)**：
   - `ytcfg` `INNERTUBE_CONTEXT` 與 `SAPISIDHASH` 標頭於同頁 `browsePlaylistPage` 已驗證有效，非本次 HTTP 400 主因。
   - 同步補齊 `buildBrowsePlaylistPayload` 與 `parseUserPlaylistsResponse` 對 `VL` 前綴的正規化（避免裸 `'VL'` 或重複拼接 `VLVL`），並讓 `InnerTubeHttpError` 保留 `responseDetail` 供開發者主控台診斷，同時讓 `TransferModal` 與 `fetchTargetPlaylistVideoIds` 改走既有多語系錯誤訊息 `errorInnerTubeHttpStatus`。

---

## 3. 最小修補內容 (Minimal Fix Summary)
- **改用 `/youtubei/v1/playlist/get_add_to_playlist` 為主端點，並保留 `FElibrary` 安全降級**：
  - `src/core/innertube/client.ts`：新增 `LIST_USER_PLAYLISTS_ENDPOINT = 'playlist/get_add_to_playlist'`；`buildListUserPlaylistsPayload` 預設改為 `mode: 'add_to_playlist'`（支援傳入 `videoIds` 與 `excludeWatchLater: false`），並新增 `mode: 'feed_library'`（`browseId: 'FElibrary'`）。
  - `InnerTubeClient.listUserPlaylists()` 優先呼叫 `playlist/get_add_to_playlist`（夾帶 `sampleVideoId`）；僅在該端點回傳 HTTP `400`/`404` 時才自動降級改走 `browse`（`browseId: 'FElibrary'`），不吞沒 `401`/`403`/`429`/`5xx` 等認證或限流錯誤。
- **自動解析當前清單 `sampleVideoId`**：
  - `entrypoints/content.ts`：`listUserPlaylistsDirect` 依序從顯式參數、當前清單純記憶體快取 `playlistCache`、原生 DOM 影片連結自動取得 1 筆 `sampleVideoId` 傳入 `listUserPlaylists`。
  - `src/shared/messaging.ts`：`ListUserPlaylistsMessage['payload']` 補上可選欄位 `sampleVideoId?: string`。
- **強化 Parser 與 HTTP 錯誤診斷**：
  - `src/core/innertube/parser.ts`：`parseUserPlaylistsResponse` 新增現代 YouTube `listItemViewModel`（`playlistEditEndpoint` / `browseEndpoint`）防禦解析、放寬遞迴深度上限至 `24`，並統一正規化 `VL` 前綴。
  - `src/core/innertube/types.ts` & `client.ts`：`InnerTubeHttpError` 新增可選 `responseDetail`，於非 2xx 回應時解析 JSON `error.status` / `error.message`（或截斷純文字）並於 `entrypoints/content.ts` 輸出 `console.warn`。
  - `src/ui/components/TransferModal.tsx` & `src/ui/hooks/useBackgroundTasks.ts`：捕捉 `InnerTubeHttpError` 時改用多語系 `getMessage('errorInnerTubeHttpStatus', ...)`，避免硬編碼未翻譯英文。
- **補齊 Vitest 回歸測試**：
  - `src/test/innertube.test.ts` 新增 5 項測試，覆蓋 `playlist/get_add_to_playlist` 主路徑與 `sampleVideoId`、`400` 降級至 `FElibrary`、`401` 不被掩蓋且保留 `responseDetail`、`listItemViewModel` 與 `VL` 前綴正規化，以及 `buildBrowsePlaylistPayload` 拒絕裸 `VL`。

---

## 4. 異動檔案清單 (Changed Files)
- `src/core/innertube/types.ts`
- `src/core/innertube/client.ts`
- `src/core/innertube/parser.ts`
- `src/core/innertube/index.ts`
- `src/shared/messaging.ts`
- `entrypoints/content.ts`
- `src/ui/components/TransferModal.tsx`
- `src/ui/hooks/useBackgroundTasks.ts`
- `src/test/innertube.test.ts`
- `docs/HANDOFF.md`
- `docs/PROGRESS.md`

*(嚴格遵守邊界：未引入 OAuth / YouTube Data API v3，未寫入任何持久化儲存，未引入 `any`，未修改 `wxt.config.ts`。)*

---

## 5. 六項驗證指令實跑結果 (Verification Results)

| 指令 | 狀態 | 實跑結果摘要 |
| :--- | :---: | :--- |
| `pnpm.cmd typecheck` | Passed | `tsc --noEmit` 0 errors（Exit 0） |
| `pnpm.cmd lint` | Passed | `eslint .` 0 errors / 0 warnings（Exit 0） |
| `pnpm.cmd format:check` | Passed | `prettier --check .` — `All matched files use Prettier code style!`（Exit 0） |
| `pnpm.cmd test` | Passed | Vitest **10 test files passed, 115 / 115 tests passed**（Exit 0） |
| `pnpm.cmd build` | Passed | `wxt build` 成功產出 `.output/chrome-mv3/`（10 files, **511.42 kB**；Exit 0） |
| `pnpm.cmd exec wxt zip` | Passed | 成功產出 `.output/listsweep-0.1.0-chrome.zip`（**156.51 kB**；Exit 0） |

---

## 6. 下一步實機覆測建議 (Next Manual Verification)
請至 Chrome `chrome://extensions` 重新載入 `.output/chrome-mv3/`（點擊 ListSweep 卡片上的「重新載入」圖示並重整 YouTube `/playlist?list=...` 分頁），覆測以下流程：
1. **開啟「移動至清單」與「複製至清單」視窗**：勾選 1 部以上影片後分別點擊「複製至清單」與「移動至清單」，確認可正常載入使用者的可編輯目標清單（含「稍後觀看」且自動排除當前來源清單），不再出現 HTTP 400。
2. **目標清單去重掃描與實際執行**：勾選「跳過目標清單已存在的影片」點擊「下一步預覽」，確認可順利進入 Dry-Run 預覽並完成複製／先加後刪原子移動。
3. **若仍有異常之診斷方式**：開啟該 YouTube 分頁 DevTools Console，篩選 `[ListSweep]` 即可直接檢視 `InnerTube <endpoint> HTTP <code>: <responseDetail>` 詳細訊息。
