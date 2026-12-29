# fatty0860.github.io

這是 [fatty0860](https://github.com/fatty0860) 的 GitHub Pages 個人主頁專案。

## 專案結構

- `index.html`：主頁內容結構
- `data.html`：檔案總管頁面，瀏覽／上傳／下載 `data/` 目錄中的檔案
- `data/`：檔案總管管理的資料目錄（`.gitkeep` 僅用於保留空目錄，不會顯示於頁面）
- `styles/main.css`：共用樣式設定（支援系統深色 / 淺色模式）
- `styles/data.css`：檔案總管頁面樣式
- `scripts/main.js`：共用前端腳本
- `scripts/data.js`：檔案總管邏輯（透過 GitHub REST API 操作 `data/` 目錄）
- `.nojekyll`：停用 Jekyll 處理，直接作為純靜態網站發布

## 檔案總管（data.html）

網址：<https://fatty0860.github.io/data.html>（首頁導覽列的「檔案總管」也可進入）

GitHub Pages 只能提供靜態網頁，無法接收上傳。`data.html` 是在瀏覽器中直接呼叫 GitHub REST API，讀寫本 repository 的 `data/` 目錄。

| 功能 | 是否需要 Token |
| --- | --- |
| 瀏覽目錄、進入子目錄 | 不需要 |
| 下載檔案 | **需要** |
| 上傳檔案 | **需要** |
| 刪除檔案 | **需要** |

### 一、建立 GitHub Token（只需做一次）

1. 前往 [Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens/new)。
2. **Token name**：自行命名，例如 `pages-data-upload`。
3. **Expiration**：設定到期日（建議不要選永不過期）。
4. **Repository access**：選擇 **Only select repositories**，只勾選 `fatty0860/fatty0860.github.io`。
5. **Permissions → Repository permissions**：將 **Contents** 設為 **Read and write**。
6. 點選 **Generate token**，複製產生的 `github_pat_...` 字串（離開頁面後就無法再查看）。

### 二、在網頁上設定 Token

1. 開啟 `data.html`，展開上方的「**GitHub 授權設定**」。
2. 貼上 Token，視需要勾選「**記住在此瀏覽器**」：
   - 不勾選：Token 存在 `sessionStorage`，關閉分頁後即清除。
   - 勾選：Token 存在 `localStorage`，下次開啟仍有效（請勿在公用電腦勾選）。
3. 點選「**儲存**」，狀態顯示「已設定 Token（可下載、上傳與刪除）」即完成。
4. 不再使用時可點「**清除**」移除 Token。

### 三、上傳檔案

1. 透過路徑導覽或點選資料夾，切換到要上傳的目錄（預設為 `data/`）。
2. 以下任一方式上傳（可一次選多個檔案）：
   - 點選右上角「**⬆ 上傳檔案**」選擇檔案。
   - 直接將檔案**拖曳**到檔案列表區域放開。
3. 若目錄中已有同名檔案，會詢問是否覆蓋。
4. 頁面下方的操作紀錄會顯示上傳結果，完成後列表會自動重新整理。

每次上傳都會在 `main` 分支產生一筆 commit（訊息為 `Upload data/<檔名> via data.html`；覆蓋時為 `Update ...`）。

### 四、下載與刪除

- **下載**：設定 Token 後，點選檔名或該列的「**下載**」按鈕。
- **刪除**：設定 Token 後才會出現勾選欄、「**刪除**」與「**刪除所選**」按鈕，可單檔刪除或勾選多個檔案批次刪除；確認後會逐一產生刪除的 commit。

### 限制與注意事項

- 單一檔案直接上傳上限為 **95MB**（`scripts/data.js` 的 `CONFIG.maxUploadBytes`；GitHub API 上限約 100MB）。
- 超過 95MB、至 **500MB** 的檔案會**自動拆成每塊 50MB**（`<檔名>.part001`、`.part002`…），全部上傳成功後才寫入 `<檔名>.manifest.json`（含每塊大小與 SHA-256）。列表會把整組顯示成一列「檔名（N 塊）」，刪除時整組一併刪除。
- 拆檔的檔案需在 `data.html` 下載，網頁會依序抓取分塊、逐塊校驗後自動合併。Chrome／Edge 會先詢問存檔位置並串流寫入磁碟；其他瀏覽器在記憶體合併，超過 300MB 會先警告。
- 拆檔上傳中途失敗時不會寫入 manifest，已上傳的分塊會顯示為「（殘留分塊）」，只能刪除，請刪除後重新上傳。
- 分塊檔案仍在公開的 `data/` 目錄中，任何人都可直接下載各分塊自行合併；拆檔**不是**存取控管。
- 每個大檔會永久佔用 repository 容量（刪除後 git 歷史仍保留），GitHub Pages 站台建議 repository 保持在 1GB 以內。
- 上傳後檔案會立即出現在列表中；若要透過 `https://fatty0860.github.io/data/<檔名>` 直接存取，需等待 GitHub Pages 重新部署（約 1 分鐘）。
- 上傳後本地 repository 會落後遠端，修改程式碼前請先執行 `git pull`。
- 本 repository 為公開狀態，`data/` 中的檔案**任何人都可以瀏覽與下載**，請勿上傳機密資料。
- 未設定 Token 時，GitHub API 每小時約有 60 次請求限制；設定 Token 後可提高上限。

### 常見錯誤

| 訊息 | 原因與處理 |
| --- | --- |
| `401 Bad credentials` | Token 錯誤或已過期，請重新建立並設定 |
| `403` / `404`（上傳時） | Token 未授權此 repository，或 Contents 權限不是 Read and write |
| `403 API rate limit exceeded` | 未登入時的請求次數已用完，設定 Token 或稍後再試 |
| 找不到目錄 `data` | repository 尚未推送，或 `data/` 目錄不存在 |
| 上傳失敗，訊息含「可能因超過 API 請求大小上限」 | 單檔 base64 後超過 API 請求大小，可調低 `CONFIG.maxUploadBytes`／`chunkBytes` |
| 下載時「缺少分塊」或「SHA-256 校驗失敗」 | 分塊遺失或內容不符，請刪除該檔案後重新上傳 |

## 本地預覽

```bash
python3 -m http.server 8000
```

接著在瀏覽器開啟 `http://localhost:8000` 即可預覽。

> 本地預覽時，`data.html` 讀取的仍是 GitHub 上的 `data/` 目錄，上傳也會直接寫入遠端 repository。
