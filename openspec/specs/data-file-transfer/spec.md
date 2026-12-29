# data-file-transfer Specification

## Purpose

定義 data.html 檔案總管的檔案傳輸行為,包含單檔上傳大小限制、大檔自動拆檔上傳、分塊自動合併下載,以及分塊檔案的列表與刪除。

## Requirements

### Requirement: 單檔直接上傳上限
系統 SHALL 允許大小不超過 95MB 的檔案以單一檔案直接上傳至 `data/`。

#### Scenario: 檔案在上限內
- **WHEN** 使用者上傳 80MB 的檔案
- **THEN** 系統以單一檔案寫入 `data/`,不拆檔

#### Scenario: 上傳失敗的提示
- **WHEN** 單檔上傳因 API 回應錯誤而失敗
- **THEN** 錯誤訊息包含「可能因超過 API 請求大小上限」的提示

### Requirement: 大檔自動拆檔上傳
系統 SHALL 在檔案超過 95MB 且不超過 500MB 時,自動拆成每塊 50MB 的分塊依序上傳,並於全部分塊成功後寫入 manifest。

#### Scenario: 拆檔上傳成功
- **WHEN** 使用者上傳 300MB 的 `big.zip`
- **THEN** 系統寫入 `big.zip.part001` 至 `big.zip.part006`,最後寫入 `big.zip.manifest.json`
- **AND** manifest 記錄原檔名、總大小、分塊數,以及每一塊的大小與 SHA-256

#### Scenario: 超過整檔上限
- **WHEN** 使用者上傳大於 500MB 的檔案
- **THEN** 系統略過該檔並顯示超過上限的錯誤

#### Scenario: 上傳中途失敗
- **WHEN** 某一分塊重試後仍失敗
- **THEN** 系統不寫入 manifest,並提示有殘留分塊及清理方式

### Requirement: 分塊自動合併下載
系統 SHALL 在使用者下載分塊檔案組時,依 manifest 檢查分塊齊全,依序取得所有分塊並逐塊驗證 SHA-256 後合併,同時顯示進度(第 n / 共 m 塊)。

#### Scenario: 支援串流寫入的瀏覽器
- **WHEN** 瀏覽器支援 File System Access API 且使用者下載分塊檔案
- **THEN** 系統先於使用者操作中跳出存檔位置選擇,再逐塊串流寫入,不將整檔載入記憶體

#### Scenario: 不支援串流的瀏覽器
- **WHEN** 瀏覽器不支援 File System Access API
- **THEN** 系統於記憶體合併成 Blob 後觸發下載
- **AND** 總大小超過 300MB 時先提示可能失敗並讓使用者選擇是否繼續

#### Scenario: 校驗失敗
- **WHEN** 任一分塊的 SHA-256 或大小與 manifest 不符,或缺少分塊
- **THEN** 系統中止下載並顯示錯誤,串流模式下放棄已寫入的半成品檔案,不提供下載

#### Scenario: 分塊取得失敗
- **WHEN** 取得某一分塊失敗
- **THEN** 系統自動重試至多 3 次,仍失敗則中止並顯示錯誤

#### Scenario: 使用者取消
- **WHEN** 使用者於下載途中取消
- **THEN** 系統停止後續請求並放棄半成品

#### Scenario: 殘留分塊
- **WHEN** 存在 `partNNN` 但沒有對應 manifest
- **THEN** 列表以「殘留分塊」標示,不提供下載,並提供清理(刪除)

### Requirement: 分塊檔案列表與刪除
系統 SHALL 將同一組分塊與其 manifest 在列表中顯示為單一項目,並在刪除時整組一併刪除。

#### Scenario: 列表顯示
- **WHEN** `data/` 內存在 `big.zip.manifest.json` 與其分塊
- **THEN** 列表顯示一列 `big.zip`,大小為原檔大小並標示分塊數

#### Scenario: 刪除整組
- **WHEN** 使用者刪除該列
- **THEN** 系統刪除所有分塊與 manifest
