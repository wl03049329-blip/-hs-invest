"""Opt-in wake-up only. No market data, refresh endpoint, secrets in inputs or retries."""
import datetime as dt
import json
import os
import re
import subprocess
import urllib.request

ZONE = dt.timezone(dt.timedelta(hours=8))
REPO = "wl03049329-blip/-hs-invest"
FILE = "completed-market-watchdog.yml"
PATH = ".github/workflows/" + FILE
PREFIX = "HS EOD wake "


def ticket(now):
    t = now.astimezone(ZONE)
    if t.weekday() >= 5 or t.hour not in (18, 20) or t.minute < 50:
        return None
    return t.strftime("%Y-%m-%dT%H:50+08:00")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def wake(now, env, send):
    slot = ticket(now)
    if not slot or env.get("HS_EOD_ENABLED") != "1":
        return "DISABLED_OR_OUTSIDE_WINDOW"
    token = env.get("HS_EOD_INSTALLATION_TOKEN", "")
    if not token.startswith("ghs_"):
        return "NO_INSTALLATION_TOKEN"
    body = {"ref": "main", "inputs": {"target_date": slot[:10], "eod_slot": slot}}
    request = urllib.request.Request(
        f"https://api.github.com/repos/{REPO}/actions/workflows/{FILE}/dispatches",
        data=json.dumps(body).encode(), headers={"Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json", "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10"})
    try:
        with send(request, timeout=12) as response:
            if response.status in (200, 204):
                return "REQUESTED"
    except OSError:
        pass  # Ambiguous POST: never retry on the same invocation.
    return "DISPATCH_UNVERIFIED"


def enabled(env):
    return bool(re.fullmatch(r"[1-9][0-9]*", env.get("HS_EOD_BOT_ID", "")))


def external(env, now, target):
    slot = env.get("HS_EOD_SLOT")
    return bool(slot and enabled(env) and env.get("HS_COMPLETED_AUDIT_TRIGGER") == "workflow_dispatch"
                and env.get("GITHUB_ACTOR_ID") == env["HS_EOD_BOT_ID"]
                and env.get("GITHUB_REPOSITORY") == REPO and env.get("GITHUB_REF") == "refs/heads/main"
                and env.get("GITHUB_RUN_ATTEMPT") == "1" and slot == ticket(now)
                and env.get("HS_REQUESTED_TARGET") == target == slot[:10]
                and not env.get("HS_COMPLETED_PRODUCER_RESULT"))


def jobs(run):
    rid, attempt = run["id"], run["run_attempt"]
    if type(rid) is not int or type(attempt) is not int or min(rid, attempt) < 1:
        raise ValueError("INVALID_RUN")
    page = json.loads(subprocess.check_output(["gh", "api",
        f"repos/{REPO}/actions/runs/{rid}/attempts/{attempt}/jobs?per_page=100"],
        text=True, timeout=12))
    if len(page["jobs"]) != page["total_count"] or any(
            j["run_id"] != rid or j["head_sha"] != run["head_sha"] for j in page["jobs"]):
        raise ValueError("JOB_IDENTITY_OR_COVERAGE")
    return page["jobs"]


def reservation(run, read):
    """Only attempt-one GitHub evidence can release a reservation."""
    if run.get("status") != "completed" or run.get("run_attempt") != 1:
        return "reserved"
    records = read(run)
    if not records and run.get("conclusion") == "cancelled":
        return "unused"  # superseded while waiting for workflow concurrency
    audits = [j for j in records if j["name"] == "audit"]
    if len(audits) != 1:
        return "reserved"
    steps = audits[0].get("steps") or []
    if any(s["name"] == "EOD reservation spent" and s.get("conclusion") == "success" for s in steps):
        return "spent"
    if any(s["name"] == "EOD reservation unused" and s.get("conclusion") == "success" for s in steps):
        return "unused"
    if any(s["name"] == "Verify public source dates and request bounded existing recovery"
           and s.get("conclusion") == "skipped" for s in steps):
        return "unused"
    return "reserved"  # cancellation during POST, lost response or missing checkpoint


def shared_budget(runs, current, target, now, env, *, read_jobs=None):
    """Serialized Watchdog uses persisted Actions runs as reservations, not runner files."""
    from scripts.completed_market_recovery import CAP, COOLDOWN, timestamp
    start = dt.datetime.fromisoformat(target + "T18:47:00+08:00")
    if not start <= now < start + dt.timedelta(hours=16):
        return False
    candidates, prior, slots = {}, {}, {}
    for r in runs:
        if r.get("head_branch") != "main" or r.get("path", "").split("@")[0] != PATH:
            continue
        when = timestamp(r["created_at"])
        if not start <= when <= now:
            continue
        if r["event"] == "workflow_dispatch":
            slot = ticket(when)
            if not (slot and slot[:10] == target and r.get("display_title") == PREFIX + slot
                    and str((r.get("actor") or {}).get("id")) == env["HS_EOD_BOT_ID"]):
                continue
            slots[r["id"]] = slot
        elif r["event"] != "schedule":
            continue
        if r["id"] == current:
            if r["event"] != env["HS_COMPLETED_AUDIT_TRIGGER"] or r.get("run_attempt") != 1:
                return False
            if r["event"] == "workflow_dispatch" and not external(env, now, target):
                return False
        candidates[r["id"]] = when
        prior[r["id"]] = r
    if current not in candidates:
        return False
    if read_jobs is None:
        read_jobs = lambda r: reservation(r, jobs)
    # Use actual prior reservations, not a hypothetical replay of the cron order.
    used = held = 0
    for rid, when in candidates.items():
        if rid == current:
            continue
        if current in slots and slots.get(rid) == slots[current] and (when, rid) < (candidates[current], current):
            return False
        r = prior[rid]
        if r.get("status") in ("queued", "pending", "waiting", "requested") and rid > current:
            continue  # cannot yet execute under the same workflow concurrency lock
        state = read_jobs(r)
        if state == "unused":
            continue
        if state == "spent":
            used += 1
        else:
            held += 1
        if used + held >= CAP or now - max(when, timestamp(r.get("updated_at") or r["created_at"])) < COOLDOWN:
            return False
    return True
