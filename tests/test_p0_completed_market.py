import datetime as dt
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from scripts.completed_market_target import resolve, TZ
from scripts.completed_market_recovery import read_final_failure, recover, recovery_policy, scheduled_budget
from scripts.verify_stable_pages import verify, target_matches
from scripts.check_completed_market import audit_modules
from scripts.update_radar_daily import HOLIDAY_URL, expected_day

TARGET = "2026-12-11"
NOW = dt.datetime(2026, 12, 11, 19, tzinfo=TZ)
A, B = "a" * 40, "b" * 40


class TargetTest(unittest.TestCase):
    def test_supplied_cross_month_target_survives_midnight(self):
        def calendar(client, now, requested, **kwargs):
            return (requested or "2026-12-01"), None, None
        x = resolve(None, dt.datetime(2026, 12, 1, 1, tzinfo=TZ), "final", "2026-11-30",
                    "workflow_dispatch", 2, calendar)
        self.assertEqual(x["target_trading_date"], "2026-11-30")
        self.assertEqual(x["attempt"], 2)
        self.assertEqual(x["expected_deadline"], "2026-11-30T18:00:00+08:00")

    def test_reject_explicit_holiday_and_temporary_closure(self):
        for day in ("2026-12-25", "2026-12-11"):
            with self.subTest(day=day), self.assertRaisesRegex(ValueError, "TARGET_NOT_TRADING_SESSION"):
                resolve(None, NOW, "daily", day, calendar=lambda *_a, **_kw: ("2026-12-10", None, None))

    def test_unavailable_calendar_does_not_guess_weekday(self):
        def unavailable(*_a, **_kw):
            raise ValueError("HOLIDAY_CALENDAR_COVERAGE")
        with self.assertRaisesRegex(ValueError, "HOLIDAY_CALENDAR_COVERAGE"):
            resolve(None, NOW, "daily", calendar=unavailable)

    class CalendarClient:
        def __init__(self, rows):
            self.rows = rows

        def get(self, url):
            # Same request/response boundary as the production calendar. Do
            # not replace expected_day or TradingCalendar with a stub.
            return {"url": url, "payload": self.rows if url == HOLIDAY_URL else {},
                    "sha256": "f"*64, "fetched_at": "2026-12-11T10:00:00+00:00"}

    def test_archive_implicit_matches_legacy_cutoff_weekend_and_holiday(self):
        client = self.CalendarClient([{"Date":"2026-12-25", "Name":"休市", "Description":"無交易"}])
        for month, day, hour, expected in (
            (12, 11, 17, "2026-12-10"), (12, 11, 18, TARGET),
            (12, 12, 0, TARGET), (12, 13, 19, TARGET), (12, 25, 20, "2026-12-24"),
        ):
            now = dt.datetime(2026, month, day, hour, tzinfo=TZ)
            with self.subTest(now=now):
                self.assertEqual(expected_day(client, now)[0], expected)
                self.assertEqual(resolve(client, now, "00631l", "")["target_trading_date"], expected)

    def test_archive_recovery_rejects_old_future_non_session_and_unknown_calendar(self):
        client = self.CalendarClient([{"Date":"2026-12-25", "Name":"休市", "Description":"無交易"}])
        midnight = dt.datetime(2026, 12, 12, 0, 1, tzinfo=TZ)
        valid = resolve(client, midnight, "00631l", TARGET, "workflow_dispatch", 2)
        self.assertEqual((valid["target_trading_date"], valid["attempt"]), (TARGET, 2))
        with self.assertRaisesRegex(ValueError, "ARCHIVE_TARGET_NOT_LATEST_COMPLETED_SESSION"):
            resolve(client, midnight, "00631l", "2026-12-10")
        with self.assertRaisesRegex(ValueError, "UNCOMPLETED_DAY_1800_TAIPEI"):
            resolve(client, midnight, "00631l", "2026-12-12")
        with self.assertRaisesRegex(ValueError, "ARCHIVE_TARGET_NOT_LATEST_COMPLETED_SESSION"):
            resolve(client, midnight.replace(hour=19), "00631l", "2026-12-12")
        with self.assertRaisesRegex(ValueError, "HOLIDAY_CALENDAR_COVERAGE"):
            resolve(self.CalendarClient([]), midnight, "00631l", TARGET)


