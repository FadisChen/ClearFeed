# 架構

## 建置基準
- Chrome Manifest V3，純 JavaScript（classic script；純函式用 UMD 寫法讓 Node 能 `require`），沒有 build step、沒有第三方依賴。
- 測試：`npm test`。

## 分層
| 目錄 | 職責 |
|---|---|
| `manifest.json` | 權限：`storage`、`scripting`、`activeTab`，選用 `https://*/*`；必要 host：`https://www.facebook.com/*`、`https://www.youtube.com/*`、`https://generativelanguage.googleapis.com/*` |
| `src/shared/` | 設定 schema 與預設值 |
| `src/content/` | 觀察動態牆、抽取訊號、本地規則、套用處置 |
| `src/background/` | 唯一持有 API key；批次、快取、額度、呼叫 Decisions API |
| `src/youtube/` | 把各開關寫到 `<html>` 的 `data-fbad-yt`、`data-fbad-yt-shorts`、`data-fbad-yt-shelves`，由 CSS 隱藏；不需要掃描 DOM |
| `src/youtube/sponsor.js`、`segments.js`、`captions.main.js` | 口播業配：取得字幕、切窗與合併（純函式）、在播放器上標記；`captions.main.js` 跑在 `world: "MAIN"` 呼叫播放器 API |
| `src/options/` | 設定頁 |
| `src/popup/` | 工具列視窗：總開關、今日統計、最近錯誤，以及啟用或停用目前網站的通用隱藏 |
| `src/generic/` | 通用隱藏：`ads.js` 寫狀態與偵測擋廣告提示、`ads.css` 隱藏版位、`site.js` 純函式 |
| `src/background/ads.js` | 網站清單、動態註冊 content script |
| `icons/` | `icon-source.png`（AI 生成的原圖）與 16／32／48／128 縮圖 |

content script 與 service worker 都依序載入 `settings.js`、`rules.js`、`decisions.js`。

## 主要介面
- `resolveLabel(node, getById) → string`：沿 `<use href>` 鏈找到文字。
- `extractSignals(unit) → { labels, headerButtons, headerLines, actionTexts, hasReelLink, hasReelHeading, domains, author, text }`：唯一碰 DOM 的部分。
- `classifyLocal(signals, categories) → 第一個命中且啟用的類別 | null`：純函式。
- `llmActive(settings) → boolean`：總開關與 LLM 都開啟。background 每次送出前（含分批、429 重試）都重新讀設定確認。
- `youtubeSponsorMode(settings) → 'off' | 'mark' | 'skip'`：總開關或 LLM 關閉時是 `off`。
- `youtubeFlags(settings) → { yt, shorts, shelves }`：`yt` 是 `'' | 'mark' | 'remove'`，另兩個是布林值；總開關關閉時全部為空。
- `isSuspicious(signals) → boolean`：是否值得送 LLM。
- 訊息 `getSettings`：content → background，回傳設定（不含 API key）。
- 訊息 `classify`：content → background，`{ post: { key, text, author, domains } }`；回傳 `{ probabilities }`、`{ error, transient? }`（`transient` 是暫時性錯誤，content 在 60 秒後的下一次掃描重問，每則最多 3 次）或 `{ stale: true }`（排隊期間 LLM 被關掉或提示相關設定改了；content 丟掉回應並重讀設定，再決定要不要問）。門檻由 content 套用，改門檻不必重新呼叫 API。
- 訊息 `hidden`：content → background，累計隱藏數。
- 訊息 `settings`：background → FB 與 YouTube 分頁，設定或金鑰改變時推送；多次改變排隊處理，最後送到的一定是最新值。
- 訊息 `testKey`：options → background；回傳回應的欄位名稱與型別。

## 資料流
1. `MutationObserver` 與捲動事件觸發掃描（debounce 150ms），處理畫面上下 1500px 內的 `[aria-posinset]`。不用 `IntersectionObserver`：「移除」模式下的節點不會再相交，重畫時會漏掉。
2. FB 會清空離開畫面的單元再重畫，也可能重用節點。身分用作者＋內文前 40 字的 hash；身分改變就重設狀態，內容為空就保留原狀態。
3. `extractSignals` → `classifyLocal`。命中就直接處置；例外是有填興趣時的推薦貼文，改走下面「推薦依興趣判斷」。
4. 沒命中、LLM 開啟，且 `isSuspicious(signals)` 為真（`l.facebook.com` 外部連結，或解析出「瞭解詳情／立即購／Learn More／Shop Now」類 CTA）：送 background。範圍設為「全部」時略過此過濾。debounce 300ms 或滿 10 則合成一個 request。推薦依興趣判斷的貼文不經此過濾，一律送出。
5. 每則貼文一題 `choice`（`normal` / `sponsored` / `suggested` / `reels`），`input` 以 `[POST k]` 分段。
6. `probabilities[類別] ≥ 門檻` 且類別啟用才處置。

