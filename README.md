# unlinux

在 GitHub Pages 上開一個 ARM64 Alpine Linux 工作區。編輯器、AI CLI、Git 和 Node.js 使用同一份客體檔案。首次開機會建立可修改的 Signal Garden 範例網站，位置是 `/home/user/my-site`。整個 IDE 以靜態檔案發布。

開發工作區位於網站首頁。[OpenCode 實作教學](public/tutorial/index.html) 發布在站內的 `tutorial/`，包含提示詞、Node.js 啟動指令、互動 Welcome Page 與可下載的參考原始碼。

## 哪些功能沿用 unkernel，哪些由 unlinux 實作？

unkernel 負責在瀏覽器內執行 Linux。unlinux 直接使用上游發布的 WebAssembly 核心、JavaScript SDK 和 Alpine 映像，沒有修改上游核心原始碼。這個 repo 的主要工作，是讓編輯器、終端、AI CLI 和網站預覽操作同一個專案目錄。[unkernel 上游](https://github.com/pithings/unkernel) · [本站建置腳本](scripts/build.mjs)

| 功能 | 直接沿用的元件 | unlinux 實作的部分 |
| --- | --- | --- |
| Linux 開機與磁碟 | unkernel 的 ARM64 執行環境、Alpine 映像與持久磁碟 | 開機流程、記憶體設定與初始專案 |
| 編輯器與終端 | unkernel 的程序與虛擬終端（PTY）、xterm.js 的終端畫面 | 檔案樹、文字編輯器、儲存衝突檢查與多終端切換 |
| 本機資料夾 | 瀏覽器提供目錄讀寫權限，unkernel 提供 9p 與 `vm.mount()` | 將選取的資料夾掛到 `/mnt/project`，把 Linux 的讀寫與改名傳回本機 |
| 網站預覽 | unkernel 的 `vm.fetch()` 可讀取客體內的 HTTP 服務 | 在工作區顯示預覽、切換連接埠，透過 Service Worker 轉送多頁網站的請求 |
| Node.js、Git 與 AI CLI | Node.js、npm、Git、gh，以及 Claude Code、Codex、agy、OpenCode 的發行檔 | 打包 ARM64 開發工具、按需安裝與校驗，以及在目前專案目錄啟動工具 |
| VPS 自架 | unkernel 的 Wisp 用戶端、第三方 Wisp 伺服器與 Caddy | 工作區和中繼的 Docker 映像、Compose、登入驗證及端到端測試 |

**本專案維護的程式與設定共 3,968 行**。其中工作區介面與瀏覽器整合占 2,471 行，建置與工具打包 664 行，測試 351 行，教學與範例 292 行，設定 190 行。統計包含空白行，排除第三方檔案、壓縮包、README 與套件鎖檔。[原始碼統計版本 356ad91](https://github.com/clarencechien/unkernelpoc/tree/356ad91)

**GitHub Pages 發布檔案合計 83.40 MiB**。按檔案大小計算，unkernel SDK、核心與 Alpine 映像占 11.20%，其他第三方元件與重新打包的工具占 88.68%，專案自己的前端、腳本與範例占 0.11%。最大的一項是 72.35 MiB 的 Node.js、npm、Git 與 gh 工具包，選用時才下載。百分比各自四捨五入。[發布體積統計版本 a98db44](https://github.com/clarencechien/unkernelpoc/tree/a98db44)

## 開發另一個網站

1. 使用支援 WebAssembly JSPI 的桌面瀏覽器，以 HTTPS 或 localhost 開啟工作區。等候右上角顯示「執行中」。
2. 在左側選擇 `index.html`、`style.css` 或 `app.js`。按 **Ctrl / Cmd + S** 儲存，或點 **執行預覽** 儲存並更新畫面。加號可以建立 `src/main.js` 等巢狀路徑。
3. 點 **Node.js / npm → 安裝並開啟終端**。同一個延遲載入的工具包也提供 Git 和 gh。在專案目錄執行下列指令，然後從預覽位址列右側的設定選擇連接埠 3000。

   ```sh
   node -p 'process.version'
   npm run dev
   ```

4. 新增另一個終端機即可保留目前的伺服器。從終端或 AI 工具改完檔案後，點檔案總管的重新整理以讀回變更。編輯器儲存前會檢查磁碟上的版本。
5. 要提交整個網站，可在終端執行 `git init`、`git add .`、`git commit`，設定作者、remote 並推送到自己的儲存庫。也可以直接用上方的 **GitHub** 按鈕同步單一文字檔。

預設的單頁快照會從客體的 HTTP 伺服器讀取實際 HTML、樣式、一般腳本與圖片，再在隔離的 iframe 顯示。內建靜態伺服器使用 8000 埠。多頁網站、ES 模組或動態 API 可切換到 **HTTP 連接埠** 模式，透過 Service Worker 轉送 HTTP 請求到該分頁的 Linux。WebSocket、HMR 與長時間串流沒有納入這個精簡橋接，變更後可手動重新預覽。

## 開啟電腦上的資料夾

在桌面 Chrome 或 Edge 開啟工作區，等 Linux 啟動後點 **開啟本機資料夾**，選取目錄並授予讀寫權限。檔案總管會顯示目錄內容，新的終端與 AI CLI 會從 `/mnt/project` 開始。編輯器儲存與終端寫檔會直接更新所選目錄。從電腦上的其他編輯器修改後，點檔案總管旁的重新整理即可讀回。原本開啟的終端可執行 `cd /mnt/project`。

本機資料夾的靜態預覽使用 8001 埠。點 **關閉本機資料夾** 會重新啟動客體並回到內建專案。下次開啟資料夾時會再請你選取。目錄挑選需要 HTTPS 或 localhost，以及瀏覽器允許網站讀寫檔案。掛載提供一般檔案的讀寫與改名。符號連結、硬連結及部分瀏覽器的目錄改名受限，依賴這些操作的套件可以安裝在客體磁碟。

[色票採集所示範網站](https://clarencechien.github.io/unkernelpoc/demo/) 是用工作區編輯器建立的互動單頁網站。將 [demo 原始檔](public/demo) 放在同一個目錄並掛載，安裝 Node.js 後在終端執行 `node server.cjs`。將預覽埠設為 **3000**，按「下一組色票」即可切換北海岸、大稻埕和阿里山三組色彩。

## AI CLI

從環境設定選 **2 GiB**，重新開機後點左側工具。每個工具使用獨立的互動式 PTY，終端右上角可以放大。已安裝的工具保存在客體的 home。

| 指令 | 已驗證版本 | 啟動行為 |
| --- | --- | --- |
| `claude` | 2.1.332 | Anthropic 的 ARM64 musl 執行檔 |
| `codex` | 0.172.0 | 保留官方 vendor 樹與輔助程式，互動介面以 `--no-daemon` 啟動 |
| `agy` | 1.5.18 | Google Antigravity 的 ARM64 glibc 版本，搭配工具私有的載入器與函式庫 |
| `opencode` | 2.4.2 | 官方 ARM64 musl 版本，使用開發工具包的 C++ 函式庫 |

有 Wisp 時，安裝器從客體下載官方發行檔。沒有 Wisp 時，頁面會嘗試從瀏覽器直接下載，遇到跨來源限制會顯示官方下載連結，也可以在安裝視窗選取本機的鎖版壓縮檔。兩種方式都會校驗 SHA-256。單一 AI 發行檔約 90–170 MiB，下載、解壓和執行需要額外的時間、磁碟及記憶體。完成模型對話還需要客體可連外，以及對應服務的帳號或 API 金鑰。

## 網路與 GitHub

| 操作 | 連線條件 |
| --- | --- |
| 編輯、網站預覽、跑 Node、安裝內附工具、Git 本機提交 | 靜態網站資產可讀即可 |
| 網頁的 GitHub 單檔讀寫 | 瀏覽器直接存取 GitHub REST API；私有檔案與提交需提供 repository Contents 權限的 token |
| 客體中的 npm 安裝網路套件、git clone/push、gh、AI 模型呼叫 | 在環境設定填入允許本站來源的 `wss://` Wisp v1 端點，儲存並重新開機 |

GitHub 面板的 token 只留在分頁記憶體。既有遠端檔案須先讀入，提交時帶入原始 blob SHA，GitHub 拒絕版本衝突時會顯示錯誤。從終端操作 GitHub 時，使用者可在客體輸入 `gh auth login --hostname github.com --git-protocol https --web`，到外部瀏覽器完成裝置登入，再用 `gh auth setup-git` 配置 Git。終端的登入狀態由各 CLI 儲存在客體磁碟。

## 在 VPS 上自架工作區與 Wisp

Compose 包含三個服務。`web` 用 Caddy 提供開發工作區、教學、Demo 與 HTTPS，將 `/wisp/` 轉送到 `wisp`，將 `/research/` 轉送到 `research`。開發工作區的 Alpine、Node.js 和 AI CLI 在訪客的瀏覽器執行。研究頁的 Pi 在 VPS 執行。編輯器掛載的本機資料夾屬於開啟網頁的那台電腦。

1. 準備有 Docker Engine 與 Compose v2 的 VPS。將網域的 A 記錄指向 VPS，有配置 IPv6 才設定 AAAA。讓 TCP 80、443 對外可達，供 Caddy 取得憑證和提供 HTTPS。
2. 在 VPS 取得專案、建立設定，並產生登入密碼的 bcrypt 雜湊。最後一行會提示你輸入密碼。

   ```sh
   git clone https://github.com/clarencechien/unkernelpoc.git
   cd unkernelpoc
   cp .env.example .env
   docker run --rm -it caddy:2-alpine caddy hash-password
   ```

3. 編輯 `.env`。將 `WORKSPACE_DOMAIN` 設為自己的網域，例如 `dev.example.com`，填入 `WORKSPACE_USER`，再將完整雜湊貼在 `WORKSPACE_PASSWORD_HASH` 的**單引號內**，以保留其中的 `$` 字元。啟動服務。

   ```sh
   docker compose config -q
   docker compose up -d --build
   docker compose ps
   ```

4. 開啟 `https://dev.example.com/`（換成自己的網域），輸入帳號及原始密碼。第一次開機會自動選用 `wss://dev.example.com/wisp/`。可在齒輪設定查看或改用其他中繼。點 **Node.js / npm → 安裝並開啟終端**，在工作區終端執行 `npm ping --registry=https://registry.npmjs.org/`，看到 `PONG` 即表示客體已透過 VPS 連到 npm。

工作區與 WebSocket 使用相同的登入驗證。中繼只接受這個 VPS 工作區的瀏覽器來源，6001 埠只在 Compose 網路內提供服務。Wisp 使用 TCP，並啟用上游預設的私有及回環位址封鎖。獨立的 GitHub Pages 工作區可在齒輪設定填入它有權使用的其他 Wisp。

查看啟動與憑證紀錄可執行 `docker compose logs --tail=80 web wisp`。更新使用 `git pull --ff-only` 及 `docker compose up -d --build`。停機使用 `docker compose down`，憑證保存在 Caddy 的具名 volume 中。[Wisp 上游專案與授權](https://github.com/MercuryWorkshop/wisp-server-python)

### 只架 Wisp，沿用 GitHub Pages 工作區

若 VPS 已有 HTTPS 反向代理，可以單獨建置 Wisp，將容器連接埠綁定到 VPS 的回環位址。

```sh
docker build -t unlinux-wisp ./docker/wisp
docker run -d --name unlinux-wisp --restart unless-stopped \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  -p 127.0.0.1:6001:6001 unlinux-wisp
```

以下範例適用於直接接收瀏覽器連線的 Caddy。請將網域、GitHub Pages 來源及 `203.0.113.10/32` 換成自己的值。填入你電腦或 VPN 的公網出口 IP，讓中繼只接受你從該位址發出的連線。Pages 的 Origin 只包含協定與主機名稱。

```caddy
relay.example.com {
    @workspace {
        path /wisp/
        header Origin https://your-account.github.io
        header Upgrade websocket
        remote_ip 203.0.113.10/32
    }
    handle @workspace {
        reverse_proxy 127.0.0.1:6001
    }
    handle {
        respond 403
    }
}
```

在 GitHub Pages 工作區的環境設定填入 `wss://relay.example.com/wisp/`，儲存並重新開機。

## 發布到 GitHub Pages

**本儲存庫的正式站**。[開發工作區](https://clarencechien.github.io/unkernelpoc/) 與 [OpenCode 教學](https://clarencechien.github.io/unkernelpoc/tutorial/) 共用一個 GitHub Pages 站點。原始碼在 `main`。推送至 `main` 會執行 **Build unlinux**，建置、測試並上傳可下載的 Pages artifact。正式站採用 **Deploy from a branch → gh-pages → /(root)**。發布新版時，將測試通過的 `dist/` 內容連同 `.nojekyll` 提交到 `gh-pages`，GitHub 就會自動部署。

**從靜態包部署**。把靜態 ZIP 解壓後的檔案連同 `.nojekyll` 放到 Pages 發布分支的根目錄，選擇 **Deploy from a branch**。靜態包中每個檔案最多 16 MiB，可透過 GitHub 網頁上傳或用 Git 推送。應用程式使用相對 URL，支援 `https://帳號.github.io/儲存庫/`。直接雙擊本機 HTML 的 `file://` 方式無法啟動客體。

**本機建置**。需要 Node 24+ 和 curl。第一次建置會從鎖版 GitHub Release 取得 Alpine 並比對 SHA-256。

```sh
npm ci
npm run build
npm test
npm run dev
```

開啟 `http://localhost:5173/`。測試本身會開機、安裝工具、執行伺服器並重開客體，可能需要一至數分鐘。

## 體積與儲存

| 項目 | 大小或設定 |
| --- | --- |
| 固定版本 unkernel，含 base initramfs | gzip 約 4.22 MiB |
| Alpine 3.24.4 ARM64 | 3.86 MiB，以 HTTP Range 讀取 |
| 客體靜態伺服器 darkhttpd | 53 KiB gzip |
| Node 24.22.3、npm 11.19.1、Git 2.54.1、gh 2.83.2 | 72.35 MiB，共用函式庫，選取工具時才下載 |
| Antigravity 專用 glibc | 1.22 MiB，選用 agy 時載入 |
| 客體 RAM | 預設 512 MiB，可選 256 MiB 至 2 GiB |
| IndexedDB 資料磁碟 | 8 GiB 邏輯容量，按實際寫入配置 |

只啟動一顆 CPU，透過 Worker 執行核心，無需 GitHub Pages 設置跨來源隔離標頭。套件不包含桌面、GPU 執行環境或四個大型 AI 執行檔。磁碟以站點來源與專案路徑識別，Web Lock 限制同一時間只有一個分頁能寫入。清除網站資料會移除磁碟。若瀏覽器無法提供持久磁碟，畫面會標示暫存。

## 驗證與來源

測試用 ARM64 客體完成檔案編輯、HTTP 讀回、Node 與 npm 執行、Git 提交、重開機後讀回網站與提交紀錄。另經開發環境的 HTTPS 代理，使用正常 TLS 驗證複製了 GitHub 公開儲存庫。四個 AI CLI 均有原生啟動測試，Codex 和 Antigravity 到達登入選單，OpenCode 的客體服務回傳 HTTP 200。GitHub Pages 已完成正式部署。VPS 版的 Compose 測試會啟動三個服務，從 Chromium 工作區裡執行 npm 連線檢查。模型登入後的對話仍需另行驗證。

[unkernel 固定版本](https://github.com/pithings/unkernel/releases/tag/v0.2.0-261127-3b71fa5) 提供核心與映像。[darkhttpd](https://github.com/emikulic/darkhttpd/tree/v1.16) 提供專案靜態伺服器。授權檔隨資產附上。開發工具包、glibc 相容層及靜態伺服器的重建入口分別是 `scripts/fetch-pack.py`、`scripts/rebuild-glibc.mjs`、`scripts/rebuild-httpd.sh`。

### 重跑掛載與網站預覽驗收

啟動本機編譯版工作區後，在另一個終端執行 `npm run test:browser`。測試預設連到 `http://localhost:5173/` 並啟動 `/usr/bin/chromium`，可用 `STUDIO_URL` 與 `CHROME_BIN` 指定其他位置。測試用瀏覽器私有儲存空間（OPFS）的真實目錄 handle 取代系統挑選視窗，其餘步驟都走工作區介面，包括安裝工具、終端執行 Node 及按鈕互動。`npm test` 另外會將暫存的實體目錄掛入 Linux，驗證雙向讀寫。

## 研究 unlinux 與 VPS 研究筆記

[公開 HTML 實驗報告](https://clarencechien.github.io/unkernelpoc/research/) 會顯示最新量測與 Pi 筆記，點選目錄可分享單篇報告。公開頁只讀取研究報告；提交指令請使用 VPS 研究頁。

**Research unlinux** 每週一 11:37（台北時間）及研究流程更新後執行，亦可從 Actions 手動啟動。預設的 `auto` 模式會接續未完成研究；有題目結案後，下一次觸發由 Pi 參考歷史量測和專案程式，自動選擇尚待驗證的問題。每次觸發只執行一題。第一個研究目標是 100 與 1,000 檔的專案索引。Pi 能定義哪些檔案要讀取內容或計算雜湊，並依每輪數據為各種操作和檔案規模撰寫新的分批方式。若 Pi 的 JavaScript 經修正仍無法執行，它可用結構化欄位指定取樣或分批規則，由執行器編譯為運算式。工作量固定後，每輪都在 512 MiB ARM64 Alpine 客體重新執行對照與候選策略，逐位元組核對輸出。Pi 的程式在有時間及記憶體上限的 QuickJS 內產生操作清單，實驗執行器將清單轉成 `stat`、`cat`、`sha256sum` 客體操作。報告提供每輪程式、原始時間和判定。瀏覽器展開目錄及預覽頁面需另外量測。[公開報告](https://clarencechien.github.io/unkernelpoc/research/) · [研究 Action](https://github.com/clarencechien/unkernelpoc/actions/workflows/research.yml)

檔案索引研究每輪先暖機，再交替量五組配對。100 與 1,000 檔的耗時比以幾何平均等權計分，至少四組快逾 5% 才採用新策略。測過中等批次與上限 1,000 後，連續兩個不同候選都在至少四組未達改善門檻，且其中至少一個批次大小落在保留策略的 ±30% 內，研究才標記為局部收斂。每次最多六輪，跨次最多十二輪。若單次預算用完，下次排程從 Git 檢查點接續；若用完總輪數、候選用盡或連續三次執行失敗，則記錄為證據不足。[原索引研究檢查點](https://github.com/clarencechien/unkernelpoc/blob/research-data/studies/file-index.json)

**自動選題**也涵蓋靜態預覽的客體 HTTP 讀取、編輯器的多檔讀取，以及工作區的多目錄列舉。每類提供 12 與 48 個項目的情境，Pi 優先探索還沒測過的類別。報告列出待驗證假設、參考的研究及逐輪結果。這三類分別比較 HTTP 併發、每批讀檔數或列舉併發，測試寬度 1、2、4、8，並用新樣本再次比較保留策略與對手。公開報告會隨發布自動出現在 HTML 頁面。各題獨立保存進度；初始題目結案後，若相鄰規模的最佳寬度或結論不同，流程會提出測試中間規模的追問；若最大規模仍受益於批次或併發，則提出擴大規模的追問（每題最多 192 個項目）。Pi 依證據從這些新問題中選題，已測過的同一情境會自動去重。沒有符合條件的追問時，排程會略過模型。對應量測程式或來源改版會讓相關題目重新具備資格，手動勾選 `restart` 也可重啟研究。[各題檢查點](https://github.com/clarencechien/unkernelpoc/tree/research-data/studies)

手動選 `files` 或 `metadata` 可重跑既有的 8 檔逐檔與批次對照，保留自動研究的進度。

研究 job 預設在 runner CPU 上啟動 llama.cpp 與固定版本的 Qwen2.5-3B-Instruct（Q4_K_M）。首次下載約 2.1 GB，核對 SHA-256 後可由 Actions cache 重用。Pi 在每次 job 內連線到本機模型。可在 Actions 設定 `RESEARCH_MODEL_KEY` secret 及 `RESEARCH_MODEL_URL`、`RESEARCH_MODEL` variables 來改用自己的 OpenAI 相容服務，省去本地模型下載與推論。遇到模型服務失敗，報告保留已完成的實測並註明中斷原因。手動單題研究的 Pi 能搜尋公開 GitHub 專案、讀取上游文件；設定 `BRAVE_SEARCH_API_KEY` secret 可搜尋一般網頁。獨立的發布 job 將報告、索引及自動研究的檢查點一起提交到 `research-data` 分支。Fork 自架時先建立該分支。

**VPS 研究筆記**位於 `https://你的網域/research/`，使用與開發頁相同的 Caddy 登入。左欄可選擇 Git 中的報告、歷史指令及執行結果，右欄將 Markdown 顯示為 HTML。只看公開研究可以沿用預設設定。要在頁面提交一般研究指令：

1. 建立一個存放個人研究的 GitHub repo 與資料分支（預設 `research-data`）。公開 repo 會公開指令與結果，個人研究可選 private repo。
2. 在 VPS 的 `.env` 設定 `VPS_TASK_REPO=擁有者/儲存庫`、`VPS_TASK_BRANCH` 及 `VPS_GIT_TOKEN`。使用只授權該 repo 的 fine-grained token，給予 Contents 讀寫。研究報告預設讀取本專案，若來源為 private repo，再設定 `UNLINUX_REPORT_REPO` 和獨立的 `REPORT_READ_TOKEN`。
3. 設定 VPS 的 `RESEARCH_MODEL_KEY`、`RESEARCH_MODEL_URL` 和 `RESEARCH_MODEL`。金鑰由 VPS 管理，可選填 `BRAVE_SEARCH_API_KEY`。執行 `docker compose up -d --build`，從開發工作區右上方點「研究筆記」。
4. 選擇一份報告，輸入指令，可勾選附上目前筆記。提交時會先把指令寫入 `commands/`；VPS 上的 Pi 按序研究並將結果或失敗原因寫入 `results/`。即使關閉分頁，VPS 仍會繼續處理。回到頁面按重新整理可查看結果，並接續下新的指令。

此服務採單一 VPS worker。重新啟動會掃描已提交且尚無結果的指令。完成的結果會先保存在具名 volume，再嘗試推送；若執行中途停機而尚未產出結果，該次模型工作可能重跑。通用任務在 VPS 上執行，GitHub Actions 的實驗選單只提供與 unlinux 開發有關的工作。
