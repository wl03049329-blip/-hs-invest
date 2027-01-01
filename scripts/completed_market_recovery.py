"""Bounded watchdog routing and evidence. Never equate a dispatch with publication."""
from __future__ import annotations

import datetime as dt
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
from zipfile import BadZipFile, ZipFile

from scripts.completed_market_target import MODULES
from scripts.verify_stable_pages import verify, target_matches, HOME
from scripts.update_radar_daily import TZ

ROUTES = {
    "final": ("finalize-core-score-history.yml", "target_date", {}),
    "daily": ("update-radar-daily.yml", "as_of", {}),
    "portfolio-twse": ("update-market-quotes.yml", "target_date", {"portfolio_market": "TWSE"}),
    "portfolio-tpex": ("update-market-quotes.yml", "target_date", {"portfolio_market": "TPEx"}),
    "00631l": ("audit-twse-close-capture.yml", "archive_target_date", {"archive_00631l": "true"}),
    "futures": ("update-futures-position.yml", "target_date", {}),
    "taiex": ("update-home-taiex.yml", "target_date", {}),
    "tmf": ("update-home-tmf.yml", "target_date", {}),
}
CAP = 2
COOLDOWN = dt.timedelta(minutes=30)


def timestamp(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def recovery_policy(runs, now, module, target, *, final_evidence=lambda _run, _target: None):
    """Any active writer blocks dispatch; only dated recovery runs count against the cap."""
    workflow = ROUTES[module][0]
    prefix = f"HS recover {target} "
    valid = [r for r in runs if r.get("head_branch") == "main"
             and r.get("path", "").split("@", 1)[0] == ".github/workflows/" + workflow]
    active = [r for r in valid if r.get("status") not in (None, "completed")]
    if active:
        return "RUN_IN_PROGRESS", None, active[0].get("id")
    matching = [r for r in valid if r.get("event") == "workflow_dispatch"
                and r.get("display_title", "").startswith(prefix)]
    if len(matching) >= CAP:
        return "RECOVERY_LIMIT", None, None
    same_window = [r for r in valid if r.get("created_at") and
                   dt.timedelta(0) <= now - timestamp(r["created_at"]) < COOLDOWN]
    if same_window:
        return "BOUNDED_COOLDOWN", None, None
    failures = [r for r in valid if module == "final" and r.get("status") == "completed"
            and r.get("conclusion") == "failure" and
            (r in matching or (
                r.get("event") == "schedule" and r.get("created_at") and
                dt.datetime.combine(dt.date.fromisoformat(target), dt.time(13, 30), TZ)
                <= timestamp(r["created_at"]).astimezone(TZ) <= now
            ))]
    if failures:
        outcomes = [final_evidence(run, target) for run in failures]
        if "VALIDATION_FAILED" in outcomes:
            return "VALIDATION_FAILED", None, None
        if any(outcome != "SOURCE_NOT_READY" for outcome in outcomes):
            return "FAILURE_CAUSE_UNVERIFIED", None, None
        return "SOURCE_NOT_READY", len(matching) + 1, None
    return ("VALIDATION_FAILED" if any(r.get("conclusion") == "failure" for r in matching)
            else "DISPATCH_NOT_OBSERVED"), len(matching) + 1, None


def reader(repo, workflow, since):
    from urllib.parse import urlencode
    result = subprocess.check_output(["gh", "api", "--paginate", "--slurp",
        f"repos/{repo}/actions/workflows/{workflow}/runs?" + urlencode(
            {"branch": "main", "per_page": 100, "created": ">=" + since})], text=True, timeout=25)
    return [r for page in json.loads(result) for r in page["workflow_runs"]]


def read_final_failure(repo, run, target, *, api=None):
    """Only a small immutable artifact from the exact failed main Run attempt."""
    if api is None:
        def api(endpoint):
            return subprocess.check_output(["gh", "api", f"repos/{repo}/actions/{endpoint}"], timeout=12)
    try:
        run_id, attempt, sha = run["id"], run["run_attempt"], run["head_sha"]
        if (type(run_id) is not int or run_id <= 0 or type(attempt) is not int or attempt <= 0
                or not re.fullmatch(r"[a-f0-9]{40}", sha)
                or run["path"].split("@", 1)[0] != ".github/workflows/finalize-core-score-history.yml"
                or run["head_branch"] != "main" or run["status"] != "completed"
                or run["conclusion"] != "failure" or run["event"] not in {"schedule", "workflow_dispatch"}
                or run["repository"]["full_name"].lower() != repo.lower()):
            return None
        name = f"final-recovery-{run_id}-{attempt}"
        result = json.loads(api(f"runs/{run_id}/artifacts?name={name}&per_page=2"))
        artifacts = result["artifacts"]
        if result["total_count"] != 1 or len(artifacts) != 1:
            return None
        item = artifacts[0]
        source = item["workflow_run"]
        if (item["name"] != name or item["expired"] is not False or type(item["id"]) is not int
                or item["id"] <= 0 or not 0 < item["size_in_bytes"] <= 16384
                or source["id"] != run_id or source["head_branch"] != "main" or source["head_sha"] != sha
                or source["repository_id"] != run["repository"]["id"]):
            return None
        contents = api(f"artifacts/{item['id']}/zip")
        if len(contents) > 16384:
            return None
        with ZipFile(BytesIO(contents)) as archive:
            files = archive.infolist()
            if len(files) != 1 or files[0].filename != "final-recovery.json" or files[0].file_size > 4096:
                return None
            evidence = json.loads(archive.read(files[0]))
        outcome = evidence.get("outcome")
        return outcome if outcome in {"SOURCE_NOT_READY", "VALIDATION_FAILED"} and evidence == {
            "schema": "HS_FINAL_RECOVERY_V1", "target": target, "run_id": str(run_id),
            "run_attempt": str(attempt), "head_sha": sha, "outcome": outcome,
        } else None
    except (KeyError, ValueError, TypeError, AttributeError, OSError, BadZipFile, subprocess.SubprocessError):
        return None


def request(repo, workflow, inputs):
    args = ["gh", "workflow", "run", workflow, "--repo", repo, "--ref", "main"]
    for key, value in inputs.items():
        args += ["-f", f"{key}={value}"]
    subprocess.run(args, check=True, capture_output=True, timeout=20)


def observed_receipt(runs, now, module, target, attempt):
    workflow = ROUTES[module][0]
    matches = [r for r in runs if r.get("path", "").split("@", 1)[0] == ".github/workflows/" + workflow
               and r.get("head_branch") == "main" and r.get("event") == "workflow_dispatch"
               and r.get("display_title") == f"HS recover {target} {attempt}"
               and r.get("created_at") and timestamp(r["created_at"]) >= now - dt.timedelta(seconds=5)]
    return matches[0] if len(matches) == 1 and type(matches[0].get("id")) is int and matches[0]["id"] > 0 else None


def recover(repo, module, target, now, *, allow, read=reader, send=request, check_writers=False):
    workflow, key, fields = ROUTES[module]
    # Target-bound lookback exceeds the only eligible retry window, including midnight.
    date_filter = (now - dt.timedelta(days=2)).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    query = lambda: read(repo, workflow, date_filter)
    try:
        runs = query()
        if check_writers and module == "final":
            # A scheduled quotes run also computes FINAL under hs-eod-core-history.
            other = read(repo, ROUTES["portfolio-twse"][0], date_filter)
            if any(r["event"] == "schedule" and r["status"] != "completed" for r in other):
                return {"status": "RUN_IN_PROGRESS"}
        if check_writers and module == "00631l":
            # A lagging raw CDN is not permission to re-archive a committed day.
            raw = subprocess.check_output(["gh", "api",
                f"repos/{repo}/contents/index.json?ref=data%2F00631l-open-close",
                "-H", "Accept: application/vnd.github.raw+json"], text=True, timeout=15)
            dates = [dt.date.fromisoformat(row["trading_date"]) for row in json.loads(raw)["records"]]
            if not dates or dates != sorted(set(dates)):
                return {"status": "UNVERIFIED"}
            if dates[-1] >= dt.date.fromisoformat(target):
                return {"status": "ARCHIVE_PRESENT_PUBLIC_UNVERIFIED"}
        state, attempt, run_id = recovery_policy(
            runs, now, module, target, final_evidence=lambda run, day: read_final_failure(repo, run, day))
        out = {"status": state, "run_id": run_id}
        if attempt is not None and allow:
            send(repo, workflow, {key: target, "recovery_attempt": str(attempt), **fields})
            out.update(status="RECOVERY_REQUESTED", attempt=attempt, run_id=None)
            try:
                observed = observed_receipt(query(), now, module, target, attempt)
                if observed:
                    # A queued Run is evidence of creation, not execution.
                    state = "RUN_STARTED" if observed.get("status") == "in_progress" else "RUN_CREATED"
                    out.update(status=state, run_id=observed["id"], observation=observed.get("status"))
                else:
                    out["observation"] = "DISPATCH_NOT_OBSERVED"
            except (ValueError, KeyError, subprocess.SubprocessError):
                out["observation"] = "UNVERIFIED"
        return out
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        return {"status": "UNVERIFIED"}


def eligible(target, now, deadline):
    return deadline <= now <= deadline + dt.timedelta(hours=16)


def scheduled_budget(runs, current_id, target, now):
    """At most two scheduled watchdogs may POST per target, even when no producer appears.

    The already-persisted Actions run envelope is the reservation. A manual
    run, a workflow_run, or a rerun is never eligible to spend this budget.
    """
    start = dt.datetime.combine(dt.date.fromisoformat(target), dt.time(18, 47), TZ)
    if not start <= now < start + dt.timedelta(hours=16):
        return False
    matching = {r["id"]: timestamp(r["created_at"]) for r in runs
                if type(r.get("id")) is int and r.get("event") == "schedule"
                and r.get("head_branch") == "main" and r.get("created_at")
                and r.get("path", "").split("@", 1)[0] == ".github/workflows/completed-market-watchdog.yml"
                and start <= timestamp(r["created_at"]) <= now}
    return current_id in sorted(matching, key=lambda i: (matching[i], i))[:CAP]


def attestation(root, site, module, target, archive_check=None, verifier=verify):
    if module == "00631l":
        try:
            # The independent public data branch is not a Pages asset.
            sha = subprocess.check_output(["gh", "api", "repos/wl03049329-blip/-hs-invest/branches/data/00631l-open-close",
                                           "--jq", ".commit.sha"], text=True, timeout=15).strip()
            if archive_check is None:
                archive_check = lambda: subprocess.check_output(
                    ["node", "scripts/audit_twse_close_capture.cjs", "--00631l-health", target],
                    text=True, timeout=50)
            evidence = json.loads(archive_check())
            second = subprocess.check_output(["gh", "api", "repos/wl03049329-blip/-hs-invest/branches/data/00631l-open-close",
                                              "--jq", ".commit.sha"], text=True, timeout=15).strip()
            if (evidence.get("status") == "CURRENT" and evidence.get("date") == target
                    and len(sha) == 40 and all(ch in "0123456789abcdef" for ch in sha) and sha == second):
                return {"status": "PUBLISHED_VERIFIED", "data_commit": sha, "destination": "data/00631l-open-close"}
            return {"status": "UNVERIFIED"}
        except (ValueError, subprocess.SubprocessError):
            return {"status": "UNVERIFIED"}
    scope = {"portfolio-twse": "TWSE", "portfolio-tpex": "TPEx"}.get(module, module)
    data_path = {**HOME, "final": "finalized-core-score-snapshots-v1.json", "daily": "data/radar-history/status-v1.json",
                 "futures": "futures-position.json", "TWSE": "market-quotes.json", "TPEx": "market-quotes.json"}[scope]
    try:
        payload = json.loads((Path(root) / data_path).read_text(encoding="utf-8"))
        if not target_matches(scope, target, {data_path: payload}):
            existing = (payload.get("trade_date") if scope in HOME else
                        payload.get("data_date") if scope == "futures" else
                        payload.get("expected_completed_bar") if scope == "daily" else
                        payload.get("official_close_cache", {}).get("official_source_dates", {}).get(scope)
                        if scope in {"TWSE", "TPEx"} else
                        (payload.get("snapshots") or [{}])[-1].get("date"))
            return {"status": "UNVERIFIED", "observed_date": existing}
        commit = subprocess.check_output(["git", "log", "-1", "--format=%H", "--", data_path],
                                         cwd=root, text=True, timeout=10).strip()
        # The public receipt can precede visibility in the successful Runs index.
        # Repeat the entire read-only proof once, never a producer or deploy.
        ok = verifier(root, site, attempts=2, delay=5, verify_final=scope == "final", verify_quotes=scope in {"TWSE", "TPEx"},
                      scope=scope, target=target, data_commit=commit)
        return {"status": "PUBLISHED_VERIFIED" if ok else "COMMITTED_NOT_PUBLISHED", "data_commit": commit}
    except (ValueError, KeyError, OSError, subprocess.SubprocessError):
        return {"status": "UNVERIFIED"}
