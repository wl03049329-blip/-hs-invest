"""Read-only Pages Actions receipt + original exact public-JSON verification.

No collection, price calculation, ledger writes, approval or dispatch here.
"""
import argparse
import json
import os
import pathlib
import re
import subprocess
import time
from urllib.request import urlopen


HOME = {"taiex": "home-taiex.json", "tmf": "home-tmf-net.json"}


def target_matches(scope, target, payloads):
    if scope in HOME:
        data = payloads[HOME[scope]]
        if not isinstance(data, dict) or data.get("trade_date") != target:
            return False
        # Reuse the actual application contract including provenance and arithmetic.
        return subprocess.run(["node", "-e",
            "const v=require('./home-'+process.argv[1]+'-core.js');"
            "if(!v.valid(JSON.parse(require('node:fs').readFileSync(0,'utf8'))))process.exitCode=1",
            scope], input=json.dumps(data), text=True, timeout=10,
            cwd=pathlib.Path(__file__).resolve().parents[1], check=False).returncode == 0
    if scope == "final":
        snapshots = payloads["finalized-core-score-snapshots-v1.json"]["snapshots"]
        if not snapshots or snapshots[-1].get("date") != target:
            return False
        row = snapshots[-1]
        return (row.get("snapshot_type") == "FINALIZED_CLOSE" and row.get("finalized") is True
                and row.get("source", {}).get("source_date") == target)
    if scope in {"TWSE", "TPEx"}:
        quotes = payloads["market-quotes.json"].get("official_close_cache", {})
        return (quotes.get("official_source_dates", {}).get(scope) == target
                and quotes.get("source_status", {}).get(scope) in {
                    "official_closing_data", "official_closing_data_daily_report"})
    if scope == "futures":
        data = payloads["futures-position.json"]
        return data.get("data_date") == target and data.get("source_status", {}).get("aligned") is True
    status = payloads["data/radar-history/status-v1.json"]
    from scripts.update_radar_daily import SYMBOLS
    return (status.get("expected_completed_bar") == target
            and set(status.get("symbols", {})) == set(SYMBOLS)
            and all(row.get("latest_verified_date") == target and row.get("status") == "CURRENT"
                    for row in status["symbols"].values()))


def ancestry(root, data_commit, deployed):
    # Fetch the exact advertised commit only, without changing the worktree.
    if subprocess.run(["git", "cat-file", "-e", deployed + "^{commit}"], cwd=root,
                      capture_output=True).returncode:
        subprocess.run(["git", "fetch", "--no-tags", "origin", deployed], cwd=root,
                       check=True, capture_output=True, timeout=25)
    return subprocess.run(["git", "merge-base", "--is-ancestor", data_commit, deployed],
                          cwd=root, capture_output=True, timeout=15).returncode == 0


