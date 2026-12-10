# 攝影集網站

白色簡潔風的個人攝影集，純靜態網站，可直接放在 **GitHub Pages** 免費公開。內建後台，可以新增分類、上傳照片、貼 IG 連結，按「儲存並發布」就會直接存進 GitHub 儲存庫。

## 檔案結構

```
index.html            前台首頁（錨點選單：首頁／作品／關於／聯絡）
assets/css/style.css  樣式
assets/js/site.js     前台程式（作品牆、分類標籤、燈箱、漢堡選單）
admin/index.html      後台
admin/admin.js        後台程式（透過 GitHub API 存檔）
data/site.json        所有網站內容（分類、照片、文字、社群連結）
images/               照片（後台上傳的會自動放到 images/分類代稱/）
.nojekyll             讓 GitHub Pages 原樣輸出檔案
```

## 一、放上 GitHub Pages

1. 在 GitHub 建立新的 **Public** 儲存庫，例如 `photography`。
2. 把這個資料夾裡所有檔案上傳到儲存庫根目錄（網頁上可直接拖曳上傳，或用 GitHub Desktop）。
3. 進入儲存庫 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾 `/ (root)`，按 Save。
4. 約 1～2 分鐘後，網站網址為 `https://你的帳號.github.io/photography/`。

> 若儲存庫名稱取為 `你的帳號.github.io`，網址就會是 `https://你的帳號.github.io/`。

## 二、建立後台用的 Token（只需做一次）

1. GitHub 右上角頭像 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. **Repository access** 選 *Only select repositories*，只勾攝影集儲存庫
3. **Permissions → Repository permissions → Contents** 設為 **Read and write**
4. 產生後複製 Token（只會顯示一次）

## 三、使用後台

打開 `https://你的帳號.github.io/photography/admin/`。第一次使用時填入帳號、儲存庫名稱、分支 `main`、Token，並**設定一組後台密碼**（在 GitHub Pages 上帳號和儲存庫名稱會自動帶入）。之後在同一台電腦開後台，只要輸入密碼即可。

- **分類管理**：新增／改名／刪除分類、調整順序、寫分類簡介
- **照片管理**：
  - 選分類 → 拖曳或點選上傳照片（自動壓縮到長邊 2400px，保留直式／橫式比例）
  - 每張照片可寫標題、說明、勾「首頁精選」（主視覺最多顯示 3 張）、調整順序、移到其他分類
  - 從 IG 貼文匯入：貼上貼文連結並上傳該貼文的照片（輪播可多張），網站上只顯示照片，放大時有「在 Instagram 查看」連結
  - 任何照片都可以另外填 IG 貼文連結
- **網站設定**：網站名稱、標語、關於我文字與照片、Instagram／Threads／Email
- 改完按右上角 **儲存並發布**（或 Ctrl/⌘ + S），約 1～2 分鐘後網站更新

### 後台密碼與安全性

- **Token 用密碼加密後才儲存**：使用 AES-GCM 加密，金鑰由密碼經 PBKDF2 推導（31 萬次）。瀏覽器裡只有加密後的資料，沒有密碼就拿不到 Token，也改不了網站。
- **解鎖後 Token 只放在記憶體**：按「🔒 上鎖」、重新整理頁面或閒置 30 分鐘都會自動上鎖。
- **密碼錯誤 5 次**會暫停 1 分鐘，錯越多次等越久。
- **變更密碼**：後台「網站設定」→「後台密碼與安全」，需輸入目前的密碼。
- **忘記密碼**：在解鎖畫面點「忘記密碼？重新設定」，重新輸入 Token 並設定新密碼。舊 Token 若有疑慮，可到 GitHub 撤銷後產生新的。
- 密碼只存在各自的裝置上，換電腦或用手機時需要各設定一次（需要再輸入一次 Token）。
- 後台頁面本身是公開網址，別人打得開，但沒有密碼和 Token 什麼都改不了。
- 建議 Token 設定有效期限，並只授權這一個儲存庫。

## 四、在自己電腦預覽（選用）

瀏覽器不允許直接雙擊 `index.html` 讀取資料檔，請在資料夾內開本機伺服器：

```bash
python3 -m http.server 8000
```

然後打開 http://localhost:8000 。

## 小提醒

- `images/sample/` 是範例佔位圖，在後台刪掉範例作品時會一併從儲存庫刪除。
- iPhone 的 HEIC 格式部分瀏覽器無法讀取，請先轉成 JPG 再上傳。
- Instagram 不開放其他網站直接抓取貼文原圖，所以 IG 匯入需要自己上傳照片；還沒補照片的 IG 項目不會出現在前台。
- 要調整作品牆列高、留白、字型，改 `assets/css/style.css` 最上面的變數即可（`--row-h`、`--gap`）。

## 更新程式時

`index.html` 與 `admin/index.html` 引用 CSS／JS 時帶有 `?v=日期` 版本號。修改 `style.css`、`site.js` 或 `admin.js` 後，請一併更新這個版本號，訪客的瀏覽器才會抓新檔，不會新舊混用。