class RecoveryTest(unittest.TestCase):
    def make_run(self, *, status="completed", title="", offset=60):
        return {"id": 991, "event": "workflow_dispatch", "head_branch": "main",
                "path": ".github/workflows/finalize-core-score-history.yml", "status": status,
                "display_title": title, "created_at": (NOW-dt.timedelta(minutes=offset)).isoformat()}

    def test_budget_active_and_cooldown(self):
        self.assertEqual(recovery_policy([self.make_run(status="queued")], NOW, "final", TARGET)[0], "RUN_IN_PROGRESS")
        self.assertEqual(recovery_policy([self.make_run(offset=5)], NOW, "final", TARGET)[0], "BOUNDED_COOLDOWN")
        runs = [self.make_run(title=f"HS recover {TARGET} {i}") | {"id": 990+i} for i in (1, 2)]
        self.assertEqual(recovery_policy(runs, NOW, "final", TARGET)[0], "RECOVERY_LIMIT")
        self.assertEqual(recovery_policy(runs, NOW, "final", "2026-12-10")[1], 1)

    def test_dispatch_accepted_without_run_is_not_verified(self):
        calls = []
        outcome = recover("fixture/repo", "final", TARGET, NOW, allow=True,
                          read=lambda *_: [], send=lambda *args: calls.append(args))
        self.assertEqual(outcome, {"status": "RECOVERY_REQUESTED", "attempt": 1, "run_id": None,
                                   "observation": "DISPATCH_NOT_OBSERVED"})
        self.assertEqual(calls[0][2], {"target_date": TARGET, "recovery_attempt": "1"})

    def test_queued_dispatch_is_not_started(self):
        for github_state, expected in (("queued", "RUN_CREATED"), ("in_progress", "RUN_STARTED")):
            run = self.make_run(status=github_state, title=f"HS recover {TARGET} 1", offset=0)
            responses = iter([[], [run]])
            outcome = recover("fixture/repo", "final", TARGET, NOW, allow=True,
                              read=lambda *_: next(responses), send=lambda *_: None)
            self.assertEqual((outcome["status"], outcome["run_id"]), (expected, 991))

    def test_both_absent_cannot_synthesize_receipt(self):
        result = recover("fixture/repo", "final", TARGET, NOW, allow=False,
                         read=lambda *_: [], send=lambda *_: self.fail("must not dispatch"))
        self.assertEqual(result["status"], "DISPATCH_NOT_OBSERVED")

    def test_no_run_visibility_still_has_hard_scheduled_budget(self):
        outcomes = [{"id": i, "event":"schedule", "head_branch":"main",
                     "path":".github/workflows/completed-market-watchdog.yml",
                     "created_at":NOW.replace(hour=18+i, minute=47).isoformat()} for i in range(3)]
        later = NOW.replace(hour=22)
        self.assertTrue(scheduled_budget(outcomes, 0, TARGET, later))
        self.assertTrue(scheduled_budget(outcomes, 1, TARGET, later))
        self.assertFalse(scheduled_budget(outcomes, 2, TARGET, later))
        self.assertFalse(scheduled_budget([], 1, TARGET, later))

    def test_completed_run_not_equivalent_to_published(self):
        runs = [self.make_run(title=f"HS recover {TARGET} 1") | {"conclusion": "success"}]
        self.assertEqual(recovery_policy(runs, NOW, "final", TARGET)[1], 2)

    def test_unknown_failed_final_never_spends_another_attempt(self):
        runs = [self.make_run(title=f"HS recover {TARGET} 1") | {"conclusion": "failure"}]
        self.assertEqual(recovery_policy(runs, NOW, "final", TARGET), ("FAILURE_CAUSE_UNVERIFIED", None, None))

    def test_delayed_history_after_inline_retry_missing_evening_schedule(self):
        now = dt.datetime.fromisoformat("2026-12-11T18:47:00+08:00")
        run = self.make_run() | {"event": "schedule", "conclusion": "failure",
                                  "created_at": TARGET+"T15:30:00+08:00"}
        receipts = iter([[run], []])
        sent = []
        with patch("scripts.completed_market_recovery.read_final_failure", return_value="SOURCE_NOT_READY"):
            result = recover("fixture/repo", "final", TARGET, now, allow=True,
                             read=lambda *_: next(receipts), send=lambda *args: sent.append(args))
        self.assertEqual(result["status"], "RECOVERY_REQUESTED")
        self.assertEqual(result["observation"], "DISPATCH_NOT_OBSERVED")
        self.assertEqual(sent, [("fixture/repo", "finalize-core-score-history.yml",
                                 {"target_date": TARGET, "recovery_attempt": "1"})])
        for outcome, state in ((None, "FAILURE_CAUSE_UNVERIFIED"), ("VALIDATION_FAILED", "VALIDATION_FAILED")):
            self.assertEqual(recovery_policy([run], now, "final", TARGET,
                final_evidence=lambda *_: outcome), (state, None, None))
        self.assertEqual(recovery_policy([run], now, "final", TARGET, final_evidence=lambda *_: "SOURCE_NOT_READY"),
                         ("SOURCE_NOT_READY", 1, None))
        mixed = [run, run | {"id": 992}]
        self.assertEqual(recovery_policy(mixed, now, "final", TARGET,
            final_evidence=lambda r, _: "SOURCE_NOT_READY" if r["id"] == 992 else "VALIDATION_FAILED"),
            ("VALIDATION_FAILED", None, None))

    def test_failure_artifact_bound_to_repository_run_attempt_sha_and_target(self):
        repo = "fixture/repo"
        run = self.make_run() | {"run_attempt": 2, "head_sha": A,
                                 "repository": {"id": 7, "full_name": repo}, "conclusion": "failure"}
        item = {"id": 35, "name": "final-recovery-991-2", "expired": False, "size_in_bytes": 512,
                "workflow_run": {"id": 991, "head_branch": "main", "head_sha": A, "repository_id": 7}}
        proof = {"schema": "HS_FINAL_RECOVERY_V1", "target": TARGET, "run_id": "991",
                 "run_attempt": "2", "head_sha": A, "outcome": "SOURCE_NOT_READY"}

        def response(artifacts, data, name="final-recovery.json"):
            def api(endpoint):
                if endpoint == "runs/991/artifacts?name=final-recovery-991-2&per_page=2":
                    return json.dumps({"total_count": len(artifacts), "artifacts": artifacts}).encode()
                self.assertEqual(endpoint, "artifacts/35/zip")
                stream = io.BytesIO()
                with ZipFile(stream, "w") as zipped:
                    zipped.writestr(name, json.dumps(data))
                return stream.getvalue()
            return api

        self.assertEqual(read_final_failure(repo, run, TARGET, api=response([item], proof)), "SOURCE_NOT_READY")
        for changed in ({"target": "2026-12-10"}, {"run_attempt": "1"}, {"run_id": "992"}, {"head_sha": B}):
            self.assertIsNone(read_final_failure(repo, run, TARGET, api=response([item], proof | changed)))
        for changed in ({"expired": True}, {"workflow_run": item["workflow_run"] | {"repository_id": 9}},
                        {"workflow_run": item["workflow_run"] | {"id": 992}}):
            self.assertIsNone(read_final_failure(repo, run, TARGET, api=response([item | changed], proof)))
        self.assertIsNone(read_final_failure(repo, run, TARGET, api=response([item, item], proof)))
        self.assertIsNone(read_final_failure(repo, run, TARGET, api=response([item], proof, "../final-recovery.json")))

    def test_audit_recovers_missing_producer_but_not_healthy_modules(self):
        def intent(_client, _now, module, _target, _trigger):
            return {"module": module, "target_trading_date": TARGET, "expected_deadline": NOW.isoformat()}
        with patch("scripts.check_completed_market.resolve", side_effect=intent), \
             patch("scripts.completed_market_recovery.attestation", side_effect=lambda _root, _site, module, _date:
                   {"status": "UNVERIFIED" if module == "portfolio-tpex" else "PUBLISHED_VERIFIED"}), \
             patch("scripts.completed_market_recovery.recover", return_value={"status": "RECOVERY_REQUESTED"}) as repair:
            report = audit_modules(None, NOW, None, True, budget=lambda _target: True)
            self.assertEqual(report["portfolio-twse"]["status"], "PUBLISHED_VERIFIED")
            self.assertEqual(report["portfolio-tpex"]["status"], "UNVERIFIED")
            self.assertEqual(repair.call_args.args[1:3], ("portfolio-tpex", TARGET))