## 口播業配資料流
1. `sponsor.js`（`document_start`）用 `PerformanceObserver` 記錄含 `pot` 的 `/api/timedtext` 網址。不用 `getEntriesByType`：YouTube 會清掉紀錄。
2. `yt-navigate-finish` 後，先用訊息 `segmentsReady` 問 background（沒金鑰、已暫停或額度用完且沒有快取時，到此結束，不碰播放器），再等 `#movie_player` 沒有 `ad-showing`。影片資訊一律用 `movie_player.getPlayerResponse()`，不用 `ytInitialPlayerResponse`。
3. 已有本片的字幕網址（使用者開著字幕）就直接用，不碰播放器。
4. 沒有的話請 `captions.main.js`：記下 `yt-player-caption-persistence`、`yt-player-caption-sticky-language` → `loadModule('captions')`＋`setOption` → 拿到網址 → `unloadModule` → 還原兩個 key。失敗重試一次。字幕已開啟時不得呼叫 `unloadModule`。
5. 語言軌取 `audioTracks[defaultAudioTrackIndex].defaultCaptionTrackIndex`，不取第一軌。
6. 用該網址以 `fmt=json3` 重新抓（去掉 `tlang`）。MAIN world 只回傳網址與說明欄文字，抓取與判斷在 content script。
7. `chunkTranscript(cues)`：約 30 秒一窗、重疊 5 秒。`hasSponsorHint(text, description)` 沒過就結束。
8. 訊息 `segments`：content → background，`{ videoId, windows }`；回傳每窗機率或 `{ error }`。每窗一題 `choice`（`content`／`sponsor`），超過 10 題分批，沿用重試、每日上限與 badge。
9. 原始機率快取在 `storage.local`（key：模型＋提示版本＋`videoId`，最多 500 部）；有時間窗沒結果時不寫快取。content 用目前門檻跑 `mergeSegments`：重疊的業配窗合併，和相鄰非業配窗重疊的 5 秒裁掉。
10. 標記是 `.ytp-progress-bar` 上我們自己的元素；跳過是設定 `video.currentTime`。

## 推薦依興趣判斷
- 設定新增 `interests`、`dislikes`（字串），兩者都納入 `llmSignature`。兩者皆空時走原本流程。
- `classifyLocal` 不變。content.js 把本地 `suggested` 改當成「要問興趣問題」：跳過 `isSuspicious`，送出 `post.kind = 'recommended'`。
- `buildRequest` 依 `kind` 出題，同一批可混合。推薦貼文的選項是 `relevant`／`suggested`（不想看、無關、內容農場）／`sponsored`（類別啟用時），指示裡帶入興趣文字。`shouldHide` 不用改。
- 按鈕可能晚渲染：貼文狀態記錄送出時的 `kind`，改變時重送；`classify` 的快取 key 加上 `kind`。
- 判定順序：本地贊助／Reels → 等待回覆（摺疊「判斷中」）→ LLM 結果；`error` 時退回本地 `suggested`（摺疊）。
- 摺疊判定是 `decisions.js` 的純函式 `judge(local, state, settings)`。
- 摺疊中的單元讀不到內文與標頭文字，重抽訊號時只有改判成其他類別才替換。

## 通用隱藏廣告
- 權限：`optional_host_permissions: https://*/*`、`scripting`、`activeTab`（popup 讀目前網址）。
- popup 在點擊事件裡呼叫 `permissions.request`，同時送 `setAdSite`；授權視窗可能關掉 popup，所以由 `permissions.onAdded` → `reconcile()` 完成註冊。
- `storage.local.adSites` 是意圖清單；有權限且在清單裡才 `registerContentScripts`（跨瀏覽器重啟保留）。
- 訊息：`getAdSite`／`setAdSite`（只接受 popup）、`getAdMode`／`adWall`（依 `sender.url` 認網站）、`adMode`（background → 分頁）。
- 偵測到擋廣告提示：移除 `data-fbad-ads`，清單記 `blocked`。

## 本地規則
| 類別 | 訊號 | 驗證狀態 |
|---|---|---|
| sponsored | 單元內 `svg use` 解析後的文字為「贊助／赞助／Sponsored」 | 實測確認 |
| sponsored（右欄） | `[role=complementary]` 裡標題為「贊助」的 `h3`，往上爬到含外部連結的區塊 | DOM 結構實測確認 |
| suggested | 最上層標頭（`[data-ad-rendering-role="profile_name"]` 所在的 h2–h4）有「追蹤／加入」按鈕；或前 8 行有「為你推薦」類字樣 | 按鈕位置實測確認；字樣未遇到；有填興趣時只用來辨認，由 LLM 決定是否隱藏 |
| reels | `a[href*="/reel/"]` 或「Reels」區塊標題 | **未驗證**（探查時動態牆沒出現） |

`<use>` 參照的目標在貼文單元外面，是多層轉址（實測 12 層），掃描當下就要解析。解析上限 50 層並記錄走過的 id。

## 儲存
- `chrome.storage.local`：設定與 API key。設為 `TRUSTED_CONTEXTS`，content script 讀不到，改由 background 用訊息推送設定。
- `chrome.storage.session`：判斷結果快取（key 是模型、提示簽章與送出內容的 hash），以及已計入隱藏數的貼文（`h:` 開頭）。
- 每日計數與統計存 `storage.local`，依太平洋時間換日（與 RPD 重置一致）。

## 錯誤處理
| 情況 | 行為 |
|---|---|
| 429 | 指數退避重試，badge 顯示警示 |
| 5xx、斷線、逾時 | 重試 2 次（1 秒、2 秒），仍失敗就回報 `transient` |
| 401 / 403 / 404、金鑰無效的 400、連續 3 批整批 400 | badge 與設定頁顯示錯誤，暫停呼叫直到設定或金鑰變更 |
| 其他 400 | 對半拆開重送，找出被擋的那則；其他貼文照常有結果。整批都被擋才記錄錯誤 |
| 回應缺少某一題 | 只有那題沒有結果；全部都缺才算錯誤 |
| 網路失敗 | 貼文不隱藏 |
| 達每日上限 | 只用本地規則 |
| 拿不到字幕 | 重試一次後放棄，不標記 |

## 測試
- `resolveLabel`、`classifyLocal`、批次組裝、回應解析用假物件做單元測試。
- `extractSignals` 依賴真實 DOM，只能在瀏覽器實測。
- 不把 FB 的貼文 HTML 存進專案，避免把他人的個資留在檔案裡。
