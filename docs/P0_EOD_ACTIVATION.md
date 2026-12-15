# PR 133｜受控啟用單（尚未授權；取代初版直接注入 token 的做法）

1. 先核准 PR 實際整合 SHA、重新查 Railway 預算與 GitHub 權限。不得使用現有 LIVE、PR66、報價或財務服務。Hobby 內含額度是共用額度，警示不是硬上限；若不能維持零增費，停在此步。跨年設定另案。
2. 由擁有者建私人 GitHub App，停用 webhook、無使用者授權、無事件訂閱。只選 wl03049329-blip/-hs-invest（ID 1310186017），只給 Actions write、必要 Metadata read。不得給其他倉庫、Contents write、Issues、Pages 等權限。Actions write 不限單一工作流，須另審其他 workflow_dispatch 入口與分支保護。記錄 client ID、installation ID，以及 GET /users/<slug>[bot] 的數字 id（非 App ID）。
3. 僅在獨立受控任務使用固定來源的 Python 3.12、cryptography==50.0.2（本機測試版）與 scripts/completed_market_{token,wake}.py；不載入整個 HS Dockerfile、railway.json、資料或 PR 預覽。禁止自動部署、debug/環境列印、公開網域、卷與失敗重啟。先審查唯讀映像與建置來源：Railway sealed variables 仍可被建置程式讀取，不可讓不受信任分支接觸密鑰。
4. 專用服務變數 HS_EOD_CLIENT_ID、HS_EOD_INSTALLATION_ID、HS_EOD_REPOSITORY_ID=1310186017，專用 App 多行 PEM 僅置於受保護的 HS_EOD_APP_PEM。不可提交、貼入聊天、Workflow、命令列或記錄；不設定長效 token。執行 python -B -m scripts.completed_market_token。每次在記憶體以 RS256 短效 JWT 換單庫安裝 token（最長一小時），覆核權限及清單，用後立即 DELETE /installation/token。發證或撤銷結果未知時不得重送，停任務並暫停 App 安裝，調查後輪替密鑰；換鑰先驗新鑰再撤舊鑰。
5. 另獲核准後才設定 GitHub repo variable HS_EOD_BOT_ID 為上述 bot 數字 id。先保持 HS_EOD_PAGES_RECOVERY 未設定；確認實際 actor、run title、attempt/jobs 及同日既有額度後，再另核准設為 1。只在臺北新交易日開始前啟用，避免跨模式計次。Railway 的 HS_EOD_ENABLED=1、候選 UTC 50 10,12 * * 1-5（台北 18:50/20:50，十分鐘內有效），不是新的 GitHub cron。限兩輪、30 分鐘冷卻；無事件型寫入。只有相同 main 且實際 deploy 步驟失敗過冷卻才可再要求一次 Pages／輪，不得拿 REQUESTED 當發布成功。
6. D1 核對兩路時間、排隊與實際步驟、unused/spent/未決保留、六模組目標與公開回讀；D2 核對輪替新 token、舊請求拒絕、無重複寫入及新增帳單。無自然故障則實際補救標 PENDING，不製造故障。
7. 停止：費用風險、權限不符、撤銷失敗、重播、超額、公開資料不同步即停外部任務，停用 Pages 變數、暫停 App 安裝，保留現有 GitHub 監控；待共用預算窗口結束及無在途工作再移除 bot 變數。必要時另准 revert PR，只還原本次程式，不回退資料或 LIVE。