def verify(root, base_url, attempts=6, delay=20, fetcher=urlopen, run_reader=None, verify_final=False,
           verify_quotes=False, *, scope=None, target=None, data_commit=None,
           deploy_reader=None, ancestor=ancestry):
    root = pathlib.Path(root)
    if verify_final and verify_quotes:
        raise ValueError('PUBLICATION_SCOPE_CONFLICT')
    if scope in HOME:
        name = HOME[scope]
        expected = {name: json.loads((root / name).read_text(encoding="utf-8"))}
    elif scope == "futures":
        expected = {"futures-position.json": json.loads((root / "futures-position.json").read_text(encoding="utf-8"))}
    elif verify_quotes:
        # Independent official quote publication must attest its own two files,
        # not accidentally declare success from an unrelated raw-K generation.
        expected = {name: json.loads((root / name).read_text(encoding='utf-8'))
                    for name in ('market-quotes.json', 'market-quotes-meta.json')}
    elif verify_final:
        # The independent FINAL publisher verifies its immutable artifact, not
        # a concurrently advancing raw-K producer's unrelated generation.
        expected = {'finalized-core-score-snapshots-v1.json': json.loads((root / 'finalized-core-score-snapshots-v1.json').read_text(encoding='utf-8'))}
    else:
        from scripts.update_radar_daily import SYMBOLS, path_for, PUBLIC_STATUS
        expected = {str(path_for(root, s).relative_to(root)).replace('\\', '/'):
                    json.loads(path_for(root, s).read_text(encoding='utf-8')) for s in SYMBOLS}
        expected[PUBLIC_STATUS] = json.loads((root / PUBLIC_STATUS).read_text(encoding='utf-8'))
    if scope and (not re.fullmatch(r'\d{4}-\d{2}-\d{2}', target or "")
                  or not re.fullmatch(r'[a-f0-9]{40}', data_commit or "")
                  or not target_matches(scope, target, expected)):
        print(json.dumps({"event": "PUBLICATION_TARGET_UNVERIFIED", "module": scope, "target": target}))
        return False
    if deploy_reader is None:
        def deploy_reader(run_id):
            return json.loads(subprocess.check_output([
                'gh', 'api', 'repos/' + os.environ['GITHUB_REPOSITORY'] +
                f'/actions/runs/{run_id}/jobs?filter=latest'], text=True, timeout=25))['jobs']
    if run_reader is None:
        def run_reader():
            return json.loads(subprocess.check_output([
                'gh', 'api', 'repos/' + os.environ['GITHUB_REPOSITORY'] +
                '/actions/workflows/hs-stable-pages.yml/runs?branch=main&status=success&per_page=20'], text=True))['workflow_runs']
    for attempt in range(attempts):
        try:
            with fetcher(base_url.rstrip('/') + '/app-release.json?verify=' + str(time.time_ns()), timeout=25) as response:
                receipt = json.loads(response.read())
            commit = receipt.get('deployment_commit', '')
            if receipt.get('schema') != 'HS_STABLE_APP_RELEASE_V1' or not re.fullmatch('[a-f0-9]{40}', commit):
                raise ValueError('PAGES_RECEIPT_INVALID')
            if not any(r.get('head_sha') == commit and r.get('head_branch') == 'main' and
                       r.get('status') == 'completed' and r.get('conclusion') == 'success'
                       and (not scope or str(r.get('id')) == receipt.get('run_id')) for r in run_reader()):
                raise ValueError('PAGES_RUN_NOT_SUCCESSFUL_FOR_PUBLIC_COMMIT')
            if scope:
                run_id = receipt.get("run_id", "")
                if not re.fullmatch(r"[1-9]\d*", run_id):
                    raise ValueError("PAGES_RUN_ID_INVALID")
                if not any(j.get("name") == "deploy" and j.get("conclusion") == "success"
                           and any(s.get("name") == "Deploy verified artifact" and s.get("conclusion") == "success"
                                   for s in j.get("steps", [])) for j in deploy_reader(run_id)):
                    raise ValueError("PAGES_ACTUAL_DEPLOY_NOT_VERIFIED")
                if not ancestor(root, data_commit, commit):
                    raise ValueError("PAGES_DOES_NOT_CONTAIN_DATA_COMMIT")
            for name, payload in expected.items():
                with fetcher(base_url.rstrip('/') + '/' + name + '?v=' + str(payload.get('content_sha256', time.time_ns())), timeout=25) as response:
                    if json.loads(response.read()) != payload:
                        raise ValueError('PUBLICATION_MISMATCH:' + name)
            print(json.dumps({'event': 'PUBLICATION_VERIFIED', 'files': len(expected), 'pages_commit': commit,
                              'module': scope, 'target_trading_date': target, 'data_commit': data_commit}))
            return True
        except Exception as exc:
            print(json.dumps({'event': 'PUBLICATION_PENDING', 'attempt': attempt + 1, 'reason': str(exc)}))
            if attempt + 1 < attempts:
                time.sleep(delay)
    return False


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--base-url', required=True)
    scope = p.add_mutually_exclusive_group()
    scope.add_argument('--verify-final', action='store_true')
    scope.add_argument('--verify-quotes', action='store_true')
    p.add_argument('--attempts', type=int, choices=range(1, 7), default=6)
    p.add_argument('--target-date')
    p.add_argument('--strict-scope', choices=('final', 'daily', 'TWSE', 'TPEx', 'futures'))
    p.add_argument('--data-commit')
    args = p.parse_args()
    raise SystemExit(0 if verify(pathlib.Path(__file__).resolve().parents[1], args.base_url, attempts=args.attempts,
                                verify_final=args.verify_final or args.strict_scope == "final",
                                verify_quotes=args.verify_quotes or args.strict_scope in {"TWSE", "TPEx"},
                                scope=args.strict_scope, target=args.target_date, data_commit=args.data_commit) else 1)
