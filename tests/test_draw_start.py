"""SQLite regression for the actual Worker draw-start SQL."""
import pathlib
import re
import sqlite3
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "worker/src/index.js").read_text(encoding="utf-8")
START = re.search(r'"(UPDATE draw_settings SET status = \'started\' WHERE id = 1 AND status = \'not_started\'[^"]*)"', SOURCE).group(1)


class DrawStartTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript((ROOT / "worker/schema.sql").read_text())
        self.db.execute("UPDATE draw_settings SET participant_limit=2, draw_datetime='2026-12-31'")

    def join(self, ident):
        self.db.execute("INSERT INTO users(telegram_id, first_name, participation_status) VALUES (?, 'Test', 'waiting_draw')", (str(ident),))

    def test_underfilled(self):
        self.join(1)
        self.assertEqual(self.db.execute(START).rowcount, 0)
        self.assertEqual(self.db.execute("SELECT status FROM draw_settings").fetchone()[0], "not_started")

    def test_full_and_repeat(self):
        self.join(1)
        self.join(2)
        self.assertEqual(self.db.execute(START).rowcount, 1)
        self.assertEqual(self.db.execute(START).rowcount, 0)

    def test_missing_date(self):
        self.join(1)
        self.join(2)
        self.db.execute("UPDATE draw_settings SET draw_datetime=NULL")
        self.assertEqual(self.db.execute(START).rowcount, 0)

    def test_legacy_recovery(self):
        self.join(1)
        self.join(2)
        self.db.execute("UPDATE draw_settings SET status='finalizing'")
        sql = next(line.strip().strip('"') for line in SOURCE.splitlines() if line.strip().startswith('"UPDATE draw_settings SET status = \'started\' WHERE id = 1 AND status = \'finalizing\''))
        self.assertEqual(self.db.execute(sql, ("wrong-date",)).rowcount, 0)
        self.assertEqual(self.db.execute(sql, ("2026-12-31",)).rowcount, 1)
        self.assertEqual(self.db.execute(sql, ("2026-12-31",)).rowcount, 0)

    def test_recovery_rejects_incomplete_participant_set(self):
        self.join(1)
        self.db.execute("UPDATE draw_settings SET status='finalizing'")
        sql = next(line.strip().strip('"') for line in SOURCE.splitlines()
                   if line.strip().startswith('"UPDATE draw_settings SET status = \'started\' WHERE id = 1 AND status = \'finalizing\''))
        self.assertEqual(self.db.execute(sql, ("2026-12-31",)).rowcount, 0)
        self.assertEqual(self.db.execute("SELECT status FROM draw_settings").fetchone()[0], "finalizing")

    def test_overfilled(self):
        for ident in range(3):
            self.join(ident)
        self.assertEqual(self.db.execute(START).rowcount, 0)


if __name__ == "__main__":
    unittest.main()
