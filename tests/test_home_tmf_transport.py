import io
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import update_home_tmf as tmf


class TmfTransport(unittest.TestCase):
    day = "2026-11-27"
    kind = tmf.KINDS[0]

    def response(self, body=b"official bytes", host="www.taifex.com.tw"):
        response = Mock(status=200, url=f"https://{host}/report")
        response.read.side_effect = [body] if not isinstance(body, BaseException) else body
        context = Mock()
        return context, response

    def read(self, sequence):
        from contextlib import ExitStack
        stack = self.enterContext(ExitStack())
        opened = stack.enter_context(patch.object(tmf.urllib.request, "urlopen", side_effect=sequence))
        sleeps = stack.enter_context(patch.object(tmf.time, "sleep"))
        stack.enter_context(patch.object(tmf.random, "uniform", return_value=0))
        logs = stack.enter_context(patch.object(tmf.sys, "stderr", new_callable=io.StringIO))
        return opened, sleeps, logs

    def test_header_timeout_retries_exact_same_report(self):
        from contextlib import nullcontext
        _, ok = self.response()
        opened, sleeps, logs = self.read([TimeoutError(), nullcontext(ok)])
        self.assertEqual(tmf.fetch(self.kind, self.day), b"official bytes")
        self.assertEqual(opened.call_count, 2)
        self.assertEqual(opened.call_args_list[0], opened.call_args_list[1])
        sleeps.assert_called_once_with(2)
        self.assertIn("date=2026-11-27 report=futContractsDate phase=headers attempt=1/3", logs.getvalue())

    def test_response_body_timeout_then_503_then_recovery(self):
        from contextlib import nullcontext
        _, partial = self.response(TimeoutError())
        _, ok = self.response()
        temporary = HTTPError(tmf.url(self.kind, self.day), 503, "", None, None)
        opened, sleeps, logs = self.read([nullcontext(partial), temporary, nullcontext(ok)])
        self.assertEqual(tmf.fetch(self.kind, self.day), b"official bytes")
        self.assertEqual(opened.call_count, 3)
        self.assertEqual([c.args[0] for c in sleeps.call_args_list], [2, 4])
        self.assertIn("phase=body attempt=1/3 reason=TimeoutError", logs.getvalue())
        self.assertIn("phase=headers attempt=2/3 reason=HTTP_503", logs.getvalue())

    def test_expired_transport_never_writes_output(self):
        opened, sleeps, logs = self.read([URLError(TimeoutError()) for _ in range(3)])
        with tempfile.TemporaryDirectory() as folder, patch.object(tmf, "expected_trading_date", return_value="2026-11-27"), patch.object(tmf.sys, "argv", ["update_home_tmf.py"]):
            output = Path(folder) / "home-tmf-net.json"
            original = b'{"trade_date":"2026-11-26"}\n'
            output.write_bytes(original)
            with patch.object(tmf, "OUTPUT", output):
                with self.assertRaises(URLError):
                    tmf.main()
            self.assertEqual(output.read_bytes(), original)
            self.assertFalse(output.with_suffix(".tmp").exists())
        self.assertEqual(opened.call_count, 3)
        self.assertEqual(sleeps.call_count, 2)
        self.assertIn("attempt=3/3", logs.getvalue())

    def test_no_retry_on_rate_limit_or_certificate_rejection(self):
        for problem in (HTTPError(tmf.url(self.kind, self.day), 429, "", None, None),
                        URLError(ssl.SSLCertVerificationError("invalid certificate"))):
            with self.subTest(problem=type(problem).__name__), patch.object(tmf.urllib.request, "urlopen", side_effect=problem) as opened, patch.object(tmf.time, "sleep") as sleeps:
                with self.assertRaises(type(problem)):
                    tmf.fetch(self.kind, self.day)
                opened.assert_called_once()
                sleeps.assert_not_called()

    def test_wrong_source_is_never_retried(self):
        from contextlib import nullcontext
        _, wrong = self.response(host="example.org")
        opened, sleeps, _ = self.read([nullcontext(wrong)])
        with self.assertRaisesRegex(ValueError, "unexpected TAIFEX response"):
            tmf.fetch(self.kind, self.day)
        opened.assert_called_once()
        sleeps.assert_not_called()
        wrong.read.assert_not_called()

    def test_two_distinct_days_still_required(self):
        from datetime import datetime, timezone
        seen = []
        def read(kind, day):
            seen.append((kind, day))
            return b"invalid report, never synthesize data"
        with self.assertRaisesRegex(ValueError, "date mismatch"):
            tmf.snapshot(self.day, read, datetime.now(timezone.utc))
        self.assertEqual(seen, [(kind, "2026-11-26") for kind in tmf.KINDS])


if __name__ == "__main__":
    unittest.main()
