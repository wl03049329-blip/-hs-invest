import unittest
from unittest.mock import patch

from scripts import update_market_quotes as quotes


class TimeoutEvidence(unittest.TestCase):
    def test_initial_timeout_never_accepted_or_retried(self):
        with patch.object(quotes, "tracked_channels", return_value=["tse_0050.tw"]), \
             patch.object(quotes, "fetch_json", side_effect=TimeoutError("The read operation timed out")) as fetch:
            with self.assertRaisesRegex(TimeoutError, "TWSE_MIS_INITIAL_TIMEOUT batch=1/1") as error:
                quotes.fetch_mis_snapshot()
            self.assertIsInstance(error.exception.__cause__, TimeoutError)
            self.assertEqual(fetch.call_count, 1)
            self.assertEqual(fetch.call_args.kwargs["timeout"], 20)
