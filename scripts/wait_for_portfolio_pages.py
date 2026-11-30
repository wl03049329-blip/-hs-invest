"""Dispatch only Stable Pages and wait for its exact run (not the Jobs API)."""
import argparse
import json
import os
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

WORKFLOW = "hs-stable-pages.yml"
TRANSIENT = frozenset({404, 408, 429, 500, 502, 503, 504})


def github_api(repo, token):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not token:
        raise ValueError("PAGES_API_CONFIGURATION_INVALID")

    def request(path, payload=None):
        req = Request("https://api.github.com/repos/" + repo + "/actions/" + path,
                      data=json.dumps(payload).encode() if payload is not None else None,
                      headers={"Authorization": "Bearer " + token, "User-Agent": "HS-Portfolio-Pages",
                               "Accept": "application/vnd.github+json", "Content-Type": "application/json",
                               "X-GitHub-Api-Version": "2026-03-10"})
        with urlopen(req, timeout=15) as response:
            return json.load(response)
    return request


def dispatch(request):
    # A transport failure may occur after the POST was accepted. Do not submit
    # a second POST or pick an unrelated "latest" run to guess the outcome.
    run_id = request(f"workflows/{WORKFLOW}/dispatches", {"ref": "main"}).get("workflow_run_id")
    if type(run_id) is not int or run_id <= 0:
        raise ValueError("PAGES_DISPATCH_RUN_ID_MISSING")
    return run_id


def wait(request, repo, run_id, timeout=480, clock=time.monotonic, sleep=time.sleep):
    if type(run_id) is not int or run_id <= 0:
        raise ValueError("PAGES_RUN_ID_INVALID")
    deadline = clock() + timeout
    while clock() < deadline:
        interval = 5
        try:
            run = request(f"runs/{run_id}")
        except HTTPError as exc:
            if exc.code not in TRANSIENT:
                raise
            print(f"PAGES_STATUS_RETRY run={run_id} http={exc.code}", flush=True)
            retry_after = (exc.headers.get("Retry-After") or "") if exc.headers else ""
            if retry_after.isascii() and retry_after.isdigit():
                interval = max(interval, int(retry_after))
        except (TimeoutError, ConnectionError, URLError) as exc:
            cause = exc.reason if isinstance(exc, URLError) else exc
            if not isinstance(cause, (TimeoutError, ConnectionError)):
                raise
            print(f"PAGES_STATUS_RETRY run={run_id} transport={type(cause).__name__}", flush=True)
        else:
            if (run.get("id") != run_id or run.get("head_branch") != "main"
                    or run.get("event") != "workflow_dispatch" or run.get("path") != f".github/workflows/{WORKFLOW}"
                    or (run.get("repository") or {}).get("full_name", "").lower() != repo.lower()):
                raise ValueError(f"PAGES_RUN_IDENTITY_MISMATCH:{run_id}")
            if run.get("status") == "completed":
                if run.get("conclusion") != "success":
                    raise ValueError(f"PAGES_RUN_FAILED:{run_id}:{run.get('conclusion')}")
                print(f"PAGES_RUN_SUCCESS:{run_id}", flush=True)
                return
        sleep(max(0, min(interval, deadline - clock())))
    raise TimeoutError(f"PAGES_RUN_WAIT_TIMEOUT:{run_id}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", type=int, help="Only read a known dispatch run; never send a POST")
    args = parser.parse_args()
    repo = os.environ["GITHUB_REPOSITORY"]
    request = github_api(repo, os.environ["GH_TOKEN"])
    wait(request, repo, args.run_id if args.run_id is not None else dispatch(request))


if __name__ == "__main__":
    main()
