"""Two independent dead-man's checks (clock ingress and verified market data)."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import urllib.request

from .home_market_cycle import trigger

CHECK_URL = re.compile(r"https://hc-ping\.com/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def validate(url):
    if not CHECK_URL.fullmatch(url or ""):
        raise ValueError("HEARTBEAT_SECRET_NOT_CONFIGURED")


def ping(url, opener=None):
    validate(url)
    request = urllib.request.Request(url, data=b"", method="POST", headers={"User-Agent": "HS-Home-Market/1.0"})
    try:
        with (opener or urllib.request.build_opener(NoRedirect()).open)(request, timeout=8) as response:
            if response.status != 200:
                raise RuntimeError("HEARTBEAT_NOT_ACCEPTED")
    except Exception:
        # Errors must never include the secret URL or response body.
        raise RuntimeError("HEARTBEAT_SEND_FAILED") from None


def public_success(report, event, run):
    return bool(report.get("schema") == "HS_HOME_MARKET_AUDIT_V1" and report.get("run") == run and
                report.get("event") == event and report.get("public_verified_at") and
                report.get("outcome") == "PUBLIC_BYTES_VERIFIED" and not report.get("incomplete_feeds"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=["validate", "schedule", "public"])
    phase = parser.parse_args().phase
    try:
        if phase == "validate":
            schedule_url = os.getenv("HS_HOME_SCHEDULE_HEARTBEAT")
            data_url = os.getenv("HS_HOME_DATA_HEARTBEAT")
            validate(schedule_url)
            validate(data_url)
            if schedule_url.casefold() == data_url.casefold():
                raise ValueError("HEARTBEATS_MUST_BE_DISTINCT")
            return 0
        name = os.environ["GITHUB_EVENT_NAME"]
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
        trigger(event, name, datetime.now(timezone.utc))
        if phase == "schedule":
            ping(os.getenv("HS_HOME_SCHEDULE_HEARTBEAT"))
        else:
            report = json.loads(Path(os.environ["HS_HOME_AUDIT"]).read_text(encoding="utf-8"))
            if not public_success(report, name, os.environ["GITHUB_RUN_ID"]):
                print("DATA_HEARTBEAT_WITHHELD")
                return 0
            ping(os.getenv("HS_HOME_DATA_HEARTBEAT"))
    except (OSError, KeyError, ValueError, RuntimeError) as error:
        print(f"HOME_MONITOR_ERROR phase={phase} kind={type(error).__name__}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
