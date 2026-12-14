"""Opt-in wake-up only. No market data, refresh endpoint, secrets in inputs or retries."""
import datetime as dt
import json
import os
import re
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
        "Accept": "application/vnd.github+json", "Content-Type": "application/json"})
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


def shared_budget(runs, current, target, now, env):
    """Serialized Watchdog uses persisted Actions runs as reservations, not runner files."""
    from scripts.completed_market_recovery import CAP, COOLDOWN, timestamp
    start = dt.datetime.fromisoformat(target + "T18:47:00+08:00")
    if not start <= now < start + dt.timedelta(hours=16):
        return False
    candidates = {}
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
        elif r["event"] != "schedule":
            continue
        if r["id"] == current:
            if r["event"] != env["HS_COMPLETED_AUDIT_TRIGGER"] or r.get("run_attempt") != 1:
                return False
            if r["event"] == "workflow_dispatch" and not external(env, now, target):
                return False
        candidates[r["id"]] = when
    reserved = []
    for rid in sorted(candidates, key=lambda k: (candidates[k], k)):
        if not reserved or candidates[rid] - candidates[reserved[-1]] >= COOLDOWN:
            reserved.append(rid)
    return current in reserved[:CAP]


if __name__ == "__main__":
    result = wake(dt.datetime.now(ZONE), os.environ, urllib.request.build_opener(NoRedirect).open)
    print(result)
    raise SystemExit(0 if result in ("REQUESTED", "DISABLED_OR_OUTSIDE_WINDOW") else 1)
