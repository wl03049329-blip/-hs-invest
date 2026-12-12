# P0 completed-market reliability — candidate, not deployed

Baseline main and Pages deployment: `ed39b471f757555a67808a76a86649e5980c15a3`,
V4.1.0, Pages run 48734292056 (2026-12-11 15:13:11 +08:00). Public reread
2026-12-11 19:28 +08:00 showed 12/11 Railway LIVE (5/5; last computed
13:25:52) and Portfolio TWSE (14:07:37 check, Pages run 48725913283).
FINAL and six ETF bars ended at 12/10 (last successful Pages runs
48526176570 and 48526524236); Portfolio TPEx, 00631L (24.57) and Futures
also ended at 12/10. Margin Risk was 12/10 and is outside this change.
CNN is outside this change; US-session data is not assigned a Taiwan date.
No post-close 12/11 recovery was independently observed at that cutoff.

## 12/12 production reread

The existing main pipeline, not PR #119, recovered the 12/11 trading date.
All times below are Asia/Taipei.

| Module | Producer and committed evidence | Publication evidence |
| --- | --- | --- |
| C4 FINAL | Run 48774986828; its FINAL calculation appended 12/11 in `06c988dc` at 19:40:00 | Actual deploy 48775416931 on descendant `86467619` at 19:44:16; FINAL read-back logged at 19:44:23 |
| Six daily bar archives | Run 48774991400; all six verified in `86467619` at 19:41:22 | Deploy 48775416931 at 19:44:16; seven public files verified at 19:44:22 |
| Portfolio TWSE / TPEx | Run 48774986828; `50cf2a6f` at 19:39:43, with TPEx advancing to 12/11 and TWSE already current | Deploy 48775416931 contained that commit; later public metadata reports both markets at 12/11 |
| 00631L | Daily completion dispatched archive Run 48775894687; `7468db2e` at 19:44:54 | Public branch read-back at 19:44:55: 12/11, NT$21.60; no Pages dependency |
| Futures | Scheduled Run 48907716095; `121a8f02` on 12/12 08:42:30 | Pages deploy 48907744633 at 08:43:41; public 12/11 date reread |

The separate FINAL/Portfolio Pages runs 48775200678 and 48775174708 were
green, but their deploy **steps** were skipped. The combined market run was
red because Portfolio's immediate public read-back failed; the later
daily deployment contained both committed updates. The latest public
receipt at reread was V4.1.0, `f0ec34d3`, run 48957887266 (actual deploy
12/12 17:29:54). This recovery is not evidence of the draft's behavior.

## Evidence and operation

- Incident 48725700452 / 149782553831, checked out `a9c589b1`: TWSE raw EOD
  passed at 14:08:01; adjusted 0050 history rejected at 14:08:10. The old
  message cannot distinguish a late tail from an insufficient row count.
  The frozen calculation still uses the same adjusted daily High for DD52.
  Diagnostics report all five symbols and mark whether an actual
  transient retry is safe. One 30-second retry shares the original
  120-second total process deadline; contract and quota errors do not retry.
- Named module inputs pin the TWSE-completed trading date across midnight.
  Calendar coverage remains mandatory and explicit non-sessions fail closed.
  Futures also requires both same-date validated TAIFEX input sets; the
  TWSE calendar alone is not evidence of a TAIFEX session. The agreement of
  calendars on exceptional exchange-specific closures is a release gate.
- Existing recovery routes: FINAL standalone, raw daily, Portfolio scoped
  closing-cache job, 00631L archive-only job and Futures producer. Portfolio
  retains the existing shared writer lock; a dated request cannot run LIVE
  or FINAL. The 00631L enable variable and source/immutable append rules hold.
- A scheduled watchdog may recover only in the bounded target window, only
  for its original attempt, and only if its Run is among the first two
  independently listed eligible watchdog dispatch reservations. A failed
  standalone FINAL after the inline retry is recoverable only when its
  terminal artifact proves a transient failure for this repo, workflow,
  main Run/attempt, head SHA and exact target session. Generic red Runs,
  missing evidence, and contract failures never authorize another request.
  Active writers are never duplicated; same workflow has 30-minute cooldown
  and at most two observed target attempts. The two-market writer is
  dispatched at most once per watchdog tick. Failed metadata lookup fails
  closed. No API Run following a POST is `RECOVERY_REQUESTED` with
  `DISPATCH_NOT_OBSERVED`, never published. Producer completion and Pages
  events attest only, so a publication cannot create a recovery loop.
