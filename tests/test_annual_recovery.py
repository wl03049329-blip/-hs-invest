import unittest
import json
import re
from pathlib import Path
from datetime import timedelta
from scripts.completed_market_recovery import ROUTES, recover, eligible
from scripts.verify_stable_pages import HOME, target_matches
from scripts.completed_market_target import MODULES
from unittest.mock import patch
from datetime import datetime
from scripts import update_futures_position as fp


class AnnualRecovery(unittest.TestCase):
    def test_publication_contract(self):
        self.assertEqual(set(MODULES), set(ROUTES))
        for module, name in HOME.items():
            data = json.loads(Path(name).read_text(encoding="utf8"))
            day = data["trade_date"]
            self.assertTrue(target_matches(module, day, {name:data}))
            self.assertFalse(target_matches(module, "2000-01-01", {name:data}))
            self.assertFalse(target_matches(module, day, {name:dict(data,validation="PENDING")}))

    def test_bounded_dispatch(self):
        now = datetime(2027,1,4,20,47,tzinfo=fp.TAIPEI)
        day = now.date().isoformat()
        for module in HOME:
            workflow = ROUTES[module][0]
            spec = (Path(".github/workflows") / workflow).read_text(encoding="utf8")
            for token in ("inputs.target_date","inputs.recovery_attempt","HS recover {0} {1}", "cancel-in-progress: false","git pull --rebase"):
                self.assertIn(token, spec)
            rows, calls = [], []
            def check():
                return recover("repo",module,day,now,allow=True,read=lambda *_:rows,
                               send=lambda *a:calls.append(a))["status"]
            self.assertEqual(check(),"RECOVERY_REQUESTED")
            self.assertEqual(calls[-1][2],dict(target_date=day,recovery_attempt="1"))
            row=dict(head_branch="main",path=".github/workflows/"+workflow, event="workflow_dispatch",
                     display_title="HS recover "+day+" 1",status="queued",created_at=now.isoformat(),id=1)
            rows.append(row)
            self.assertEqual(check(),"RUN_IN_PROGRESS")
            row.update(status="completed",conclusion="failure")
            self.assertEqual(check(),"BOUNDED_COOLDOWN")
            row.update(created_at=(now-timedelta(minutes=31)).isoformat())
            self.assertEqual(check(),"RECOVERY_REQUESTED")
            rows.append(dict(row,id=2,display_title="HS recover "+day+" 2"))
            self.assertEqual(check(),"RECOVERY_LIMIT")
            self.assertEqual(len(calls),2)
            self.assertFalse(eligible(day,now+timedelta(hours=17),now))

    def test_review_new_schedules(self):
        reviewed = set("""00631l-forward-shadow audit-twse-close-capture completed-market-watchdog
            c4-operations-monitor finalize-core-score-history intraday-scheduler-watchdog lc4-research-daily
            update-cnn-fear-greed update-commodity-quotes update-etf-universe update-futures-position
            update-home-tmf update-home-taiex update-margin-data update-etf-valuation update-market-events
            update-market-quotes update-official-margin-balance update-radar-daily update-trump-news""".split())
        for path in Path(".github/workflows").glob("*.y*ml"):
            if re.search(r"\bcron\s*:",path.read_text(encoding="utf8")):
                self.assertIn(path.stem,reviewed,"Review budget, deadlines, alert owner and dedup before scheduling")

    def test_sessions(self):
        for stamp, target in [
            ("2027-01-01T16:00", "2026-12-31"),
            ("2027-01-04T15:29", "2026-12-31"),
            ("2027-01-04T15:30", "2027-01-04"),
            ("2027-02-10T18:00", "2027-02-01"),
            ("2027-05-01T18:00", "2027-04-29"),
        ]:
            self.assertEqual(fp.expected_trading_date(datetime.fromisoformat(stamp+"+08:00")), target)
        with self.assertRaisesRegex(ValueError, "UNVERIFIED"):
            fp.expected_trading_date(datetime(2028, 1, 3, tzinfo=fp.TAIPEI))

    def test_skip_requires_valid_cache(self):
        day = datetime.now(fp.TAIPEI).date().isoformat()
        cache = dict(data_date=day, source_status=dict(aligned=True, lag_trading_days=0,
            latest_expected_trading_date=day, freshness=fp.SOURCE_FALLBACK,
            source_provider="TAIFEX_OFFICIAL_CSV", mtx_contract_scope=["202701"],
            tmf_contract_scope=["202701"]))
        for key in ("foreign_tx","estimated_non_institutional_mtx","estimated_non_institutional_tmf"):
            cache[key] = dict(long=12, short=11, net=1, net_change=0)
        with patch.object(fp,"read_existing",return_value=cache), patch.object(
                fp,"resolve_official_candidate") as fetch, patch.object(fp,"write_atomic") as write:
            fp.main(day)
            cache["foreign_tx"]["net"] = 99
            with self.assertRaises(ValueError):
                fp.main(day)
            fetch.assert_not_called()
            write.assert_not_called()
