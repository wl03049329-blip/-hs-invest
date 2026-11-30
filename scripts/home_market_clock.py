"""Independent, exit-after-one-tick Railway clock. Never carries market data."""
from datetime import datetime, timezone
import json
import os
import urllib.request

REPO = "wl03049329-blip/-hs-invest"
EVENT = "hs_home_market_tick_v1"


def dispatch_tick(now, token, send=urllib.request.urlopen):
    now = now.astimezone(timezone.utc)
    # This service is configured at :12/:42 in the documented UTC window.
    minute = 12 if now.minute < 42 else 42
    if now.minute < 12 or now.minute - minute > 14 or now.weekday() >= 5 or not 6 <= now.hour <= 21:
        raise ValueError("CLOCK_OUTSIDE_SCHEDULED_SLOT")
    slot = now.replace(minute=minute, second=0, microsecond=0)
    if not token:
        raise ValueError("CLOCK_CREDENTIAL_MISSING")
    request = urllib.request.Request(
        f"https://api.github.com/repos/{REPO}/dispatches",
        method="POST",
        data=json.dumps({"event_type": EVENT, "client_payload": {
            "slot": slot.isoformat(), "triggered_at": now.isoformat()
        }}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                 "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10"},
    )
    # No ambiguous POST retries. The independent Actions tick is the recovery.
    with send(request, timeout=12) as result:
        if result.status != 204:
            raise RuntimeError("CLOCK_DISPATCH_REJECTED")
    return slot


def main():
    try:
        slot = dispatch_tick(datetime.now(timezone.utc), os.getenv("HS_HOME_CLOCK_TOKEN"))
        print(f"CLOCK_DISPATCH_ACCEPTED slot={slot.isoformat()}")
    except Exception as error:
        # Never print request, headers, provider body, or environment values.
        print(f"CLOCK_FAILED type={type(error).__name__} http={getattr(error, 'code', '')}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
