"""Read and independently verify only the pinned HS reference Git objects."""
import hashlib
import json
import re
import subprocess
import sys

root, pin = sys.argv[1:3]
symbols = ("0050", "00757", "00830", "00935")

def check(condition, code):
    if not condition:
        raise ValueError(code)

def git(*args):
    return subprocess.check_output(
        ["git", "--no-replace-objects", "-C", root, *args], stderr=subprocess.DEVNULL)

def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     ensure_ascii=False, allow_nan=False).encode()).hexdigest()

def load(file):
    spec = f"{pin}:{file}"
    raw = git("cat-file", "blob", spec)
    blob = git("rev-parse", "--verify", spec).decode().strip()
    check(hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest() == blob,
          "PIN_BLOB_MISMATCH")
    value = json.loads(raw)
    content = {k: v for k, v in value.items() if k != "content_sha256"}
    check(digest(content) == value.get("content_sha256"), "PIN_CONTENT_DIGEST_MISMATCH")
    return value, {"path": file, "git_blob": blob, "bytes_sha256": hashlib.sha256(raw).hexdigest(),
                   "canonical_sha256": value["content_sha256"]}

try:
    check(re.fullmatch(r"[0-9a-f]{40}", pin) and git("cat-file", "-t", pin).strip() == b"commit",
          "PIN_COMMIT_INVALID")
    status, status_evidence = load("data/radar-history/status-v1.json")
    archives = {}
    for s in symbols:
        a, e = load(f"data/radar-history/twse/{s}.json")
        check(a.get("verified") is True and a.get("symbol") == s and
              a.get("price_type") == "RAW_UNADJUSTED" and a.get("volume_unit") == "SHARES" and
              a["content_sha256"] == status["symbols"][s]["archive_sha256"], "PIN_ARCHIVE_CONTRACT")
        archives[s] = {"f": e["path"], "a": a, "evidence": e}
    print(json.dumps({"commit": pin, "status_evidence": status_evidence, "archives": archives}, ensure_ascii=True))
except (ValueError, OSError, subprocess.CalledProcessError, KeyError) as exc:
    print(f"PIN_INPUT_REJECTED:{type(exc).__name__}:{exc}", file=sys.stderr)
    sys.exit(1)
