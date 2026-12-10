"""Publish only coordinated homepage artifacts and attest the public site."""
import json
import os
from pathlib import Path
import subprocess

from .home_market_cycle import BASE_URL, FILES, HEALTH, stamp
from .verify_stable_pages import verify
from .wait_for_portfolio_pages import WORKFLOW, dispatch, github_api, wait


def git(*args):
    # Porcelain's first two columns include meaningful leading whitespace.
    return subprocess.check_output(("git", *args), text=True).rstrip("\r\n")


def pending_dispatch(api, commit):
    candidates = api(f"workflows/{WORKFLOW}/runs?branch=main&event=workflow_dispatch&head_sha={commit}&per_page=10")
    for run in candidates["workflow_runs"]:
        if (run.get("head_sha") == commit and run.get("event") == "workflow_dispatch" and
            run.get("status") in ("queued", "requested", "waiting", "pending", "in_progress") and
                type(run.get("id")) is int and run["id"] > 0):
            return run["id"]
    return None


def read_deployed_step(api, run_id):
    if not str(run_id or "").isdigit():
        return None
    try:
        jobs = api(f"runs/{run_id}/jobs?per_page=100")["jobs"]
        steps = [step for job in jobs if job.get("name") == "deploy" and job.get("conclusion") == "success"
                 for step in job.get("steps", []) if step.get("name") == "Deploy verified artifact" and
                 step.get("conclusion") == "success" and step.get("completed_at")]
        return steps[0]["completed_at"] if len(steps) == 1 else None
    except (OSError, ValueError, TypeError, KeyError):
        # Timing evidence is optional; the exact public JSON proof is not.
        return None


def publish(report, check=verify):
    owned = {*(p for p, _ in FILES.values()), HEALTH}
    changed = set(git("status", "--porcelain", "--untracked-files=all").splitlines())
    paths = {line[3:] for line in changed}
    if not paths <= owned:
        raise ValueError("UNEXPECTED_HOME_CYCLE_WRITE")
    if paths:
        # Never rebase stale generated files over another producer. A failed
        # fast-forward leaves the public site untouched; the next tick retries.
        git("add", "--", *sorted(paths))
        git("-c", "user.name=github-actions[bot]",
            "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
            "commit", "-m", "Publish verified home market cycle")
        git("push", "origin", "HEAD:refs/heads/main")
    report["candidate_commit"] = git("rev-parse", "HEAD")
    report["changes"] = sorted(paths)
    receipt = {}
    if not check(Path.cwd(), BASE_URL, attempts=1, verify_home=True, matched_receipt=receipt):
        repo = os.environ["GITHUB_REPOSITORY"]
        api = github_api(repo, os.environ["GH_TOKEN"])
        existing = pending_dispatch(api, report["candidate_commit"])
        run_id = existing or dispatch(api)
        report["pages_dispatch_id"] = run_id
        report["pages_dispatch_reused"] = bool(existing)
        wait(api, repo, run_id)
        if not check(Path.cwd(), BASE_URL, attempts=6, verify_home=True, matched_receipt=receipt):
            raise ValueError("PUBLIC_HOME_DATA_NOT_VERIFIED")
    report["public_verified_at"] = stamp()
    report["public_deployment_commit"] = receipt.get("deployment_commit")
    report["public_pages_run_id"] = receipt.get("run_id")
    token, repo = os.getenv("GH_TOKEN"), os.getenv("GITHUB_REPOSITORY")
    report["pages_deploy_step_completed_at"] = (read_deployed_step(github_api(repo, token), receipt.get("run_id"))
                                                if token and repo else None)
    incomplete = [name for name, row in report.get("feeds", {}).items()
                  if row.get("status") in {"UPDATE_ERROR", "DELAYED"}]
    report["incomplete_feeds"] = incomplete
    report["outcome"] = "PUBLIC_VERIFIED_WITH_GAPS" if incomplete else "PUBLIC_BYTES_VERIFIED"


def main():
    report_path = Path(os.environ["HS_HOME_AUDIT"])
    report = json.loads(report_path.read_text(encoding="utf-8"))
    try:
        publish(report)
    except Exception as error:
        report["outcome"] = "PUBLICATION_UNVERIFIED"
        report["error_class"] = type(error).__name__
        raise
    finally:
        report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
