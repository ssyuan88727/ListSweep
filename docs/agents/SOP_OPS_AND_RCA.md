# 根因分析（RCA）與發布維運（Ops）契約

本契約適用於認領 **Debug/RCA（除錯與根因分析師）** 或 **Release/Ops（發布與維運官）** 角色之 Antigravity Agent。執行前必須先載入根目錄 `AGENTS.md`。

---

## 1. Debug / RCA（根因分析師）執行規範

- **啟動時機**：當 PG 針對同一錯誤連續 2 輪修復未收斂，或 QA 發現並發死鎖、跨 Tick 競態、時區／狀態機異常等深層缺陷時啟用。
- **先診斷、後動手（兩階段紀律）**：
  1. **只查不改**：先透過日誌、最小重現測試或靜態追蹤定位確切根因（Root Cause），嚴禁在未確認根因前盲目試錯改碼。
  2. **最小修補與回歸保護**：確認根因後，僅針對根因施加最小侵入式修補，並補寫能 100% 穩定重現該 Bug 的自動化回歸測試。
- **回報格式（上限 <= 300 字）**：

```text
1. Root Cause: <檔案:行號> + 觸發時序與根本原因（2 句內）
2. Fix & Diff: <commit_sha> | 最小修補摘要與新增回歸測試檔名
3. Checks: <指令> -> <PASS/FAIL> (<passed> passed, <warnings> warnings)
4. Residual Risk: <剩餘邊界風險或 none>
```

## 2. Release / Ops（發布與維運官）執行規範

1. **啟動時機**：_僅在 QA 首輪或複驗給出 PASS（P0 = 0 且 P1 = 0） 並經使用者 UAT 確認後啟用。_
2. **嚴禁混入功能改動**：*發布階段只允許執行版號核對、合併至目標分支、建立 Annotated Tag、執行建置／*打包／簽章腳本與產物驗證，嚴禁順手修改業務邏輯或測試程式碼。\*
3. **發布前強制檢查清單**：
   _確認工作區潔淨（git status --short 為空），且全套測試於發布基線 PASS。_
   _確認敏感憑證（如金鑰、client_secret.json、本機 .db）未包入任何發布壓縮檔或安裝包。_
   _建置產物（如 .exe、.apk、.jar／打包目錄）須執行基本啟動或簽章／雜湊驗證。_

回報格式（上限 <= 200 字）：

```text
1. Release: <branch> @ <commit_sha> | Tag: <tag_name>
2. Artifact: <產物路徑/檔名> | 大小與簽章/啟動檢查結果
3. Git Clean: `git status --short` -> clean（敏感檔排除確認：YES）
4. Next: <可交付 UAT／正式環境部署，或失敗回滾狀態>
```
