# TWSE close capture reliability — development only

Scope: four TWSE OHLCV audit symbols (0050, 00757, 00830, 00935). No scoring,
no source change for the original collector, no publication, and no change to
the independent 00631L archive. Existing release, issue and cron YAML behavior
is unchanged; the sole workflow diff adds tests to the pull-request job.

## Schedule choice and trust boundary

| Route | Assessment |
| --- | --- |
| GitHub native cron only | Existing account, simplest setup; incident shows unacceptable single-trigger timing. A schedule event is a wake-up, not a reliable record of its intended occurrence. |
| Separate Railway short task (preferred main trigger for rollout evaluation) + GitHub cron wake-up | Independent scheduler, UTC-to-Taipei conversion in the shared plan. Dedicated, non-LIVE service only. Verify Hobby usage, actual startup latency, service lifetime and spend controls before enabling; marginal compute/storage cost is not verified. |
| Separate Cloudflare Workers cron or equivalent + GitHub cron | Independent option if Railway permission, isolation or cost gates cannot be met. Requires its own deploy identity and proven persistent-state integration. Free-tier fit, account access and live timing not verified. |

Land a fixture-tested contract without provisioning or enabling anything. A
future trusted planner supplies an explicit date/slot plan ahead of the intended
session, based on the correct official calendar for each year. Store the signed
plan independently of dispatch so backup still has it if Railway cannot launch.
Only the issuer can sign (repository / workflow / environment audience,
calendar digest, explicit date, slot, not-before and expiry). Sender auth for
GitHub dispatch is separate: dedicated GitHub App installation token with
Actions write on the sandbox repository alone (workflow dispatch); validate
expected repository/ref/workflow and obtain run metadata independently via
GitHub Actions read. Existing LIVE service, tokens, variables and schedules
are not borrowed. No raw token or HMAC key in an input or log.

Main trigger sends that exact signed intent, never retargets after a missed
window. GitHub backup cron only wakes a client selecting one authenticated,
currently active pre-issued intent; zero/multiple matches keep it fail closed.
Both use the same immutable run/receipt contract, same per-date lock and
slot idempotency. A backup can retry an unsuccessful slot while it is still
legal; if no original exists it can use the second slot, not yesterday's
intent. Existing 18:20–20:20 and 20:20–21:53 half-open windows and original
STOCK_DAY_ALL validation are unchanged. The second valid sample independently
detects revisions against the first. API confirmation of a clean receipt requires
download/read-back, metadata/run matching, full contents and digest. The V2
name is not a substitute for a V2 receipt. Only the read-back hash enters the
trusted durable journal. Separate per-date lock serializes the first/second
slot comparison.

## Durable state and recovery

Candidate implementation uses a private append-only filesystem journal on one
shared persistent volume with reliable atomic mkdir/rename; fixture tests
restart the client and exercise the same path. A candidate deployment must
place a narrowly authenticated single writer in front of that volume for both
trigger paths, including GitHub-hosted runners; never use their ephemeral disk
as durable state. Configure backups and monitor stale locks. If the writer dies
holding a lock, the safe result is IN_FLIGHT (requires operator verification
before removing a stale lock); do not let another worker silently steal it.
Hosted transport, scheduling adapters and key provisioning are not included or
enabled by this PR. No failover claim if plan or durable writer is unavailable.

| Old watchdog design | Candidate contract |
| --- | --- |
| Look only at current FMTQIK response | Check contiguous date-by-date attestations across months/years; historical CLI corroborates observed market sessions with the exact year's trading calendar. Unknown weekday / year stays COVERAGE_UNKNOWN. |
| Match artifact name, ignore expired | Verify receipt, target, slot, source date, metadata, required symbols and run scope; keep prior verified receipt hash and adjudication after expiry. Expiry without a durable prior attestation must not become a valid original. |
| Only missing/healthy | MISSING_ORIGINAL, RECONCILED, ORIGINAL_VERIFIED; separately expose OUT_OF_WINDOW, SOURCE_NOT_READY, SOURCE_DATE_MISMATCH, ARTIFACT_UNAVAILABLE and revision problems. RECONCILED never grants original. |
| Issue text and current month as recovery state | Persist date/cause transitions independently; novel keys notify once while active. Different reasons/trading dates remain separate. Unresolved revisions block closure even with an original receipt. No GitHub Issue operations in candidate. |

Historical CLI: `node scripts/audit_twse_close_reconcile_candidate.cjs 2026-11-17 2026-12-11 <pinned-data-commit>`.
Run from a clean checkout of that data base, with this script on top. Its
report is private: fresh dated TWSE MI_INDEX compared with already verified
HS unadjusted daily archives, exact OHLC and share counts; includes real
reconciliation time and source hashes. Never commit a source response or the
private derived report, never create a clean receipt, and never claim rights
to republish exchange website reports. A market closure is not a failed
capture. A discrepancy is explicit, not overwritten; an unmatched date
remains unresolved.

## Rollback and release gate

No extra charges or production credentials created by this Draft. A future
preview needs a dispatch identity, intent signing key (secret store only),
calendar/plan distribution, private journal with backup and an independent
health check; check provider quota and costs first. If a future activation must
be reverted, disable only the new dispatch path, restore the pre-change audit
workflow with a revert PR, and retain journal/artifacts and Issue #87. Never
reset protected production history. The existing Pages path gate is untouched;
new paths are not on its main-push allowlist today. A later merge must be gated
separately so it cannot accidentally trigger a Pages deployment (this Draft
cannot deploy). No merge or cutover without separate approval and two actual
trading days proving main/backup timing, receipt read-back and incident behavior.
