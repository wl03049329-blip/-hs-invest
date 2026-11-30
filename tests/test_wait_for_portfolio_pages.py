from email.message import Message
from unittest import TestCase
from unittest.mock import Mock
from urllib.error import HTTPError

from scripts.wait_for_portfolio_pages import dispatch, wait

REPO = "owner/hs-repo"
RUN = 46473449666


def receipt(**changes):
    return dict(id=RUN, head_branch="main", event="workflow_dispatch",
                path=".github/workflows/hs-stable-pages.yml",
                repository={"full_name": REPO}, status="completed",
                conclusion="success", **{}) | changes


class PortfolioPagesWaitTests(TestCase):
    def setUp(self):
        self.now = 0
        self.delays = []

    def sleep(self, seconds):
        self.delays.append(seconds)
        self.now += seconds

    def check(self, request, timeout=30):
        return wait(request, REPO, RUN, timeout, lambda: self.now, self.sleep)

    def test_500_during_real_run_can_recover(self):
        api = Mock(side_effect=[receipt(status="in_progress", conclusion=None),
                                HTTPError("", 500, "", None, None), receipt()])
        self.check(api)
        self.assertEqual([c.args for c in api.call_args_list], [(f"runs/{RUN}",)] * 3)
        self.assertEqual(self.delays, [5, 5])

    def test_terminal_failure_is_not_success(self):
        for conclusion in ("failure", "cancelled", "skipped", None):
            with self.subTest(conclusion=conclusion):
                with self.assertRaisesRegex(ValueError, "PAGES_RUN_FAILED"):
                    self.check(Mock(return_value=receipt(conclusion=conclusion)))

    def test_unrelated_run_is_not_accepted(self):
        for change in (dict(id=1), dict(head_branch="feature"), dict(event="push"),
                       dict(path=".github/workflows/other.yml"), dict(repository={"full_name": "other/repo"})):
            with self.subTest(change=change):
                with self.assertRaisesRegex(ValueError, "PAGES_RUN_IDENTITY_MISMATCH"):
                    self.check(Mock(return_value=receipt(**change)))

    def test_unreadable_status_never_succeeds(self):
        api = Mock(side_effect=HTTPError("", 503, "", None, None))
        with self.assertRaisesRegex(TimeoutError, "PAGES_RUN_WAIT_TIMEOUT"):
            self.check(api, timeout=12)
        self.assertEqual(self.delays, [5, 5, 2])
        self.assertEqual(api.call_count, 3)

    def test_rate_limit_respects_retry_after_and_auth_failure_remains_fatal(self):
        headers = Message()
        headers["Retry-After"] = "13"
        self.check(Mock(side_effect=[HTTPError("", 429, "", headers, None), receipt()]))
        self.assertEqual(self.delays, [13])
        with self.assertRaises(HTTPError):
            self.check(Mock(side_effect=HTTPError("", 403, "", None, None)))

    def test_dispatch_uses_returned_id_and_is_never_repeated(self):
        api = Mock(return_value={"workflow_run_id": RUN})
        self.assertEqual(dispatch(api), RUN)
        api.assert_called_once_with("workflows/hs-stable-pages.yml/dispatches", {"ref": "main"})
        for bad in ({}, {"workflow_run_id": True}, {"workflow_run_id": 0}):
            api = Mock(return_value=bad)
            with self.assertRaisesRegex(ValueError, "PAGES_DISPATCH_RUN_ID_MISSING"):
                dispatch(api)
            api.assert_called_once()
        api = Mock(side_effect=TimeoutError())
        with self.assertRaises(TimeoutError):
            dispatch(api)
        api.assert_called_once()
