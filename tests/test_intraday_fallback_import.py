"""Real scheduled entry and child import, isolated from Git and quote APIs."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class FallbackImport(unittest.TestCase):
    def test_scheduled_child(self):
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as folder:
            stage = Path(folder)
            for name in ("backend", "scripts"):
                (stage/name).mkdir()
                for source in (root/name).glob("*.py"):
                    shutil.copyfile(source, stage/name/source.name)
            runner = stage/"scripts/run_intraday_radar_session.py"
            code = runner.read_text(encoding="utf8")
            self.assertIn("raise SystemExit(run_scheduled_once())", code)
            runner.write_text(code.replace("raise SystemExit(run_scheduled_once())",
                "raise SystemExit(run_scheduled_once(now_fn=lambda: datetime.fromisoformat("
                "'2026-12-15T11:29:04+08:00'),git_sync=False))"), encoding="utf8")
            child = stage/"scripts/update_market_quotes.py"
            source, guard, _ = child.read_text(encoding="utf8").partition('if __name__ == "__main__":')
            self.assertTrue(guard)
            child.write_text(source + guard + '\n    from backend.live_quotes import apply_fugle_fallback\n'
                '    raise SystemExit("ADAPTER_IMPORT_VERIFIED")\n', encoding="utf8")
            env = {k:v for k,v in os.environ.items() if k.upper() in
                   {"SYSTEMROOT","PATH","TEMP","TMP","WINDIR","LANG"}}
            result = subprocess.run([sys.executable,"scripts/run_intraday_radar_session.py","--scheduled-once"],
                cwd=stage,env=env, capture_output=True,text=True,timeout=20)
            log = result.stdout + result.stderr
            self.assertIn("ADAPTER_IMPORT_VERIFIED", log)
            self.assertIn("SNAPSHOT_FAILED", log)
            self.assertEqual(result.returncode, 1)
