"""Dedicated short task only. No PAT fallback, persistent token, or LIVE credentials."""
import base64
import datetime as dt
import json
import os
import time
import urllib.request

from scripts.completed_market_wake import NoRedirect, REPO, ZONE, ticket, wake


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


def jwt(client_id, key_bytes):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    key = serialization.load_pem_private_key(key_bytes, password=None)
    if not isinstance(key, rsa.RSAPrivateKey) or key.key_size < 2048:
        raise ValueError("RSA_REQUIRED")
    now = int(time.time())
    claims = {"iat": now - 60, "exp": now + 300, "iss": client_id}
    message = encode(b'{"alg":"RS256","typ":"JWT"}') + b"." + encode(json.dumps(claims).encode())
    return (message + b"." + encode(key.sign(message, padding.PKCS1v15(), hashes.SHA256()))).decode()


def api(send, auth, path, method="GET", payload=None):
    req = urllib.request.Request("https://api.github.com" + path, method=method,
        data=json.dumps(payload).encode() if payload else None,
        headers={"Authorization": "Bearer " + auth, "Content-Type": "application/json",
                 "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10"})
    with send(req, timeout=12) as response:
        if response.status != {"GET": 200, "POST": 201, "DELETE": 204}[method]:
            raise ValueError("API_FAILED")
        return json.load(response) if method != "DELETE" else None


def scoped(perms):
    return perms == {"actions":"write", "metadata":"read"} or perms == {"actions":"write"}


def execute(env, send, clock, sign=jwt):
    slot = ticket(clock())
    if not slot or env.get("HS_EOD_ENABLED") != "1":
        return "DISABLED_OR_OUTSIDE_WINDOW"
    installation = int(env["HS_EOD_INSTALLATION_ID"])
    repo_id = int(env["HS_EOD_REPOSITORY_ID"])
    app = sign(env["HS_EOD_CLIENT_ID"], env["HS_EOD_APP_PEM"].encode())
    path = f"/app/installations/{installation}"
    info = api(send, app, path)
    if (info["id"] != installation or info["account"]["login"] != REPO.split("/")[0]
            or info["repository_selection"] != "selected" or not scoped(info["permissions"])):
        return "INSTALLATION_SCOPE_REJECTED"
    grant = api(send, app, path + "/access_tokens", "POST",
                {"repository_ids":[repo_id], "permissions":{"actions":"write"}})
    token = grant["token"]
    try:
        ttl = dt.datetime.fromisoformat(grant["expires_at"].replace("Z", "+00:00")) - clock()
        if not (token.startswith("ghs_") and scoped(grant["permissions"])
                and dt.timedelta(seconds=30) < ttl <= dt.timedelta(hours=1)):
            return "TOKEN_REJECTED"
        listing = api(send, token, "/installation/repositories")
        if listing["total_count"] != 1 or len(listing["repositories"]) != 1:
            return "REPOSITORY_REJECTED"
        repo = listing["repositories"][0]
        if repo["id"] != repo_id or repo["full_name"] != REPO:
            return "REPOSITORY_REJECTED"
        now = clock()
        if ticket(now) != slot:
            return "WINDOW_EXPIRED"
        return wake(now, {"HS_EOD_ENABLED":"1", "HS_EOD_INSTALLATION_TOKEN":token}, send)
    finally:
        api(send, token, "/installation/token", "DELETE")


if __name__ == "__main__":
    try:
        result = execute(os.environ, urllib.request.build_opener(NoRedirect).open,
                         lambda: dt.datetime.now(ZONE))
    except Exception:
        result = "EOD_TOKEN_OR_DISPATCH_UNKNOWN_DO_NOT_RETRY"
    print(result)
    raise SystemExit(0 if result in ("REQUESTED", "DISABLED_OR_OUTSIDE_WINDOW") else 1)
