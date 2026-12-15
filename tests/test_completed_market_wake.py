import datetime as dt
import json
import unittest
from unittest.mock import Mock, patch, MagicMock

from scripts import completed_market_wake as w
from scripts import check_completed_market as check
from scripts.completed_market_recovery import recover, recovery_policy, scheduled_budget

DAY = '2026-12-14'
NOW = dt.datetime.fromisoformat(DAY + 'T18:51:00+08:00')
ENV = dict(HS_EOD_BOT_ID='42', GITHUB_ACTOR_ID='42', GITHUB_RUN_ATTEMPT='1',
           GITHUB_REF='refs/heads/main', GITHUB_REPOSITORY=w.REPO, HS_REQUESTED_TARGET=DAY,
           HS_EOD_SLOT=w.ticket(NOW), HS_COMPLETED_AUDIT_TRIGGER='workflow_dispatch')


def run(i=1, when=NOW, event='workflow_dispatch'):
    return dict(id=i, run_attempt=1, path=w.PATH, head_branch='main', event=event, status='queued',
                created_at=when.isoformat(), actor={'id': 42},
                display_title=w.PREFIX + (w.ticket(when) or ''))


class TestWake(unittest.TestCase):
    def test_missing_final_daily_and_watchdog_crons(self):
        # No native runs, only the authenticated external envelope. Never send a POST.
        from scripts import completed_market_recovery as recovery
        def attest(root, site, module, target):
            return {"status":"UNVERIFIED" if module in ("final","daily") else "PUBLISHED_VERIFIED"}
        def isolated(*args, **kwargs):
            return recover(*args, **kwargs, read=lambda *_: [])
        with patch.object(check,"resolve",return_value={"target_trading_date":DAY,"expected_deadline":NOW.isoformat()}), \
             patch.object(recovery,"attestation",side_effect=attest), \
             patch.object(recovery,"recover",side_effect=isolated), patch.object(recovery,"request") as send, \
             patch.object(check,"record_reservation") as ledger:
            result=check.audit_modules(None,NOW,DAY,True,budget=lambda day:w.shared_budget([run()],1,day,NOW,ENV))
            self.assertEqual(send.call_count,2)
            ledger.assert_called_once_with(True)
            for module in ("final","daily"):
                workflow,key,_=recovery.ROUTES[module]
                send.assert_any_call(w.REPO,workflow,{key:DAY,"recovery_attempt":"1"})
                self.assertEqual(result[module]["status"],"UNVERIFIED")
                self.assertEqual(result[module]["recovery"]["observation"],"DISPATCH_NOT_OBSERVED")

    def test_no_cron_external_only(self):
        self.assertTrue(w.shared_budget([run()], 1, DAY, NOW, ENV))
        sender = MagicMock()
        sender.return_value.__enter__.return_value.status = 204
        env = dict(HS_EOD_ENABLED='1', HS_EOD_INSTALLATION_TOKEN='ghs_' + 'fixture')
        self.assertEqual(w.wake(NOW, env, sender), 'REQUESTED')
        req = sender.call_args.args[0]
        self.assertEqual(req.full_url, 'https://api.github.com/repos/' + w.REPO + '/actions/workflows/' + w.FILE + '/dispatches')
        self.assertEqual(json.loads(req.data), {'ref':'main','inputs':{'target_date':DAY,'eod_slot':w.ticket(NOW)}})
        sender.side_effect = TimeoutError
        self.assertEqual(w.wake(NOW, env, sender), 'DISPATCH_UNVERIFIED')
        self.assertEqual(sender.call_count, 2)

    def test_race_replay_and_budget(self):
        cron = dict(ENV, HS_COMPLETED_AUDIT_TRIGGER='schedule', HS_EOD_SLOT='')
        runs = [run(1, NOW, 'schedule'), run(2), run(3)]
        self.assertTrue(w.shared_budget(runs, 1, DAY, NOW, cron))
        for i in (2,3):
            self.assertFalse(w.shared_budget(runs, i, DAY, NOW, ENV))
        later = NOW + dt.timedelta(hours=2)
        for item in runs[1:]:
            item.update(status="completed", conclusion="cancelled")
        runs.append(run(4, later))
        with patch.object(w, 'jobs', return_value=[]):
            self.assertTrue(w.shared_budget(runs, 4, DAY, later, dict(ENV, HS_EOD_SLOT=w.ticket(later))))
        runs.append(run(5, later + dt.timedelta(hours=2), 'schedule'))
        with patch.object(w, 'jobs', return_value=[]):
            self.assertFalse(w.shared_budget(runs, 5, DAY, later + dt.timedelta(hours=2), cron))
        self.assertFalse(w.shared_budget([], 1, DAY, NOW, ENV))

    def test_identity_age_callback_and_calendar(self):
        for bad in (dict(GITHUB_ACTOR_ID='41'), dict(GITHUB_REPOSITORY='other'),
                    dict(GITHUB_REF='refs/heads/pr'), dict(GITHUB_RUN_ATTEMPT='2'),
                    dict(HS_COMPLETED_AUDIT_TRIGGER='workflow_run'), dict(HS_COMPLETED_PRODUCER_RESULT='success')):
            self.assertFalse(w.external(ENV | bad, NOW, DAY))
        self.assertFalse(w.external(ENV, NOW + dt.timedelta(minutes=9), DAY))
        self.assertFalse(w.external(ENV, NOW, '2026-12-11'))
        self.assertIsNone(w.ticket(NOW - dt.timedelta(days=1)))
        for bad in (dict(actor={'id':43}), dict(run_attempt=2),dict(display_title='wrong')):
            self.assertFalse(w.shared_budget([run() | bad], 1, DAY, NOW, ENV))

    def test_official_holiday_no_repair(self):
        with patch.dict('os.environ', ENV | {'HS_COMPLETED_MODULE_AUDIT':'1'}), \
             patch('sys.argv',['check','--repair','--target-date',DAY]), \
             patch.object(check,'dt',wraps=dt) as clock, \
             patch.object(check,'expected_day',return_value=('2026-12-11',None,None)), \
             patch.object(check,'emit_report') as emit, patch.object(check,'audit_modules') as audit:
            clock.datetime.now.return_value = NOW
            check.main()
            audit.assert_not_called()
            self.assertEqual(emit.call_args.args[0]['reasons'], ['NOT_TRADING_DAY'])

    def test_rollback(self):
        self.assertFalse(w.enabled({}))
        self.assertTrue(scheduled_budget([run(event='schedule')],1,DAY,NOW))
        self.assertFalse(scheduled_budget([run()],1,DAY,NOW))
        self.assertEqual(w.wake(NOW, {}, self.fail), 'DISABLED_OR_OUTSIDE_WINDOW')

    def test_github_only_and_external_first(self):
        cron = dict(ENV, HS_COMPLETED_AUDIT_TRIGGER='schedule', HS_EOD_SLOT='')
        runs = [run(2, NOW, 'schedule')]
        self.assertTrue(w.shared_budget(runs, 2, DAY, NOW, cron))
        runs.append(run())
        self.assertFalse(w.shared_budget(runs, 2, DAY, NOW, cron))
        self.assertTrue(w.shared_budget(runs, 1, DAY, NOW, ENV))
        self.assertFalse(w.shared_budget(runs, 1, DAY, NOW + dt.timedelta(days=1), ENV))

    def test_external_path_reuses_original_watchdog_and_target(self):
        with patch.dict('os.environ', ENV | {'HS_COMPLETED_MODULE_AUDIT':'1','GITHUB_RUN_ID':'1'}), \
             patch('sys.argv',['check','--repair','--target-date',DAY]), \
             patch.object(check,'dt',wraps=dt) as clock, \
             patch.object(check,'expected_day',return_value=(DAY,None,None)), \
             patch('scripts.completed_market_recovery.reader',return_value=[run()]), \
             patch.object(check,'audit_modules',side_effect=StopIteration) as audit:
            clock.datetime.now.return_value = NOW
            clock.timezone = dt.timezone
            with self.assertRaises(StopIteration):
                check.main()
            self.assertEqual(audit.call_args.args[2:],(DAY,True))
            self.assertTrue(audit.call_args.kwargs['budget'](DAY))
            clock.datetime.now.return_value = NOW + dt.timedelta(minutes=12)
            self.assertFalse(audit.call_args.kwargs['budget'](DAY))

    def test_writers_and_api(self):
        send = Mock()
        def attempt(module, read):
            return recover(w.REPO,module,DAY,NOW,allow=True,read=read,send=send,check_writers=True)['status']
        self.assertEqual(attempt('final',Mock(side_effect=TimeoutError)), 'UNVERIFIED')
        self.assertEqual(attempt('final',Mock(side_effect=[[],[dict(event='schedule',status='queued')]])), 'RUN_IN_PROGRESS')
        with patch('subprocess.check_output',return_value=json.dumps({'records':[{'trading_date':DAY}]})):
            self.assertEqual(attempt('00631l',Mock(return_value=[])), 'ARCHIVE_PRESENT_PUBLIC_UNVERIFIED')
        send.assert_not_called()

    def test_final_evidence(self):
        failure = run(event='schedule') | dict(path='.github/workflows/finalize-core-score-history.yml',
            status='completed',conclusion='failure')
        for evidence, allowed in [('SOURCE_NOT_READY',1),('VALIDATION_FAILED',None),('UNKNOWN',None)]:
            state,n,_ = recovery_policy([failure],NOW+dt.timedelta(hours=1),'final',DAY,
                                        final_evidence=lambda *_:evidence)
            self.assertEqual(n,allowed)

    def test_no_dispatch_for_published_or_pending_pages(self):
        with patch.object(check,'resolve',return_value={'target_trading_date':DAY,'expected_deadline':NOW.isoformat()}), \
             patch('scripts.completed_market_recovery.attestation') as attest, \
             patch('scripts.completed_market_recovery.recover') as repair:
            for status in ('PUBLISHED_VERIFIED','COMMITTED_NOT_PUBLISHED'):
                attest.return_value = {'status':status}
                check.audit_modules(None,NOW,DAY,True,budget=lambda _:True)
            repair.assert_not_called()
