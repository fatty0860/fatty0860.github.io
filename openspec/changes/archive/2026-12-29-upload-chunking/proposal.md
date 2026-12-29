## Why

`data.html` 目前單檔上傳上限為 50MB,無法上傳較大的檔案(需求最大約 500MB)。GitHub Contents API 單檔上限約 100MB,因此需要在前端自動拆檔上傳,並在下載時自動合併。

## What Changes

- 單檔直接上傳上限由 50MB 調整為 95MB(`CONFIG.maxUploadBytes`),並更新 README 說明。
- 上傳失敗時,錯誤提示補充「可能因超過 API 請求大小上限」的說明。
- 超過 95MB 的檔案自動拆成每塊 50MB 的 `<檔名>.partNNN`,最後寫入 `<檔名>.manifest.json`(含原檔名、總大小、分塊數,以及每塊的大小與 SHA-256)。整檔上限約 500MB。
- 下載分塊檔案時自動依序抓取、合併並逐塊以 SHA-256 校驗,顯示進度,失敗自動重試。支援 File System Access API 的瀏覽器以串流寫入磁碟,其餘瀏覽器於記憶體合併並在大檔時警告。
- 檔案列表將同一組分塊顯示為一列;刪除時整組(分塊與 manifest)一併刪除。

## Capabilities

### New Capabilities
- `data-file-transfer`: `data.html` 的檔案上傳(含大小限制與自動拆檔)、下載(含自動合併)與刪除行為。

### Modified Capabilities

(無,`openspec/specs/` 目前為空。)

## Impact

- 程式碼:`scripts/data.js`、可能涉及 `data.html` 與 `styles/`。
- 文件:`README.md` 的「限制與注意事項」與「常見錯誤」。
- 不變:repo 維持公開,分塊檔仍可被直接以網址下載;不提供存取控管。
- 風險:repo 容量(建議 1GB 內)會快速增加,刪除後 git 歷史仍保留;連續寫入可能觸發 GitHub secondary rate limit。
