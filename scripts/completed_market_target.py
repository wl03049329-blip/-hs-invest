"""Completed-session intent, separate from prices and publication evidence."""
import datetime as dt
import json
import os

from scripts.update_radar_daily import expected_day, TZ

# Candidate input gate, then the module's first watchdog recovery deadline.
# These times do not confer source readiness.
MODULES = {
    "final": ((13, 30), (18, 0)),
    "daily": ((18, 0), (18, 15)),
    "portfolio-twse": ((13, 30), (18, 30)),
    "portfolio-tpex": ((13, 30), (18, 30)),
    "00631l": ((18, 0), (18, 20)),
    "futures": ((15, 30), (16, 30)),
    "taiex": ((13, 30), (18, 0)),
    "tmf": ((15, 30), (18, 0)),
}


def resolve(client, now, module, supplied=None, trigger="local", attempt=1,
            calendar=expected_day):
    gate, deadline = MODULES[module]
    local = now.astimezone(TZ)
    if supplied and dt.date.fromisoformat(supplied).isoformat() != supplied:
        raise ValueError("NON_CANONICAL_TARGET")
    # The radar resolver has two frozen gates. For other modules, clamp its
    # calendar clock to a time that selects no later than their own gate.
    calendar_clock = local if (local.hour, local.minute) >= gate else min(
        local, local.replace(hour=13, minute=29, second=59))
    # Archive recovery may pin the latest completed session (including after
    # midnight), not request arbitrary historical republishing. Its existing
    # append planner still controls any independently evidenced catch-up bars.
    archive_recovery = module == "00631l" and supplied
    if archive_recovery and supplied > (
        local.date() if (local.hour, local.minute) >= gate else local.date()-dt.timedelta(days=1)
    ).isoformat():
        raise ValueError("UNCOMPLETED_DAY_1800_TAIPEI")
    target, _, _ = calendar(client, calendar_clock, None if archive_recovery else supplied,
                            minimum_time=(18, 0) if gate == (18, 0) else (13, 30))
    if supplied and target != supplied:
        raise ValueError("ARCHIVE_TARGET_NOT_LATEST_COMPLETED_SESSION" if archive_recovery else
                         "TARGET_NOT_TRADING_SESSION")
    if type(attempt) is not int or attempt < 1:
        raise ValueError("INVALID_ATTEMPT")
    return {"module": module, "target_trading_date": target,
            "trigger_source": trigger, "attempt": attempt,
            "expected_deadline": dt.datetime.combine(dt.date.fromisoformat(target),
                                                      dt.time(*deadline), TZ).isoformat(),
            "executed_at": local.isoformat()}


def note(intent):
    import sys
    print(json.dumps({"event": "COMPLETED_MARKET_TARGET", **intent}), file=sys.stderr)


def runtime_attempt():
    return int(os.environ.get("HS_RECOVERY_ATTEMPT") or os.environ.get("GITHUB_RUN_ATTEMPT") or "1")
