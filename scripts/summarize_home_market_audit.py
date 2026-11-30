"""Reduce retained scheduled receipts to first-observed/public-verified timings."""
import argparse
import json
from pathlib import Path

from .home_market_cycle import instant


def summarize(receipts):
    sessions = {}
    for doc in sorted(receipts, key=lambda r: r.get("event_received_at", "")):
        role = doc.get("role")
        allowed = {"repository_dispatch": ("RAILWAY_PRIMARY", "CLOUDFLARE_PRIMARY"),
                   "schedule": ("GITHUB_BACKUP",)}.get(doc.get("event"), ())
        if doc.get("schema") != "HS_HOME_MARKET_AUDIT_V1" or role not in allowed:
            continue
        for feed, row in doc.get("feeds", {}).items():
            if row.get("closed_today") or not row.get("target"):
                continue
            key = f"{row['target']}:{feed}"
            item = sessions.setdefault(key, {"runs": 0, "first_observed_at": None, "public_verified_at": None})
            item["runs"] += 1
            observed = row.get("first_observed_at")
            if observed and (not item["first_observed_at"] or instant(observed) < instant(item["first_observed_at"])):
                item.update(first_observed_at=observed, planned_at=doc.get("planned_at"),
                            run_created_at=doc.get("run_created_at"), clock_at=doc.get("clock_at"),
                            started_at=doc.get("event_received_at"), collected_at=row.get("capture_finished_at"),
                            official_source_fallback=row.get("official_source_fallback"))
            if row.get("status") == "CURRENT" and doc.get("public_verified_at") and not item["public_verified_at"]:
                item.update(public_verified_at=doc["public_verified_at"], role=role,
                            backup_used=role == "GITHUB_BACKUP", first_public_run=doc.get("run"),
                            official_published_at=row.get("official_published_at"),
                            pages_deploy_step_completed_at=doc.get("pages_deploy_step_completed_at"),
                            public_pages_run_id=doc.get("public_pages_run_id"))
    for item in sessions.values():
        a, b = item["first_observed_at"], item["public_verified_at"]
        seconds = int((instant(b) - instant(a)).total_seconds()) if a and b else None
        item["observed_to_verified_seconds"] = seconds if seconds is not None and seconds >= 0 else None
    return sessions


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("receipts", type=Path, nargs="+")
    args = parser.parse_args()
    print(json.dumps(summarize([json.loads(path.read_text(encoding="utf-8")) for path in args.receipts]), indent=2))


if __name__ == "__main__":
    main()
