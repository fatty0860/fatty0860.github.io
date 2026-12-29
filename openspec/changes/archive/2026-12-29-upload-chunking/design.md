## Context

`data.html` 為純前端靜態頁,透過 GitHub Contents API 上傳(整檔 base64)、下載與刪除 `data/`。repo 為公開,公司網路僅確定可連 `api.github.com`。Contents API 單檔上限約 100MB,base64 會使請求體積增加約 33%。

## Goals / Non-Goals

**Goals:**
- 單檔上限調到 95MB,支援至 500MB 的拆檔上傳與自動合併下載。
- 記憶體使用只與單塊大小相關(上傳),下載盡量串流。

**Non-Goals:**
- 不做存取控管或禁止直接網址下載(repo 維持公開)。
- 不使用 Google Drive、Git LFS、Releases。
- 不處理 repo 容量回收(git 歷史)。

## Decisions

- **分塊大小 50MB**:base64 後約 67MB,離 API 邊界有餘裕。
- **命名**:`<原檔名>.partNNN`(三位數)加 `<原檔名>.manifest.json`;以 manifest 為整組的存在依據。
- **manifest 最後寫入**:沒有 manifest 的分塊視為殘留,避免列表顯示不完整的檔案。
- **SHA-256 逐塊記錄**:`crypto.subtle.digest` 不支援增量計算,因此 manifest 記錄每塊的大小與 SHA-256,不記整檔 hash。上傳時每塊各算,下載時逐塊驗證,串流與記憶體合併模式皆適用,記憶體只需單塊大小。
- **序列上傳與重試**:逐塊序列 PUT,失敗以退避重試,降低 secondary rate limit 風險。
- **下載流程**:檢查 Token → 取 manifest → 確認分塊齊全 → 選擇輸出方式 → 逐塊取得(`Accept: application/vnd.github.raw`)並驗證 → 輸出。
- **輸出方式**:支援 `showSaveFilePicker` 時,必須在使用者點擊的同一個操作中先跳出存檔選擇,再開始抓取,串流寫入;否則記憶體合併成 Blob,超過 300MB 先提示。
- **失敗處理**:每塊最多重試 3 次;校驗失敗或使用者取消時,串流模式呼叫 `writable.abort()` 放棄半成品。
- **殘留分塊**:沒有 manifest 的 `partNNN` 顯示為「殘留分塊」,不提供下載,僅提供刪除。
- **列表合併**:前端依 `*.manifest.json` 與同名分塊分組顯示,隱藏單獨的分塊。

## Risks / Trade-offs

- repo 容量快速成長,刪除後歷史仍保留 → README 說明,不在此變更解決。
- 分塊在公開 repo 可被直接下載並自行合併 → 已接受。
- 邊界行為(95MB 單檔、50MB 分塊)需實測 Contents API → 實作時驗證,必要時下調。
- Firefox/Safari 記憶體合併可能失敗 → 警告並說明。
