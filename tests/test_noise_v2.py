import unittest
from unittest.mock import patch
from pathlib import Path
from scripts import update_market_quotes as q
from scripts.update_etf_universe import check_removals


class NoiseV2(unittest.TestCase):
    def test_catalog_transport_only(self):
        from scripts import update_etf_universe as u
        with patch.object(u.time,"sleep"), patch.object(u,"_read_once",side_effect=[TimeoutError(),(b"ok","")]) as read:
            self.assertEqual(u.fetch_bytes(u.TWSE_FUND_URL),(b"ok",""))
            self.assertEqual(read.call_count,2)
        for url, error, count in [(u.TPEX_FUND_URL,TimeoutError(),2),(u.FINMIND_URL,TimeoutError(),1),
                                  (u.TWSE_FUND_URL,u.HTTPError(u.TWSE_FUND_URL,429,"limit",{},None),1)]:
            with patch.object(u.time,"sleep"), patch.object(u,"_read_once",side_effect=error) as read:
                with self.assertRaises(type(error)):
                    u.fetch_bytes(url)
                self.assertEqual(read.call_count,count)

    def test_termination_identity_and_effective_day(self):
        old = dict(code="00986B", name="FT金融債10+", exchange="TPEx", listed_date="2025-11-12")
        check_removals([old], [], "2026-12-18")
        check_removals([old], [old], "2026-12-22")
        with self.assertRaises(ValueError):
            check_removals([old], [], "2026-12-17")
        for rows in [[old, dict(code="0050")], [old,old], *[[dict(old, **{k:"unknown"})] for k in old]]:
            with self.assertRaises(ValueError):
                check_removals(rows, [], "2026-12-22")

    def test_lag_only_free_tpex_and_no_bypass(self):
        stale = [dict(Date="1151221", SecuritiesCompanyCode="006201", Close="15")]
        fresh = [dict(stale[0], Date="1151222")]
        for url, target, replies, expected in [
            (q.TPEX_CLOSE_URL,"2026-12-22",[stale,fresh],2),
            (q.TPEX_CLOSE_URL,"2026-12-22",[stale,stale],2),
            (q.TPEX_CLOSE_URL,"2026-12-22",[fresh],1),
            (q.TPEX_CLOSE_URL,None,[stale],1),
            (q.TWSE_CLOSE_URL,"2026-12-22",[stale],1),
            (q.TPEX_CLOSE_URL,"2026-12-22",[stale,TimeoutError(),fresh],3),
        ]:
            with patch.object(q,"fetch_json",side_effect=replies) as fetch, patch.object(q.time_module,"sleep"):
                self.assertEqual(q.fetch_official_json(url,tpex_target=target),replies[-1])
                self.assertEqual(fetch.call_count,expected)
                self.assertTrue(all(c.args==(url,) for c in fetch.call_args_list))

    def test_contract_failure_not_retried(self):
        with patch.object(q,"fetch_json",return_value=[dict(Date="1151221")]) as fetch:
            with self.assertRaises(ValueError):
                q.fetch_official_json(q.TPEX_CLOSE_URL,tpex_target="2026-12-22")
            self.assertEqual(fetch.call_count,1)

    def test_final_diagnostics_not_a_second_authority(self):
        flow=Path(".github/workflows/update-market-quotes.yml").read_text(encoding="utf8")
        self.assertIn("--recovery-evidence",flow)
        self.assertIn("quote-final-diagnosis-",flow)
        self.assertNotIn("name: final-recovery-",flow)
        self.assertIn("FINAL_DATE_NOT_PUBLISHED",flow)
        self.assertEqual(flow.count("node scripts/finalize_core_score_history.js"),1)
        self.assertIn('if unselected or actual != target',Path(q.__file__).read_text(encoding="utf8"))