- Strict Pages evidence requires the target, verified source envelope,
  committing SHA ancestry, the receipt's exact Run and successful **deploy
  step**, and equality of the public JSON to the expected contract. A newer
  simultaneous deploy that changes the compared bytes is not accepted on
  insufficient evidence. 00631L instead uses existing chain verification
  against its data branch and refuses to attest a moving branch head.
  On a no-op, the publishers still independently check public content. The
  existing Pages publisher waits on the exact dispatch run, not “latest run.”
- No new cron and no new subscription. Maximum additional recovery requests
  per completed date: 2 eligible watchdogs × 5 existing producer workflows
  (10, worst case); active work, readiness and cooldown reduce this. Maximum
  added in-job sleep: 30 seconds per eligible FINAL invocation. No measured
  runner minutes or projected invoice claim; instrument real durations before
  deciding whether this may run unattended. Existing producer + watchdog
  simultaneous non-dispatch is invisible until an authorized observer or
  scheduled audit runs later. GitHub API visibility/order and Pages CDN
  races need real evidence. Do not add a service for #118 in this change.

## Release evidence and rollback

Draft CI uses fixture-based checks and does not produce official data or
dispatch production workflows. For two **real trading dates** after separate
approval, record target and source availability, workflow creation/start,
verified candidates, data commit, Pages deploy receipt and public target and
content for every module. Use one routine cycle and one independently
observed recovery (an isolated simulated fault is not a live recovery).
If no natural failure occurs, keep live recovery pending; do not inject a
production fault. Check Official calendar/TWSE and TAIFEX exceptions, both
market cache scopes, rate/quota responses, archive branch continuity and
the upstream Run attempt identity. Follow with 10 trading days of measured
per-module delivery, unobserved dispatches, cooldowns, duplicated requests,
false alerts, runner minutes and first public-read latency. A fixture or a
manual run cannot replace the live scheduled evidence.

Rollback via normal revert PR for this candidate's orchestration/code only.
Record deploy/producer SHAs and public readback; leave appended verified
market data intact. Do not alter frozen FINAL, LIVE, Railway, personal data,
Incident #87, or PR #118. GO for development only; production is NO-GO.

### Final gate and approval

- **A — candidate first:** recheck the exact Draft head against latest main;
  require targeted and all candidate CI to pass. Verify that captured evidence
  contains no raw prices or tokens; check false or missing artifacts, exceptions
  and publishing race fixtures. No production actions at this stage.
- **B — separately approved controlled release:** only after explicit approval
  for merge and normal main-only deployment. Record the current release receipt,
  market data hashes, method/version and workflow SHAs before merge. Keep the
  existing schedulers, permissions and limits; do not create an incident to
  test recovery. If approval or CI is late, move to the next two verified
  trading sessions rather than sampling partial days.
- **C — two real trading days:** 12/14 and 12/15 are the first candidates;
  reconfirm official opening status and preparation before each. For each
  day record producer Run and target, five-symbol FINAL-or-refusal, cooldown
  and attempt counts, writer activity, commit SHA, exact deploy Run/steps,
  published date/content, and no regression to LIVE. Label recovery PENDING
  if no natural incident occurs. Do not count a fixture or manual replay.
- **D — next ten trading days:** repeat the same evidence capture; tally
  missed or late publications, false successes, unobserved dispatches,
  duplicate requests, runner time and first confirmed public read-back.
- **Stop and escalate** on incorrect dates/scores, history overwritten,
  failed-close bypass, write outside scope, a duplicate above budget, failed
  public verification after the planned windows, or any regression in LIVE.
  With separate approval revert only candidate orchestration/code via PR;
  verify the resulting deployed receipt and preserve legitimate data commits.
