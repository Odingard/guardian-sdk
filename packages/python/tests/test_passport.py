"""Every case in packages/sdk/src/__fixtures__/gpassport-v1-vectors.json must
give the same answer here as in packages/sdk/src/passport.test.ts."""

import json
import os
import unittest

from odingard_guardian.passport import memory_replay_store, verify_passport

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "fixtures", "gpassport-v1-vectors.json"), encoding="utf-8") as f:
    VECTORS = json.load(f)


def check(case, first_use=None):
    return verify_passport(
        case["passport"],
        keys=VECTORS["keys"],
        audience=case["audience"],
        request=case["request"],
        first_use=first_use or memory_replay_store(lambda: case["now"]),
        now_ms=case["now"],
        expected_amount=case.get("expectedAmount"),
    )


class PassportVectors(unittest.TestCase):
    def test_every_case(self):
        for case in VECTORS["cases"]:
            with self.subTest(case["name"]):
                result = check(case)
                self.assertEqual("ok" if result["valid"] else result["reasonCode"], case["expect"])

    def test_replay(self):
        case = next(c for c in VECTORS["cases"] if c["name"] == "pay-ok")
        store = memory_replay_store(lambda: case["now"])
        self.assertTrue(check(case, store)["valid"])
        self.assertEqual(check(case, store)["reasonCode"], "REPLAYED")

    def test_garbage_never_raises(self):
        case = VECTORS["cases"][0]
        for bad in (None, 7, "", "gp1..", "gp1.!!.??", {"a": 1}):
            self.assertFalse(verify_passport(bad, keys=VECTORS["keys"], audience=case["audience"], request=case["request"], first_use=memory_replay_store(), now_ms=case["now"])["valid"])


if __name__ == "__main__":
    unittest.main()
