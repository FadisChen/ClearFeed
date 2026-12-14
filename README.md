# <img src="icons/icon48.png" alt="" width="32"> 清流（ClearFeed）

隱藏 Facebook 動態牆上的贊助、推薦與 Reels 內容，以及 YouTube 贊助卡片、Shorts 與影片口播業配的 Chrome 擴充功能。

明確的廣告用本地規則判斷（免費、即時）；業配、推銷這類沒有掛「贊助」標籤的可疑貼文，可交給 Google 的 [`gemini-decision-1`](https://aistudio.google.com/docs/models/gemini-decision-1) 判斷，使用你自己的 API key（BYOK）。

## 功能

| 類別 | 本地規則 |
|---|---|
| 贊助 | 貼文的「贊助」標籤（含 FB 用 SVG 混淆的寫法）、右欄贊助區塊 |
| 推薦 | 標頭帶「追蹤／加入」按鈕，或標示「為你推薦」（有填興趣時改由 Gemini 決定，見下） |
| Reels | 貼文含 Reels 連結或 Reels 區塊標題 |

- 命中的貼文預設摺疊成一行，點「顯示」可還原；也可改成直接移除或只加標記。
- 本地規則沒命中的可疑貼文（帶外部連結或「瞭解詳情／立即購」類按鈕）會送給 Gemini，機率超過門檻才隱藏。
- 沒有 API key 也能使用，只是沒有 Gemini 判斷。

**推薦依興趣判斷**：在設定頁填「有興趣的內容」或「不想看的內容」後，推薦貼文會先摺疊成「推薦判斷中」，相關的自動展開，其他保持摺疊。兩欄留空、沒有 API key 或額度用完時，推薦貼文直接摺疊。動態牆的推薦比例高時，API 用量會明顯增加；你填的興趣文字也會送到 Google。

> **注意**：「推薦」預設開啟。如果你的動態牆多半是沒追蹤的專頁或沒加入的社團，可能有一半以上被摺疊，可在設定頁關掉。

## YouTube

首頁、搜尋結果與影片頁右欄的贊助卡片會直接隱藏（「只標記」模式改為加外框）。只用本地規則，不需要 API key，也不送出任何資料。

可另外開啟隱藏 Shorts、隱藏首頁推薦區塊（兩者預設關閉，同樣只用本地規則）。

**口播業配段落**（需要 API key）：字幕或說明欄出現業配字樣的影片，會把字幕分段交給 Gemini 判斷，在進度條上標出業配段落；也可改成自動跳過（可復原）。沒有字幕的影片偵測不到。這項功能依賴 YouTube 未公開的播放器介面，改版後可能失效。字幕關閉時，擴充功能會讓播放器載入一次字幕再還原你的設定，畫面可能閃一下。

**不處理** YouTube 插入的影片廣告。

## 其他網站（逐站啟用）

在想清理的網站點工具列圖示，勾「在這個網站隱藏廣告」並同意權限詢問。只用 CSS 隱藏常見廣告聯播網的版位（在 google.com 啟用可隱藏搜尋的贊助結果），不攔截網路請求；偵測到網站的擋廣告提示會自動暫停。需要完整的廣告攔截請搭配 uBlock Origin Lite。

## 安裝

需要 Chrome。不用建置，也沒有第三方依賴。

1. 下載或 clone 本專案。
2. 開啟 `chrome://extensions`，啟用右上角的「開發人員模式」。
3. 按「載入未封裝項目」，選專案根目錄。
4. 點工具列的 清流（ClearFeed） 圖示，按「設定」。
5. （選用）在 [Google AI Studio](https://aistudio.google.com/apikey) 取得 API key，貼到設定頁後按「測試金鑰」。
6. 重新整理已開啟的 Facebook 與 YouTube 分頁。

更新程式後，要到 `chrome://extensions` 按重新載入，再重新整理 Facebook。

## 設定

設定改動會立即套用到已開啟的 Facebook 分頁。

| 項目 | 預設 | 說明 |
|---|---|---|
| 啟用 | 開 | 總開關 |
| YouTube 贊助卡片 | 開 | 隱藏 YouTube 頁面上的贊助卡片 |
| YouTube Shorts／推薦區塊 | 關 | 隱藏 Shorts 架與入口／首頁推薦區塊 |
| YouTube 口播業配 | 標記 | 關閉、在進度條上標記、自動跳過 |
| 處置方式 | 摺疊 | 摺疊、移除、只標記 |
| 贊助／推薦／Reels | 全開 | 各類別獨立開關 |
| LLM 門檻 | 0.8 | 0.5–0.99，越低隱藏越多；只影響 Gemini 的判斷 |
| 本地規則 | 開 | 關閉後只靠 Gemini（仍依送出範圍），右欄贊助不再處理 |
| 使用 gemini-decision-1 | 開 | 關閉後不送出任何貼文或字幕，口播業配偵測也停用 |
| 送出範圍 | 只送可疑貼文 | 或本地規則沒命中的全部送 |
| 每日 request 上限 | 8000 | 依太平洋時間換日 |
| 有興趣／不想看的內容 | 空 | 推薦貼文依此決定保留或摺疊 |
| 額外指示、各類別定義 | 內建 | 用來微調 Gemini 的判斷，例如「團購、出清也視為廣告」 |
| 除錯顯示 | 關 | 在貼文上顯示判定來源與機率 |

## 隱私與費用

- API key 存在本機的瀏覽器，content script 只透過訊息取得設定。
- 送給 Gemini 的內容包含貼文開頭文字（最多 600 字）、作者名稱與外部連結網域，**可能包含朋友的貼文**。
- 口播業配偵測會送出影片字幕內容，和 Facebook 共用每日上限。
- **免費層的輸入可能被 Google 用來改善產品。** 在意的話，使用付費層或關閉 Gemini 判斷。
- 費用與額度以 Google 公告為準：[模型頁](https://aistudio.google.com/docs/models/gemini-decision-1)、[rate limits](https://aistudio.google.com/docs/rate-limits)。

## 限制

- 僅支援桌面版 `www.facebook.com` 與 `www.youtube.com`，主要在繁體中文介面測試。
- Facebook 改版可能讓本地規則失效。
- Reels 與「為你推薦」的規則尚未在實際動態牆上驗證。
- 朋友分享的 Reel 也會被當成 Reels 摺疊。
- 「你可能認識的朋友」這類區塊不會隱藏。
- Gemini 只看得到文字，不看圖片。

## 疑難排解

| 狀況 | 處理方式 |
|---|---|
| 圖示上出現「!」 | 開設定頁看「最近的錯誤」；金鑰錯誤要改正後才會恢復呼叫 |
| 一般貼文被隱藏 | 開「除錯顯示」看判定來源：本地就關掉該類別，LLM 就調高門檻 |
| 廣告沒被隱藏 | 重新整理頁面；仍然如此時開「除錯顯示」看是否有送出判斷 |

## 開發

```bash
npm test   # Node.js 內建測試，不用安裝套件
```

```
manifest.json
src/shared/       設定 schema 與預設值
src/content/      觀察動態牆、本地規則、隱藏貼文
src/background/   呼叫 Decisions API、批次、快取、額度
src/youtube/      YouTube 版面清理與口播業配標記
src/options/      設定頁
src/popup/        逐站啟用的工具列視窗
src/generic/      通用隱藏廣告
tests/            單元測試
docs/             設計文件
```

- [架構](docs/architecture.md)
- [功能與完成條件](docs/features.md)
- [決定與實測紀錄](docs/decisions.md)
