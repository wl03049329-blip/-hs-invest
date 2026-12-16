# 維運告警候選操作單（預設關閉）

未授權合併、開啟變數或改帳戶偏好。測試 #143 只證明 Bot 提及 Email 到達本人，不是正式驗收。
既有 GitHub Actions 帳號通知與本機制獨立；原生失敗信、訂閱 Issue 狀態變更及 GitHub 服務異常不在程式控制內。

## 切換前（需另行核准）

1. 盤點舊 Issue、未結事件和過去 24 小時已發送紀錄；若仍有事件，先核對遷移，禁止以空白表重設去重。另存可恢復的 tracker 內容。
2. 由 repo 擁有者在 GitHub 建立兩張永不自動關閉的普通 Issue。分別以以下命令輸出的精確內容作 body（無結尾空白），將正整數編號填入 Actions variables HS_EOD_TRACKER、HS_LIVE_TRACKER。只存日期、狀態、Run、註記時間與留言 ID，不含行情。未授權勿實際建立。

       node -p "require('./scripts/operational_alert_policy.cjs').encode('eod',{})"
       node -p "require('./scripts/operational_alert_policy.cjs').encode('live',{})"

3. 確認現有 C4 monitor 已依既有架構啟用且正常、有兩個獨立 tracker，核對 Issue 訂閱及提及 Email。等舊工作排空，再設定 HS_ALERT_MODE=v1。保留原生通知。狀態只更新 body，不加入 @；正式通報才留言。公開摘要不可含個資。
4. EOD 只由 completed-market-watchdog 主分支寫，日線經既有 publication_audit 交接；LIVE 只由 c4-operations-monitor 寫。兩個互斥命名空間各沿用既有非取消 concurrency group。禁止其他寫入者、手動編輯及並行切換；GitHub Issue 編輯不是通用資料庫 CAS。重疊等待中的 Run 可能被 GitHub 取代；整個平台停擺時無法通知。
5. P0：開市中排程停止且缺有效快照；P1：盤中超過 600 秒無有效快照，或各模組過期限且有補救終止／合法窗口已過，或已提交但仍未通過既有公開重驗。P1 需另一次 Run 相隔至少 10 分鐘，這不是放寬行情期限。事件為日期、模組、原因；日線以模組彙整，ETF 明細查 Run。未確認原因、排程未派發、無合法補救證據、無法判定日期，不臆造結論，保留原始監控。未接入的重大異常（例如封存或簽章驗證工作流）仍需要原生通知。
6. 有 pending 或讀寫失敗時看失敗 Run，停止該事件重送。只在停用並排空後，由授權者核對該 Run 的留言與投遞紀錄；不明不可重送。從 Issue 編輯歷史還原最近可信狀態，核對校驗碼、已送紀錄及 24h 時窗。校驗碼是防毀損，不是簽章。恢復只對先前 GitHub 確認接受的通報送一次；沒有逐封 SMTP 收件回條。
7. 兩個真實交易日：第一日核對正常/自癒、零主動留言、日期及公開回讀；第二日比對跨日與 24h、自然故障和恢復紀錄。無自然事件維持待驗，不刻意製造事故。另核對 body 編輯未觸發額外信件、並行與重啟；若漏報或重複立即停止切換。
8. 原生信件切換須另行核准並確認其他 repo 影響。先補足未涵蓋的重大故障；保留 On GitHub 與提及通知。回復先還原帳戶 Actions Email，再停用 HS_ALERT_MODE，保留兩張狀態表與所有日誌，必要時以 revert PR 回復候選程式，不回退正式行情。
