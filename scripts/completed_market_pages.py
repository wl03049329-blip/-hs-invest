"""One Pages-only POST at most per authorized watchdog. Never call a producer."""
import datetime as dt
import os
import re
import subprocess

from scripts.completed_market_recovery import COOLDOWN, reader, timestamp
from scripts.completed_market_wake import REPO, jobs
from scripts.wait_for_portfolio_pages import WORKFLOW, dispatch, github_api


def classify(runs, head, now, inspect_jobs=jobs):
    if not re.fullmatch('[0-9a-f]{40}', head):
        return "UNVERIFIED"
    matches = []
    for run in runs:
        if (run["head_branch"] != "main" or run["path"].split("@")[0] != ".github/workflows/" + WORKFLOW
                or run["repository"]["full_name"] != REPO):
            return "UNVERIFIED"
        if run["status"] != "completed":
            return "PAGES_IN_PROGRESS"
        if run["head_sha"] == head:
            matches.append(run)
    if not matches:
        return "PAGES_RUN_NOT_OBSERVED"
    latest = max(matches, key=lambda x: (timestamp(x["updated_at"]), x["id"]))
    deploys = [j for j in inspect_jobs(latest) if j["name"] == "deploy"]
    if len(deploys) != 1:
        return "UNVERIFIED"
    job = deploys[0]
    steps = [s for s in job["steps"] if s["name"] == "Deploy verified artifact"]
    if len(steps) != 1:
        return "UNVERIFIED"
    result = (latest["conclusion"], job["conclusion"], steps[0]["conclusion"])
    if result == ("success",)*3:
        # Public bytes or receipt did not verify. Lag is possible, not proven.
        return "PUBLIC_READBACK_PENDING"
    if result != ("failure",)*3:
        return "UNVERIFIED"
    if now - timestamp(latest["updated_at"]) < COOLDOWN:
        return "DEPLOY_FAILED_COOLDOWN"
    return "DEPLOY_FAILED"


def repair(root, data_commit, now, allowed, reserve):
    try:
        local = subprocess.check_output(["git","rev-parse","HEAD"], cwd=root, text=True, timeout=10).strip()
        if not re.fullmatch("[0-9a-f]{40}", data_commit) or subprocess.run(
                ["git","merge-base","--is-ancestor",data_commit,local], cwd=root, timeout=10).returncode:
            return {"status":"UNVERIFIED"}
        since = (now - dt.timedelta(days=2)).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        state = classify(reader(REPO, WORKFLOW, since), local, now)
        if state != "DEPLOY_FAILED":
            return {"status":state}
        head = subprocess.check_output(["gh","api",f"repos/{REPO}/branches/main","--jq",".commit.sha"],
                                       text=True, timeout=12).strip()
        if local != head or not allowed():
            return {"status":state, "action":"WITHHELD"}
        api = github_api(REPO, os.environ["GH_TOKEN"])
        reserve()
        try:
            return {"status":"PAGES_REQUESTED", "run_id":dispatch(api)}
        except (OSError, ValueError, AttributeError, TypeError):
            return {"status":"PAGES_DISPATCH_UNVERIFIED"}
    except (OSError, KeyError, AttributeError, TypeError, ValueError, subprocess.SubprocessError):
        return {"status":"UNVERIFIED"}
