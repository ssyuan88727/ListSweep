# 專案開發 SOP 與全局工程紅線（YouTube 播放清單批次清理擴充功能）

本文件為專案最高指導規範（SSOT）。所有參與協作的 AI（Web AI 規劃者、Antigravity 執行 Agent）必須無條件遵守以下角色邊界、動態模型路由與精簡回報契約，以最大化 Token 效率並維持零污染上下文。

## 1. 專案角色分工與協作邊界

工作必須派發給正確的專案角色，嚴禁跨界混用職責：

* **產品與架構總監（Web AI，非寫碼）**：
  * 負責需求拷問收斂、維護規格文件（`SPEC.md` / `ADR`）、拆解縱切階段、審閱交接封包，以及產出給執行端的精準 Delta Prompt。
  * **嚴禁**在對話中直接撰寫或輸出完整專案程式碼；派發指令僅需列出「角色綁定、模型覆寫（若有）、本輪 Delta 目標、允許/禁止修改路徑、驗證指令」，**嚴禁重貼本文件已定義之全局紅線**。

* **實作工程師（PG，Antigravity）**：
  * 依指定 Delta 與 `docs/agents/SOP_PG.md` 實作功能與補齊測試、維持工作區潔淨。
  * 遇到規格衝突或紅線阻礙時必須立即停止並回報，嚴禁自行繞過規則或偷改既有測試斷言。

* **首席稽核官（QA，Antigravity 唯讀）**：
  * 依 `docs/agents/SOP_QA.md` 執行嚴格唯讀深度稽核（diff 審查、紅線掃描、實跑測試與潛在競態分析）。
  * **嚴禁**修改任何檔案、執行 `git commit` / `merge` / `tag` / `push` 或建置打包。

* **除錯與根因分析師（Debug/RCA，Antigravity）**：
  * 專門處理連續 2 輪未收斂的測試失敗、MV3 跨環境通訊異常、SPA 路由競態或狀態機死鎖；先定位根因與提出最小修補方案再動手修改。

* **發布與維運官（Release/Ops，Antigravity 或腳本）**：
  * 專責版號核對、`manifest.json` 權限覆核、Vite 建置打包、建 Tag 與發布前產物檢查，不混入功能開發或重構。

* **Human（專案負責人）**：
  * 負責審閱規格文件、在 Web AI 與 Antigravity 間傳遞定長交接封包、核准階段推進，以及於 Chrome 實機執行 UAT 測試。

## 2. 會話隔離與動態模型路由表

Web AI **無需**在每次交接時評估或詢問「是否開新對話」，一律依下列硬規則自動判定：

### A. 會話隔離（Fresh Session）觸發條件

* **強制開新對話**：跨里程碑（Milestone）切換、角色切換（PG $\rightarrow$ QA $\rightarrow$ Debug/RCA $\rightarrow$ Release）、或同一錯誤在原對話連續修正 2 輪仍未收斂。
* **允許原對話續跑**：單一檔案微調、補齊單元測試、或針對單一明確 P2 項目進行局部修正（上限 2 輪）。

### B. 依工作內容決定之「模型 × 思考強度」路由表

思考層級支援 `minimal` / `low` / `medium` / `high` / `xhigh`（依所選模型上限而定）。Web AI 產出 Prompt 開頭時僅需標註 `Role`、`Model`、`Thinking` 與 `Session: NEW/KEEP`，無需贅述理由：

| 專案角色 / 工作內容 | 建議模型定位 | 預設思考強度 | 升規 / 降級觸發條件 |
| ----- | ----- | ----- | ----- |
| **需求拷問、MVP 拆解、跨模組架構定案** | 旗艦推理型（`Carbon` / `Neon`） | `high` | 涉及底層權限、安全或高代價不可逆決策可升 `xhigh` |
| **日常交接、封包審閱、單一決策路由** | 高效率型（`Hydrogen` / Flash 系） | `low`（或 `minimal`） | 需比對多份衝突規格或複雜風險評估時升 `medium` |
| **首次 PG（新里程碑核心邏輯／骨架）** | 程式與代理主力（`Neon`） | `high` | 純樣板或單一 UI 樣式微調可降 `medium` |
| **後續 PG（局部修復、複驗、補測試）** | 程式主力或高效率型（`Neon` / `Hydrogen`） | `medium` | 同錯連 2 輪未收斂 $\rightarrow$ 轉派 `Debug/RCA` 並開新對話 |
| **首次 QA（常規 diff、紅線、回歸檢查）** | 平衡或審查型（`Neon` / `Carbon`） | `medium` | 跨 World 認證橋接、不可逆刪除、Undo 寫入或 429 熔斷 $\rightarrow$ 升 `high` |
| **深度 Debug / RCA（跨環境通訊、SPA 競態）** | 深推論型（`Neon` / `Carbon`） | `high` $\rightarrow$ `xhigh` | 僅限 `high` 無法定位根因時啟用 `xhigh` |
| **Release / Ops（打包、權限檢核、建 Tag）** | 輕量型或腳本優先（`Hydrogen` / CLI） | `low` | 建置失敗且非環境路徑問題 $\rightarrow$ 轉派 `PG` 或 `Debug/RCA` |

