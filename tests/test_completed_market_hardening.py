"""Offline only: no Runner, installation or Pages changes."""
import datetime as dt
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch, Mock, MagicMock
from test_completed_market_wake import DAY, NOW, ENV, run
from scripts import check_completed_market as check, completed_market_pages as p
from scripts import completed_market_wake as w, completed_market_token as auth
from scripts.completed_market_recovery import recover

HEAD = "a"*40
EARLY = (NOW - dt.timedelta(hours=1)).isoformat()


def deployment(outcome):
    return [{"name":"deploy","conclusion":outcome,
             "steps":[{"name":"Deploy verified artifact","conclusion":outcome}]}]


def page(outcome="failure"):
    return dict(id=2, repository={"full_name":w.REPO}, path=".github/workflows/hs-stable-pages.yml",
                head_branch="main", head_sha=HEAD, status="completed", conclusion=outcome, updated_at=EARLY)


class Publication(unittest.TestCase):
    def test_decisions(self):
        for data, step, state in [
            (page() | dict(status="queued"), "failure","PAGES_IN_PROGRESS"),
            (page("success"), "success","PUBLIC_READBACK_PENDING"),
            (page("success"), "skipped","UNVERIFIED"),
            (page(), "skipped","UNVERIFIED"),
            (page() | dict(updated_at=NOW.isoformat()),"failure","DEPLOY_FAILED_COOLDOWN"),
            (page() | dict(head_sha="b"*40),"failure","PAGES_RUN_NOT_OBSERVED"),
            (page(),"failure","DEPLOY_FAILED")]:
            self.assertEqual(p.classify([data],HEAD,NOW,lambda _:deployment(step)),state)

    def test_pages_once_no_producer_or_false_green(self):
        intent = dict(target_trading_date=DAY,expected_deadline=NOW.isoformat())
        with patch.dict("os.environ",ENV | {"HS_EOD_PAGES_RECOVERY":"1"}), \
             patch.object(check,"resolve",return_value=intent), \
             patch("scripts.completed_market_recovery.attestation", return_value={
                 "status":"COMMITTED_NOT_PUBLISHED","data_commit":HEAD}), \
             patch("scripts.completed_market_recovery.recover") as producer, \
             patch.object(p,"repair",return_value={"status":"PAGES_REQUESTED"}) as post:
            report = check.audit_modules(None,NOW,DAY,True,budget=lambda _:True)
            self.assertEqual(report["final"]["status"],"COMMITTED_NOT_PUBLISHED")
            self.assertEqual(report["daily"]["publication"]["status"],"PAGES_REQUESTED")
            post.assert_called_once()
            check.audit_modules(None,NOW,DAY,False,budget=lambda _:True)
            check.audit_modules(None,NOW,DAY,True,budget=lambda _:False)
            with patch.dict("os.environ", {"HS_EOD_BOT_ID":""}):
                check.audit_modules(None,NOW,DAY,True,budget=lambda _:True)
            post.assert_called_once()
            producer.assert_not_called()

    def test_ambiguous_post_is_charged_once(self):
        reserve, api = Mock(), Mock(side_effect=TimeoutError)
        with patch.object(p.subprocess,"check_output",return_value=HEAD), \
             patch.object(p.subprocess,"run",return_value=Mock(returncode=0)), \
             patch.object(p,"reader",return_value=[]),patch.object(p,"classify",return_value="DEPLOY_FAILED"), \
             patch.dict("os.environ",{"GH_TOKEN":"fixture"}),patch.object(p,"github_api",return_value=api):
            self.assertEqual(p.repair(".",HEAD,NOW,lambda:False,reserve)["action"],"WITHHELD")
            self.assertEqual(p.repair(".",HEAD,NOW,lambda:True,reserve)["status"],"PAGES_DISPATCH_UNVERIFIED")
        api.assert_called_once_with("workflows/hs-stable-pages.yml/dispatches",{"ref":"main"})
        reserve.assert_called_once()


