"""Isolated homepage collection and audit; never changes financial producers."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo

from .home_market_clock import EVENT
from .update_cnn_fear_greed import NYSE_HOLIDAYS, NYSE_EARLY_CLOSES
from .update_futures_position import TAIFEX_CALENDAR_YEARS, TAIWAN_MARKET_HOLIDAYS, TAIPEI, expected_trading_date

UTC = timezone.utc
BASE_URL = "https://wl03049329-blip.github.io/-hs-invest/"
HEALTH = "home-market-health.json"
FILES = {
    "taiex": ("home-taiex.json", ("node", "scripts/update_home_taiex.cjs")),
    "futures": ("futures-position.json", (sys.executable, "-B", "scripts/update_futures_position.py")),
    "tmf": ("home-tmf-net.json", (sys.executable, "-B", "scripts/update_home_tmf.py")),
    "margin": ("official-margin-balance.json", (sys.executable, "-B", "scripts/update_official_margin_balance.py")),
    "cnn": ("cnn-fear-greed.json", (sys.executable, "-B", "scripts/update_cnn_fear_greed.py")),
}
# Earliest attempts, not claims that providers have published by those times.
WINDOWS = {"taiex": (time(13, 45), time(15)),
           "futures": (time(15, 30), time(16, 30)),
           "tmf": (time(15, 30), time(16, 30)),
           "margin": (time(18), time(22))}


def stamp():
    return datetime.now(UTC).isoformat()


def instant(value):
    d = datetime.fromisoformat(value)
    if d.utcoffset() is None:
        raise ValueError("OFFSET_REQUIRED")
    return d.astimezone(UTC)


def trigger(event, name, now):
    if name == "schedule":
        if event.get("schedule") != "27,57 6-21 * * 1-5":
            raise ValueError("UNKNOWN_BACKUP_CRON")
        return {"role": "GITHUB_BACKUP", "planned_at": None, "clock_at": None}
    if name != "repository_dispatch" or event.get("action") != EVENT:
        raise ValueError("UNKNOWN_TRIGGER")
    p = event.get("client_payload") or {}
    producer = p.get("producer", "RAILWAY_PRIMARY")
    if producer not in ("RAILWAY_PRIMARY", "CLOUDFLARE_PRIMARY"):
        raise ValueError("UNKNOWN_PRIMARY_CLOCK")
    slot, sent = (instant(p[k]) for k in ("slot", "triggered_at"))
    if (slot.minute not in (12, 42) or slot.second or slot.microsecond or
            not 6 <= slot.hour <= 21 or slot.weekday() >= 5 or
            not slot <= sent <= slot + timedelta(minutes=15) or
            not now - timedelta(hours=18) <= sent <= now + timedelta(seconds=30)):
        raise ValueError("INVALID_PRIMARY_SLOT")
    return {"role": producer, "planned_at": slot.isoformat(), "clock_at": sent.isoformat()}


def backup_audit_slot(created_at):
    """Nearest cron match is an estimate; never use it to choose source dates."""
    value = created_at.astimezone(UTC).replace(second=0, microsecond=0)
    for offset in range(7 * 24 * 60):
        point = value - timedelta(minutes=offset)
        if point.weekday() < 5 and 6 <= point.hour <= 21 and point.minute in (27, 57):
            return point.isoformat()
    raise ValueError("BACKUP_SLOT_NOT_FOUND")


def taiwan_days(now, calendar):
    today = now.astimezone(TAIPEI).date()
    completed = date.fromisoformat(calendar["expected_completed_bar"])
    upcoming = date.fromisoformat(calendar["next_expected_trading_day"]) if calendar.get("next_expected_trading_day") else None
    if (calendar.get("schema_version") != 1 or completed > today or
            upcoming is not None and upcoming <= completed):
        raise ValueError("CALENDAR_NOT_VERIFIED")
    return today, completed, upcoming


def plan(now, calendar):
    local = now.astimezone(TAIPEI)
    rows = {}
    try:
        today, completed, upcoming = taiwan_days(now, calendar)
    except (TypeError, ValueError, KeyError):
        today = local.date()
        completed = upcoming = None
    for feed, (start, deadline) in WINDOWS.items():
        if feed in ("futures", "tmf") and today.year in TAIFEX_CALENDAR_YEARS:
            # Futures have their own reviewed exchange calendar. A stock-
            # market calendar outage must not stall a valid futures report.
            target = expected_trading_date(now)
            closed = today.weekday() >= 5 or today.isoformat() in TAIWAN_MARKET_HOLIDAYS
            display = target if closed or local.time() < time(9) else today.isoformat()
            rows[feed] = {"target": target, "display_target": display, "closed_today": closed,
                          "deadline": datetime.combine(date.fromisoformat(display), deadline, TAIPEI).astimezone(UTC).isoformat(),
                          "fetch": today - date.fromisoformat(target) <= timedelta(days=4)}
            continue
        if completed is None or feed in ("futures", "tmf"):
            rows[feed] = {"target": None, "display_target": None, "deadline": now.isoformat(),
                          "closed_today": False, "fetch": False, "calendar_error": "CALENDAR_NOT_VERIFIED"}
            continue
        # Official observed/reviewed calendar only; no inferred weekday holiday
        # certificate. The prior verified session remains available after midnight.
        scheduled_today = today in (completed, upcoming) and today.weekday() < 5
        target = today if scheduled_today and local.time() >= start else completed
        is_closed = not scheduled_today and (today.weekday() >= 5 or upcoming is not None and completed < today < upcoming)
        calendar_uncertain = not is_closed and not scheduled_today and local.time() >= time(9)
        display = today if scheduled_today and local.time() >= time(9) else target
        rows[feed] = {"target": target.isoformat(),
                      "display_target": display.isoformat(),
                      "deadline": datetime.combine(display, deadline, TAIPEI).astimezone(UTC).isoformat(),
                      "closed_today": bool(is_closed), "fetch": bool(target == today or today - target <= timedelta(days=4)),
                      "calendar_error": "CALENDAR_NOT_VERIFIED" if calendar_uncertain else None}
    us = now.astimezone(ZoneInfo("America/New_York"))
    d = us.date()
    if d.year not in NYSE_HOLIDAYS:
        rows["cnn"] = {"target": None, "deadline": now.isoformat(), "closed_today": False,
                       "fetch": False, "calendar_error": "NYSE_CALENDAR_NOT_VERIFIED"}
        return rows
    closed = d.weekday() >= 5 or d.isoformat()[5:] in NYSE_HOLIDAYS[d.year].split()
    close = datetime.combine(d, time(13 if d.isoformat() in NYSE_EARLY_CLOSES else 16), us.tzinfo)
    rows["cnn"] = {"target": d.isoformat(),
                   "deadline": datetime.combine(d, time(10), us.tzinfo).astimezone(UTC).isoformat(),
                   "closed_today": closed,
                   "fetch": not closed and time(9, 30) <= us.time() and us <= close + timedelta(minutes=90)}
    return rows


def current_date(feed, payload):
    if feed == "margin":
        return (payload.get("twse") or [{}])[-1].get("date")
    if feed == "cnn":
        return instant(payload["source_updated_at"]).astimezone(ZoneInfo("America/New_York")).date().isoformat()
    return payload.get("trade_date" if feed in ("taiex", "tmf") else "data_date")


def classify(spec, observed, error, now, public_ok=False):
    if error:
        return "UPDATE_ERROR"
    if spec["closed_today"]:
        return "MARKET_CLOSED"
    if observed and observed == spec.get("display_target", spec["target"]) and public_ok:
        return "CURRENT"
    return "DELAYED" if now >= instant(spec["deadline"]) else "WAITING_OFFICIAL"


def collect(feed, spec, now):
    path, command = FILES[feed]
    file = Path(path)
    before = file.read_bytes()
    old = json.loads(before)
    old_day = current_date(feed, old)
    row = {"path": path, **spec, "established": old_day, "started_at": stamp()}
    try:
        if spec.get("calendar_error"):
            raise ValueError(spec["calendar_error"])
        fresh_cnn = (feed == "cnn" and old_day == spec["target"] and
                     timedelta(0) <= now - instant(old["source_updated_at"]) < timedelta(minutes=24))
        if not spec["fetch"] or (feed != "cnn" and old_day == spec["target"]) or fresh_cnn:
            row.update(checked_date=old_day, changed=False, outcome="REUSE_VERIFIED")
            if feed == "cnn":
                row["source_updated_at"] = old["source_updated_at"]
            return row
        run = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             timeout=220, encoding="utf-8", errors="replace", env={**os.environ, "PYTHONUTF8": "1"})
        if run.returncode or any(s in run.stdout for s in ("SOURCE_CONFLICT", "CNN_FETCH_FAILED", "OLDER_SOURCE_REJECTED")):
            raise ValueError("UPSTREAM_REJECTED")
        candidate = file.read_bytes()
        new = json.loads(candidate)
        observed = current_date(feed, new)
        if observed and old_day and observed < old_day:
            raise ValueError("OLDER_SOURCE_DATE")
        if candidate != before and observed != spec["target"]:
            raise ValueError("SOURCE_DATE_NOT_TARGET")
        if candidate != before and feed == "cnn" and instant(new["source_updated_at"]) < instant(old["source_updated_at"]):
            raise ValueError("OLDER_CNN_STAMP")
        row.update(checked_date=observed, changed=candidate != before,
                   first_observed_at=stamp() if observed == spec["target"] and candidate != before else None,
                   provider=new.get("source") or new.get("source_status", {}).get("source_provider"),
                   source_updated_at=new.get("source_updated_at"),
                   official_source_fallback=("TWSE_MARGIN_TRANSPORT_FALLBACK" in run.stdout or
                                             "SOURCE_FALLBACK expected_date=" in run.stdout),
                   upstream_outcome="SOURCE_NOT_READY" if observed != spec["target"] else "VERIFIED_CANDIDATE")
        return row
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        file.write_bytes(before)
        row.update(error=str(error) if type(error) is ValueError and str(error).isupper() else type(error).__name__,
                   checked_date=old_day, changed=False)
        return row
    finally:
        row["capture_finished_at"] = stamp()


def collect_all(specs, now, collector=collect):
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {name: pool.submit(collector, name, spec, now) for name, spec in specs.items()}
        reports = {}
        for name, work in futures.items():
            try:
                reports[name] = work.result()
            except Exception as error:
                reports[name] = {"path": FILES[name][0], **specs[name], "changed": False,
                                 "error": type(error).__name__}
    return reports


def main():
    # The repository event is only a clock signal; no paths or data from it.
    now = datetime.now(UTC)
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    clock = trigger(event, os.environ["GITHUB_EVENT_NAME"], now)
    try:
        run = json.loads(subprocess.check_output(
            ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"],
            text=True, timeout=12))
        clock["run_created_at"] = run["created_at"]
        if clock["role"] == "GITHUB_BACKUP":
            clock["planned_at"] = backup_audit_slot(instant(run["created_at"]))
            clock["planned_time_basis"] = "INFERRED_NEAREST_CRON_NOT_PROVIDER_TIMESTAMP"
        else:
            clock["planned_time_basis"] = "AUTHENTICATED_PRIMARY_CLOCK_PAYLOAD"
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        clock["run_created_at"] = None
    try:
        calendar = json.loads(Path("data/radar-history/status-v1.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        calendar = {}
    rows = collect_all(plan(now, calendar), now)
    for name, row in rows.items():
        # These feeds expose data dates and sometimes observation stamps,
        # not a verified official release instant. Do not infer one.
        row["official_published_at"] = None
        observed = row.get("checked_date")
        if name == "cnn" and row.get("fetch") and row.get("source_updated_at"):
            age = now - instant(row["source_updated_at"])
            if age < -timedelta(minutes=5) or age > timedelta(minutes=45):
                observed = None
        row["status"] = classify(row, observed, row.get("error"), now, public_ok=True)
    # Write semantic transitions, not a new timestamp/tick on every deploy.
    health = {"schema": "HS_HOME_MARKET_HEALTH_V1",
              "local_date": now.astimezone(TAIPEI).date().isoformat(),
              "feeds": {k: {p: v.get(p) for p in ("display_target", "target", "checked_date", "status", "deadline")}
                        for k, v in rows.items()}}
    Path(HEALTH).write_text(json.dumps(health, indent=2) + "\n", encoding="utf-8")
    report = {"schema": "HS_HOME_MARKET_AUDIT_V1", "run": os.environ["GITHUB_RUN_ID"],
              "event": os.environ["GITHUB_EVENT_NAME"],
              "event_received_at": now.isoformat(), **clock, "feeds": rows}
    Path(os.environ["HS_HOME_AUDIT"]).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
