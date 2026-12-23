import unittest
from probe import check
from report import audit
from shift import plan


class CampaignTests(unittest.TestCase):
    def test_all_operators(self):
        for op in ("^", "~", ">", "<", ">=", "<=", "="):
            with self.subTest(op=op):
                self.assertEqual(check(23, op, 300)["mismatches"], 0)

    def test_mutants_compile_and_are_distinct(self):
        control, *jobs = plan()
        self.assertEqual(control, ("control", None, None))
        self.assertEqual(len(jobs), 67)
        self.assertEqual(len(set(x[0] for x in jobs)), len(jobs))
        for label, filename, code in jobs:
            compile(code, filename, "exec")

    def test_evidence_integrity(self):
        start = dict(event="start", time="2026-12-23T00:00:00Z")
        task = dict(seed=0, cases=100, operator="^", time="2026-12-23T00:00:01Z")
        plan_row = dict(task, event="plan")
        done = dict(task, event="verified", activeMs=1000)
        good = [start, plan_row, done]
        self.assertFalse(audit(good)[2])
        for bad in ([start, done], good+[done], good+[dict(task,event="complete",batches=1)],
                    [start, plan_row, dict(done,cases=1)]):
            with self.assertRaises(ValueError):
                audit(bad)


if __name__ == "__main__":
    unittest.main()