class Locks(unittest.TestCase):
    def test_expired_runner_does_not_spend_or_repair(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "output"
            env = ENV | {"GITHUB_OUTPUT":str(output),"HS_COMPLETED_MODULE_AUDIT":"1"}
            with patch.dict("os.environ",env),patch("sys.argv",["check","--repair","--target-date",DAY]), \
                 patch.object(check,"dt",wraps=dt) as clock,patch.object(check,"audit_modules") as audit, \
                 patch.object(check,"expected_day",return_value=(DAY,None,None)):
                clock.datetime.now.return_value = NOW + dt.timedelta(minutes=12)
                with self.assertRaisesRegex(ValueError,"EOD_WAKE_NOT_AUTHORIZED"):
                    check.main()
                audit.assert_not_called()
                self.assertEqual(output.read_text().strip(),"eod_post=unused")

    def test_unknown_post_not_released(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "output"
            intent = dict(target_trading_date=DAY,expected_deadline=NOW.isoformat())
            with patch.dict("os.environ",ENV | {"GITHUB_OUTPUT":str(output)}), \
                 patch.object(check,"resolve",return_value=intent),patch.object(check,"MODULES",["daily"]), \
                 patch("scripts.completed_market_recovery.attestation",return_value={"status":"UNVERIFIED"}), \
                 patch("scripts.completed_market_recovery.request",side_effect=TimeoutError) as request, \
                 patch("scripts.completed_market_recovery.recover") as recovery:
                def post(*args,**kwargs):
                    return recover(*args, read=lambda *_:[], **kwargs)
                recovery.side_effect = post
                report = check.audit_modules(None,NOW,DAY,True,budget=lambda _:True)
                self.assertEqual(report["daily"]["recovery"]["status"],"UNVERIFIED")
                request.assert_called_once()
                self.assertEqual(output.read_text().strip(),"eod_post=spent")

    def test_cancelled_before_during_after(self):
        item = run() | dict(status="completed",conclusion="cancelled")
        self.assertEqual(w.reservation(item,lambda _:[]),"unused")
        for name, expected in [("EOD reservation unused","unused"),("EOD reservation spent","spent"),
                               ("Set up job","reserved")]:
            evidence = [{"name":"audit","steps":[dict(name=name,conclusion="success")]}]
            self.assertEqual(w.reservation(item,lambda _:evidence),expected)
        self.assertEqual(w.reservation(item | {"run_attempt":2},self.fail),"reserved")

    def test_cancelled_does_not_free_replay(self):
        earlier = run() | dict(status="completed", conclusion="cancelled")
        self.assertFalse(w.shared_budget([earlier,run(2)],2,DAY,NOW,ENV,read_jobs=lambda _:"unused"))
        cron = ENV | dict(HS_COMPLETED_AUDIT_TRIGGER="schedule", HS_EOD_SLOT="")
        runs = [earlier,run(2,NOW,"workflow_run"),run(3,NOW,"schedule")]
        self.assertTrue(w.shared_budget(runs,3,DAY,NOW,cron,read_jobs=lambda _:"unused"))
        for state in ("reserved","spent"):
            self.assertFalse(w.shared_budget(runs,3,DAY,NOW,cron,read_jobs=lambda _:state))
        self.assertFalse(w.shared_budget(runs,2,DAY,NOW,cron,read_jobs=self.fail))

    def test_late_runner_and_queue_replacement(self):
        runs = [run(1,NOW,"schedule"),run(2)]
        self.assertFalse(w.shared_budget(runs,2,DAY,NOW+dt.timedelta(minutes=10),ENV))
        self.assertTrue(w.shared_budget(runs,2,DAY,NOW,ENV,read_jobs=lambda _:"unused"))
        self.assertFalse(w.shared_budget(runs,2,DAY,NOW,ENV,read_jobs=lambda _:"reserved"))


class Tokens(unittest.TestCase):
    def simulate(self, *, permissions=None, repos=1, ttl=3550, revoke_error=False):
        env = dict(HS_EOD_ENABLED="1",HS_EOD_INSTALLATION_ID="7",HS_EOD_REPOSITORY_ID="8",
                   HS_EOD_CLIENT_ID="fixture",HS_EOD_APP_PEM="not-a-key")
        perms = {"metadata":"read","actions":"write"}
        replies = [dict(id=7,account={"login":w.REPO.split("/")[0]},repository_selection="selected",permissions=perms),
                   dict(token="ghs_"+"fixture",permissions=permissions or perms,
                        expires_at=(NOW+dt.timedelta(seconds=ttl)).isoformat()),
                   dict(total_count=repos,repositories=[dict(id=8,full_name=w.REPO)])]
        def handler(_,auth,path,method="GET",payload=None):
            if method == "DELETE":
                self.assertEqual(path,"/installation/token")
                if revoke_error:
                    raise TimeoutError
                return
            if method == "POST":
                self.assertEqual(payload,{"repository_ids":[8],"permissions":{"actions":"write"}})
            return replies.pop(0)
        send = MagicMock()
        send.return_value.__enter__.return_value.status=204
        with patch.object(auth,"api",side_effect=handler) as api:
            try:
                return auth.execute(env,send,lambda:NOW,sign=lambda *_:"fixture"),send.call_count
            finally:
                self.assertEqual(api.call_args.args[-1],"DELETE")

    def test_one_shot(self):
        self.assertEqual(self.simulate(),("REQUESTED",1))

    def test_excess_scope_or_wrong_lifetime(self):
        for bad in (dict(permissions={"actions":"write","contents":"write"}),dict(repos=2),dict(ttl=0),dict(ttl=7200)):
            self.assertEqual(self.simulate(**bad)[1],0)

    def test_revocation_failure_not_success(self):
        with self.assertRaises(TimeoutError):
            self.simulate(revoke_error=True)
