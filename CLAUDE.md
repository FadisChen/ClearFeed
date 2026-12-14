# 清流（ClearFeed）

用 `gemini-decision-1` 與本地規則隱藏 Facebook 贊助／推薦／Reels 與 YouTube 贊助卡片的 Chrome 擴充功能（MV3，純 JS，無 build step）。

## 文件
- 改模組結構、介面、資料流、本地規則前，讀 `docs/architecture.md`。
- 增改使用者看得到的行為前，讀 `docs/features.md`。
- 想推翻既有做法，或遇到已知問題時，讀 `docs/decisions.md`。

文件描述的行為有改動時，文件與程式一起更新。

## 指令
- 測試：`npm test`
- 載入：`chrome://extensions` → 開發人員模式 → 載入未封裝項目 → 選專案根目錄

## 守則
- API key 只留在 service worker 與設定頁。
- 不把 FB 頁面內容（貼文、姓名）寫進專案檔案。
