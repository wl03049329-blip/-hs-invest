from contextlib import nullcontext
from datetime import datetime
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

from scripts import home_market_clock as clock
from scripts import home_market_cycle as cycle
from scripts import home_market_heartbeat as heartbeat
from scripts import publish_home_market_cycle as publisher
from scripts.summarize_home_market_audit import summarize


def at(value):
    return datetime.fromisoformat(value)


def calendar(done="2026-11-30", following="2026-12-01"):
    return {"schema_version": 1, "expected_completed_bar": done, "next_expected_trading_day": following}


class CycleTests(unittest.TestCase):
    def test_primary_signal_is_fixed_and_one_post(self):
        send = Mock(return_value=nullcontext(type("Response", (), {"status": 204})()))
        instant = at("2026-12-01T06:12:19+00:00")
        slot = clock.dispatch_tick(instant, "fixture-only", send)
        request = send.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(slot.isoformat(), "2026-12-01T06:12:00+00:00")
        self.assertEqual(request.full_url, "https://api.github.com/repos/wl03049329-blip/-hs-invest/dispatches")
        self.assertEqual(payload["event_type"], clock.EVENT)
        self.assertEqual(cycle.trigger({"action": clock.EVENT, **payload}, "repository_dispatch", instant)["role"], "RAILWAY_PRIMARY")
        send.assert_called_once()
        with self.assertRaises(ValueError):
            cycle.trigger({"action": clock.EVENT, **payload}, "repository_dispatch", at("2026-12-02T06:12:19+00:00"))

    def test_backup_independent_and_cross_midnight_target(self):
        delayed = at("2026-12-01T06:12:00+08:00")
        self.assertEqual(cycle.trigger({"schedule": "27,57 6-21 * * 1-5"}, "schedule", delayed)["role"], "GITHUB_BACKUP")
        self.assertEqual(cycle.plan(delayed, calendar())["taiex"]["target"], "2026-11-30")
        self.assertEqual(cycle.plan(at("2026-12-01T14:12:00+08:00"), calendar())["taiex"]["target"], "2026-12-01")
        with self.assertRaises(ValueError):
            cycle.trigger({"schedule": "0 * * * *"}, "schedule", delayed)

    def test_wait_delayed_holiday_and_freshness_without_fabrication(self):
        market = calendar("2026-12-24", "2026-12-28")
        holiday = at("2026-12-25T16:00:00+08:00")
        self.assertEqual(cycle.classify(cycle.plan(holiday, market)["taiex"], "2026-12-24", None, holiday), "MARKET_CLOSED")
        start = at("2026-12-01T14:20:00+08:00")
        s = cycle.plan(start, calendar())["taiex"]
        self.assertEqual(cycle.classify(s, "2026-11-30", None, start), "WAITING_OFFICIAL")
        self.assertEqual(cycle.classify(s, "2026-12-01", None, start), "WAITING_OFFICIAL")
        self.assertEqual(cycle.classify(s, "2026-12-01", None, start, public_ok=True), "CURRENT")
        self.assertEqual(cycle.classify(s, None, "TRANSPORT", start), "UPDATE_ERROR")
        self.assertEqual(cycle.classify(s, None, None, at("2026-12-01T15:12:00+08:00")), "DELAYED")

    def test_us_market_policy_is_dst_aware_and_holiday_closed(self):
        summer = calendar("2026-07-01", "2026-07-02")
        self.assertTrue(cycle.plan(at("2026-07-02T13:42:00+00:00"), summer)["cnn"]["fetch"])
        self.assertFalse(cycle.plan(at("2026-12-01T13:42:00+00:00"), calendar())["cnn"]["fetch"])
        self.assertTrue(cycle.plan(at("2026-12-01T14:42:00+00:00"), calendar())["cnn"]["fetch"])
        thanksgiving = calendar("2026-11-25", "2026-11-26")
        nyse_holiday = cycle.plan(at("2026-11-26T16:00:00+00:00"), thanksgiving)["cnn"]
        self.assertTrue(nyse_holiday["closed_today"])
        self.assertFalse(nyse_holiday["fetch"])

    def test_isolation_when_one_source_raises(self):
        now = at("2026-12-01T15:42:00+08:00")
        def collect(feed, spec, _now):
            if feed == "tmf":
                raise TimeoutError()
            return {"path": cycle.FILES[feed][0], "checked_date": spec["target"]}
        reports = cycle.collect_all(cycle.plan(now, calendar()), now, collect)
        self.assertEqual(reports["tmf"]["error"], "TimeoutError")
        self.assertEqual(reports["taiex"]["checked_date"], "2026-12-01")

    def test_calendar_outage_and_unknown_day_do_not_claim_current_or_block_us(self):
        now = at("2026-12-01T15:42:00+00:00")
        empty = cycle.plan(now, {})
        self.assertEqual(empty["taiex"]["calendar_error"], "CALENDAR_NOT_VERIFIED")
        self.assertFalse(empty["taiex"]["fetch"])
        self.assertTrue(empty["tmf"]["fetch"])
        self.assertTrue(empty["cnn"]["fetch"])
        uncertain = cycle.plan(at("2026-12-01T16:12:00+08:00"), calendar(following=None))
        self.assertEqual(uncertain["taiex"]["calendar_error"], "CALENDAR_NOT_VERIFIED")

    def test_taifex_2027_uses_official_futures_dates_without_stock_calendar(self):
        for day in ("2027-02-02", "2027-02-03", "2027-02-10"):
            row = cycle.plan(at(day+"T16:30:00+08:00"), {})["tmf"]
            self.assertTrue(row["closed_today"])
            self.assertEqual(row["target"], "2027-02-01")
        row = cycle.plan(at("2027-02-11T16:30:00+08:00"), {})["futures"]
        self.assertFalse(row["closed_today"])
        self.assertEqual(row["target"], "2027-02-11")

    def test_cloudflare_source_and_monitor_are_fail_closed(self):
        now = at("2026-12-01T06:12:15+00:00")
        event = {"action": clock.EVENT, "client_payload": {
            "producer": "CLOUDFLARE_PRIMARY", "slot": "2026-12-01T06:12:00Z",
            "triggered_at": now.isoformat()}}
        self.assertEqual(cycle.trigger(event, "repository_dispatch", now)["role"], "CLOUDFLARE_PRIMARY")
        event["client_payload"]["producer"] = "untrusted"
        with self.assertRaisesRegex(ValueError, "UNKNOWN_PRIMARY_CLOCK"):
            cycle.trigger(event, "repository_dispatch", now)
        with self.assertRaises(ValueError):
            heartbeat.ping("https://hc-ping.com.invalid/SECRET", Mock())
        report = {"schema": "HS_HOME_MARKET_AUDIT_V1", "event": "schedule", "run": "42",
                  "public_verified_at": now.isoformat(), "outcome": "PUBLIC_BYTES_VERIFIED"}
        self.assertTrue(heartbeat.public_success(report, "schedule", "42"))
        self.assertFalse(heartbeat.public_success({**report, "incomplete_feeds": ["tmf"]}, "schedule", "42"))
        self.assertFalse(heartbeat.public_success(report, "workflow_dispatch", "42"))
        self.assertFalse(heartbeat.public_success(report, "schedule", "43"))
        self.assertFalse(heartbeat.public_success({**report, "public_verified_at": None}, "schedule", "42"))

    def test_deploy_step_timing_never_uses_run_finish_as_published_time(self):
        at = "2026-12-01T06:39:00Z"
        jobs = {"jobs": [{"name":"build", "conclusion":"success", "completed_at":at},
                         {"name":"deploy", "conclusion":"success", "completed_at":at, "steps":[]}]}
        self.assertIsNone(publisher.read_deployed_step(lambda _: jobs, "123"))
        jobs["jobs"][1]["steps"] = [{"name":"Deploy verified artifact", "conclusion":"success", "completed_at":at}]
        self.assertEqual(publisher.read_deployed_step(lambda _: jobs, "123"), at)

    @patch.object(publisher, "git", side_effect=["", "a" * 40])
    def test_duplicate_publication_has_no_pages_dispatch(self, _git):
        check = Mock(return_value=True)
        report = {}
        with patch.object(publisher, "dispatch") as dispatch:
            publisher.publish(report, check)
        dispatch.assert_not_called()
        self.assertEqual(report["outcome"], "PUBLIC_BYTES_VERIFIED")

    @patch.object(publisher, "git", side_effect=["", "a" * 40])
    def test_pages_success_does_not_substitute_for_public_verification(self, _git):
        report = {}
        with patch.dict("os.environ", {"GITHUB_REPOSITORY": clock.REPO, "GH_TOKEN": "fixture-only"}):
            with patch.object(publisher, "dispatch", return_value=123), patch.object(publisher, "wait"), patch.object(publisher, "pending_dispatch", return_value=None):
                with self.assertRaisesRegex(ValueError, "PUBLIC_HOME_DATA_NOT_VERIFIED"):
                    publisher.publish(report, Mock(side_effect=[False, False]))
        self.assertNotIn("public_verified_at", report)

    @patch.object(publisher, "git", side_effect=["", "a" * 40])
    def test_pending_deploy_for_same_commit_is_reused(self, _git):
        report = {}
        with patch.dict("os.environ", {"GITHUB_REPOSITORY": clock.REPO, "GH_TOKEN": "fixture-only"}):
            with patch.object(publisher, "github_api", return_value=lambda _: {"workflow_runs": [
                {"head_sha": "b" * 40, "id": 9, "status": "in_progress", "event": "workflow_dispatch"},
                {"head_sha": "a" * 40, "id": 8, "status": "queued", "event": "workflow_dispatch"},
            ]}), patch.object(publisher, "wait") as wait, patch.object(publisher, "dispatch") as dispatch:
                publisher.publish(report, Mock(side_effect=[False, True]))
                dispatch.assert_not_called()
                self.assertEqual(wait.call_args.args[-1], 8)
        self.assertTrue(report["pages_dispatch_reused"])

    @patch.object(publisher, "git", return_value=" M finalized-core-score-snapshots-v1.json")
    def test_financial_file_cannot_be_written(self, _git):
        with self.assertRaisesRegex(ValueError, "UNEXPECTED_HOME_CYCLE_WRITE"):
            publisher.publish({})

    def test_actual_workflow_paths_share_lock_and_protected_switch(self):
        workflow = Path(".github/workflows/update-home-market-cycle.yml").read_text(encoding="utf-8")
        self.assertIn("hs_home_market_tick_v1", workflow)
        self.assertIn('cron: "27,57 6-21 * * 1-5"', workflow)
        self.assertIn("group: hs-home-market-cycle-main", workflow)
        self.assertIn("vars.HS_HOME_MARKET_V2_ENABLED == '1'", workflow)
        self.assertIn("retention-days: 30", workflow)
        self.assertNotIn("workflow_dispatch:", workflow)

    def test_audit_does_not_count_manual_or_unpublished_attempt_as_success(self):
        base = {"schema": "HS_HOME_MARKET_AUDIT_V1", "event": "schedule", "role": "GITHUB_BACKUP",
                "event_received_at": "2026-12-01T06:27:00+00:00",
                "feeds": {"taiex": {"target": "2026-12-01", "status": "CURRENT",
                                    "first_observed_at": "2026-12-01T06:28:00+00:00"}}}
        manual = {**base, "event": "workflow_dispatch", "public_verified_at": "2026-12-01T06:29:00+00:00"}
        verified = {**base, "run": "42", "public_verified_at": "2026-12-01T06:30:00+00:00"}
        result = summarize([base, manual, verified])["2026-12-01:taiex"]
        self.assertEqual(result["runs"], 2)
        self.assertEqual(result["first_public_run"], "42")
        self.assertEqual(result["observed_to_verified_seconds"], 120)
        self.assertTrue(result["backup_used"])