class PublicTest(unittest.TestCase):
    def test_missing_symbol_not_a_recovery(self):
        from scripts.check_completed_market import inspect
        report = inspect(TARGET, {}, {"symbols":{}}, {})
        self.assertEqual(report["daily_unverified"]["00662"]["status"], "MISSING")

    def test_dec16_pages_index_race(self):
        from scripts.completed_market_recovery import attestation
        target = "2026-12-15"
        payload = {"snapshots": [{"date": target, "finalized": True, "snapshot_type": "FINALIZED_CLOSE",
                                  "source": {"source_date": target}}]}
        receipt = {"schema":"HS_STABLE_APP_RELEASE_V1", "run_id":"49588421476", "deployment_commit":B}
        visible = [{"id":49588421476,"head_sha":B,"head_branch":"main","status":"completed","conclusion":"success"}]
        with tempfile.TemporaryDirectory() as root, patch("scripts.completed_market_recovery.subprocess.check_output", return_value=A), \
             patch("time.sleep"):
            (Path(root) / "finalized-core-score-snapshots-v1.json").write_text(json.dumps(payload))
            for second, body, expected in [(visible, payload, True), ([], payload, False), (visible, {}, False),
                                          ([dict(visible[0], head_sha=A)], payload, False)]:
                reads = iter([[], second])
                receipts = iter([dict(receipt, deployment_commit="c"*40), receipt])
                def verifier(*args, **kw):
                    return verify(*args, **kw, run_reader=lambda: next(reads),
                        fetcher=lambda url, **_: io.BytesIO(json.dumps(next(receipts) if "app-release" in url else body).encode()),
                        deploy_reader=lambda _: [{"name":"deploy","conclusion":"success","steps":[
                            {"name":"Deploy verified artifact","conclusion":"success"}]}], ancestor=lambda *_: True)
                result = attestation(root, "https://fixture.invalid", "final", target, verifier=verifier)
                self.assertEqual(result["status"], "PUBLISHED_VERIFIED" if expected else "COMMITTED_NOT_PUBLISHED")

    def test_twse_independent_of_tpex(self):
        data = {"market-quotes.json":{"official_close_cache":{
            "official_source_dates": {"TWSE": TARGET, "TPEx": "2026-12-10"},
            "source_status": {"TWSE": "official_closing_data", "TPEx": "official_closing_data"}}}}
        self.assertTrue(target_matches("TWSE", TARGET, data))
        self.assertFalse(target_matches("TPEx", TARGET, data))

    def test_disjoint_portfolio_sources_and_no_cache_peer(self):
        from scripts import update_market_quotes as quotes
        def get(url):
            if url == quotes.TPEX_CLOSE_URL:
                raise OSError("fixture TPEX unavailable")
            return [{}]
        row = {"market": "TWSE", "code": "0050", "date": TARGET}
        with patch.object(quotes, "fetch_official_json", side_effect=get) as fetch, \
             patch.object(quotes, "normalize_close_rows", return_value=[row]):
            markets, states, source = quotes.fetch_official_rows({}, NOW, independent=True)
            self.assertEqual(markets, {"TWSE":[row], "TPEx":[]})
            self.assertEqual(states["TPEx"], "cached_after_error")
            self.assertEqual(source["source_dates"]["TWSE"], TARGET)
            fetch.reset_mock()
            quotes.fetch_official_rows({}, NOW, "TWSE", independent=True)
            fetch.assert_called_once_with(quotes.TWSE_CLOSE_URL)

    def test_workflow_success_needs_actual_deploy_commit_and_matching_json(self):
        published = {"snapshots": [{"date": TARGET, "finalized": True, "snapshot_type": "FINALIZED_CLOSE",
                                   "source": {"source_date": TARGET}}]}
        old = {"snapshots": [{"date": "2026-12-10", "finalized": True}]}
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "finalized-core-score-snapshots-v1.json").write_text(json.dumps(published))
            for jobs, is_ancestor, body, expected in [
                (False, True, published, False), (True, False, published, False),
                (True, True, old, False), (True, True, published, True),
            ]:
                def fetch(url, **_):
                    payload = {"schema":"HS_STABLE_APP_RELEASE_V1","run_id":"991","deployment_commit":B} if "app-release" in url else body
                    return io.BytesIO(json.dumps(payload).encode())
                self.assertEqual(verify(d, "https://fixture.invalid", attempts=1, fetcher=fetch,
                    verify_final=True, scope="final", target=TARGET, data_commit=A,
                    run_reader=lambda: [{"id":991,"head_sha":B,"head_branch":"main","status":"completed","conclusion":"success"}],
                    deploy_reader=lambda _id:[{"name":"deploy","conclusion":"success" if jobs else "skipped",
                        "steps":[{"name":"Deploy verified artifact","conclusion":"success"}]}],
                    ancestor=lambda _r, _a, _b:is_ancestor), expected)


if __name__ == "__main__":
    unittest.main()