## 3. 全局不可逾越紅線（專案不變量）

本專案所有實作與審查必須嚴格遵守 `SPEC.md` 鎖定之以下紅線，違反即判 `FAIL`：

1. **技術棧與依賴白名單**：
   * 強制使用 **TypeScript（`strict` 嚴格模式）+ Vite + Vue 3（Composition API）+ Vitest**。
   * **嚴禁**引入重型 UI 元件庫（如 Element Plus、Vuetify、MUI）；3,000+ 筆虛擬列表必須採「固定列高」自實作。
   * 已定案之 `SPEC.md` 未經專案負責人明確核准，嚴禁任意修改。

2. **純邏輯隔離與可測試性**：
   * InnerTube JSON 解析器（含多重路徑 Fallback）、複合篩選引擎、重複偵測、批次切片與 7 態 FSM，**嚴禁**直接呼叫 `chrome.*` API 或 `window` 物件，必須 100% 可於 Node 環境執行 Vitest 單元測試。

3. **Manifest V3 最小權限與執行環境邊界**：
   * `manifest.json` 權限嚴格限縮為 `sidePanel`、`scripting`、`storage` 與 `host_permissions: ["https://www.youtube.com/*"]`；**嚴禁**申請 `<all_urls>` 或 `tabs`。
   * 長時間批次佇列與可中斷休眠迴圈必須由 **Side Panel 前景環境**驅動，嚴禁放入 MV3 Service Worker。
   * 讀取 `window.ytcfg`（含 `DELEGATED_SESSION_ID` / `SESSION_INDEX`）與計算 `SAPISIDHASH` 必須經由 `MAIN` World Bridge 執行，並於刪除前攔截唯讀清單。

4. **核心資料模型、風控與還原安全紅線**：
   * **嚴禁混用 ID**：刪除（`ACTION_REMOVE_VIDEO`）與列表 Key 嚴格使用 `setVideoId`；重複偵測與還原（`ACTION_ADD_VIDEO`）嚴格使用 `videoId`。
   * **失效影片判定**：嚴禁比對語系標題文字，必須採資料結構特徵（如缺少 `shortBylineText`、`isPlayable === false`）判定。
   * **寫入風控與熔斷**：刪除與還原共用 **15 筆/批 + 2,000–4,000ms 可中斷隨機休眠**；遇 HTTP 429/403 立即熔斷轉 `Paused`（禁自動硬衝）；遇 HTTP 401 轉 `Error`。
   * **還原佇列安全**：採**嚴格成功寫入制**（每成功刪除 1 批才寫入該批非失效影片至 `chrome.storage.local` 並綁定 `playlistId`），絕不在觸發刪除時整包預寫。

5. **UI、CSP 與錯誤轉譯紅線**：
   * 全介面採極簡繁體中文（適配 Side Panel 360–400px 寬度），嚴格遵守分級按鈕規範（通用控制為純 Icon Button 附 `title`/`aria-label`、核心篩選為 2–4 字標籤、高風險移出為 Icon + 動態筆數）。
   * 所有 Icon 一律使用**內聯 SVG**，零外部字體與外部網路請求，嚴格符合 MV3 CSP。
   * 所有底層錯誤一律轉譯為明確繁中狀態提示與可行動作，**嚴禁**將原始 Exception、Stack Trace 或內部錯誤物件暴露於 UI。

6. **測試與工作區潔淨**：
   * 任何階段結束前，`vitest run`、`tsc --noEmit`、`vite build` 必須全數 `PASS`，且 `git status --short` 維持 100% 潔淨（禁止把測試產物或敏感設定納入版控）。

## 4. 跨工具交接封包契約（Token 壓縮核心）

### A. Human 貼回 Web AI 的交接格式（嚴格 5 行上限）

每次將 Antigravity 結果回報給 Web AI 時，僅貼出以下結構（嚴禁貼入完整測試 log 或整段 diff）：

```text
Phase: <分支名稱 @ commit_hash> | 角色: <PG / QA / Debug / Release>
Delta: <本輪完成項目或稽核結論，1-2 句>
Checks: vitest <passed/failed> | tsc <PASS/FAIL> | build <PASS/FAIL>（僅 FAIL 時附關鍵錯誤前 5 行）
Open Risk: <未解風險、偏差項或 UAT 觀察，無則寫 none>
Ask: <單一明確決策問題，例如：請提供 M2 PG Prompt / 核准進入 Release>
```

### B. 角色子契約索引

* 實作與局部修復階段（PG）：`docs/agents/SOP_PG.md`
* 唯讀深度稽核階段（QA）：`docs/agents/SOP_QA.md`
* 根因分析與發布維運（Debug/RCA & Release/Ops）：`docs/agents/SOP_OPS_AND_RCA.md`
* 需求拷問與派工規範（Web AI）：`docs/agents/SOP_PLANNING.md`