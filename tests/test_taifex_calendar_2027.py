from datetime import datetime
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import update_futures_position as futures
import update_home_tmf as tmf


class OfficialCalendar2027(unittest.TestCase):
    def test_new_year_spring_closures_makeup_holidays_and_resumption(self):
        expected = {
            "2027-01-01": "2026-12-31", "2027-01-04": "2027-01-04",
            "2027-02-02": "2027-02-01", "2027-02-03": "2027-02-01",
            "2027-02-10": "2027-02-01", "2027-02-11": "2027-02-11",
            "2027-03-01": "2027-02-26", "2027-04-06": "2027-04-02",
            "2027-04-30": "2027-04-29", "2027-06-09": "2027-06-08",
            "2027-09-15": "2027-09-14", "2027-09-28": "2027-09-27",
            "2027-10-11": "2027-10-08", "2027-10-25": "2027-10-22",
            "2027-12-24": "2027-12-23",
        }
        for day, session in expected.items():
            with self.subTest(day=day):
                self.assertEqual(futures.expected_trading_date(datetime.fromisoformat(day+"T16:00:00+08:00")), session)

    def test_tmf_signed_previous_session_and_nontrading_rejection(self):
        self.assertEqual(tmf.previous_session("2027-01-04"), "2026-12-31")
        self.assertEqual(tmf.previous_session("2027-02-11"), "2027-02-01")
        read = Mock()
        with self.assertRaisesRegex(ValueError, "TAIFEX_NON_TRADING_SESSION"):
            tmf.snapshot("2027-02-03", read, datetime.fromisoformat("2027-02-03T16:00:00+08:00"))
        read.assert_not_called()

    def test_unreviewed_year_not_guessed(self):
        with self.assertRaisesRegex(ValueError, "TAIFEX_CALENDAR_NOT_VERIFIED"):
            futures.expected_trading_date(datetime.fromisoformat("2028-01-04T17:00:00+08:00"))
        with self.assertRaisesRegex(ValueError, "TAIFEX_CALENDAR_NOT_VERIFIED"):
            tmf.previous_session("2028-01-04")


if __name__ == "__main__":
    unittest.main()
