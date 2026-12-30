"""Exercise the workflow's actual shell with isolated command fixtures."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


def shell_after(filename, marker):
    source = Path(".github/workflows", filename).read_text(encoding="utf-8")
    lines = source.split(marker, 1)[1].split("        run: |\n", 1)[1].splitlines()
    end = next((i for i, line in enumerate(lines) if line and not line.startswith("          ")), len(lines))
    return "\n".join(line[10:] for line in lines[:end])


class WorkflowShell(unittest.TestCase):
    def execute(self, scenario, shell, fixture):
        with tempfile.TemporaryDirectory() as temp:
            env = dict(os.environ, SCENARIO=scenario, GITHUB_ENV="result.env",
                       HS_QUOTE_TARGET="2026-12-30", HS_REQUESTED_MARKET="")
            result = subprocess.run([os.environ.get("HS_TEST_BASH", "bash"), "-eo", "pipefail", "-c", fixture + "\n" + shell],
                                    text=True, capture_output=True, env=env, cwd=temp, timeout=15)
            state = Path(temp, "result.env")
            return result, state.read_text() if state.exists() else ""

    def test_final_reuses_strict_public_proof_only(self):
        fixture = """
git() { echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; }
python() {
  case "$2" in
    scripts.check_completed_market)
      [[ "$SCENARIO" != calendar_unknown ]] || return 1
      echo 2026-12-30 ;;
    scripts.verify_stable_pages)
      [[ "$*" == *"--strict-scope final --target-date 2026-12-30"* && "$SCENARIO" == published ]] ;;
    *) return 90 ;;
  esac
}
"""
        for name in ("update-market-quotes.yml", "finalize-core-score-history.yml"):
            shell = shell_after(name, "- name: Check whether immutable FINAL is already public")
            for state in ("published", "stale", "calendar_unknown"):
                with self.subTest(name=name, state=state):
                    run, outputs = self.execute(state, shell, fixture)
                    self.assertEqual(run.returncode == 0, state != "calendar_unknown", run.stderr)
                    self.assertEqual("HS_FINAL_ALREADY_PUBLIC=true" in outputs, state == "published")

    def test_portfolio_bounded_recheck_requires_both_markets(self):
        shell = shell_after("update-market-quotes.yml", "- name: Independently publish and verify")
        fixture = """
git() {
  case "$1" in
    log|rev-parse) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;
    merge-base) [[ "$SCENARIO" != wrong_ancestry ]] ;;
    fetch|diff) : ;;
    switch) adopted=true ;;
    *) return 90 ;;
  esac
}
curl() { echo receipt; }
sleep() { :; }
python() {
  if [[ "$1" == -c ]]; then cat >/dev/null; echo bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb; return; fi
  case "$2" in
    scripts.wait_for_portfolio_pages) echo dispatch ;;
    scripts.verify_stable_pages)
      [[ "$*" == *"--target-date 2026-12-30 --data-commit aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"* ]] || return 90
      [[ "$SCENARIO" == published || ("${adopted:-}" == true && ("$SCENARIO" == descendant || "$*" == *'--strict-scope TWSE '*)) ]] ;;
    *) return 90 ;;
  esac
}
"""
        for state, passed, dispatch in (("published", True, 0), ("descendant", True, 1),
                                         ("wrong_ancestry", False, 1), ("tpex_stale", False, 1)):
            with self.subTest(state=state):
                run, _ = self.execute(state, shell, fixture)
                self.assertEqual(run.returncode == 0, passed, run.stderr)
                self.assertEqual(run.stdout.count("dispatch"), dispatch)
                self.assertLessEqual(run.stdout.count("PUBLICATION_READBACK_PENDING"), 3)


if __name__ == "__main__":
    unittest.main()
