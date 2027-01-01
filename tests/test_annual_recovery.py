import unittest
from unittest.mock import patch
from datetime import datetime
from scripts import update_futures_position as fp


class AnnualRecovery(unittest.TestCase):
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
