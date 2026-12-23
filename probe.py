"""Differential range testing against an independent numeric tuple oracle."""
import json
import random
import sys
from target.semverlite import satisfies


def check(seed, op, count):
    rng = random.Random(seed)
    def version(t):
        return ".".join(map(str, t))
    edges = [0, 1, 2, 9, 10, 99, 100, 65535, 2**31-1]
    fails = []
    mismatches = 0
    for i in range(count):
        a, b, c = (rng.choice(edges) if rng.randrange(2) else rng.randrange(1000000)
                   for _ in range(3))
        if i % 4 == 0:
            a = 0
        if i % 7 == 0:
            a = b = 0
        n = rng.randint(1, 3)
        base = (a, b, c)[:n] + (0,) * (3-n)
        a, b, c = base
        limit = ((a+1, 0, 0) if (op == "^" and a) or (op == "~" and n == 1)
                 else (a, b+1, 0) if op == "~" or b else (0, 0, c+1))
        candidate = rng.choice([base, limit, (a, b, c+1), (a, b, max(c-1, 0)),
                                (a, b+1, 0), (a+1, 0, 0), (0, 0, 0)])
        query = op + version(base[:n])
        expected = {"^":base <= candidate < limit, "~":base <= candidate < limit,
                    "<":candidate < base, ">":candidate > base, "=":candidate == base,
                    ">=":candidate >= base, "<=":candidate <= base}[op]
        if i % 5 == 0:
            query += " || =0.0.0"
            expected |= candidate == (0, 0, 0)
        sample = version(candidate) + ("+build.007" if i % 3 == 0 else "")
        actual = satisfies(sample, query)
        if actual != expected:
            mismatches += 1
            if len(fails) < 3:
                fails.append([sample, query, expected, actual])
    return dict(seed=seed, operator=op, cases=count, mismatches=mismatches, examples=fails)


if __name__ == "__main__":
    print(json.dumps(check(int(sys.argv[1]), sys.argv[2], int(sys.argv[3]))))
