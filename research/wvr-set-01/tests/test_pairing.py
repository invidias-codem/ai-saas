"""Phase A1 tests — Cantor pairing: round-trip, injectivity, schema bounds."""

from __future__ import annotations

import unittest

import random

from algebraic_routing.pairing import (
    PairingError,
    VectorSchema,
    decode_vector,
    encode_vector,
    pair,
    unpair,
)


class PairingRoundTrip(unittest.TestCase):
    def setUp(self) -> None:
        self.schema = VectorSchema(dimension=3, version="1.0.0")

    def test_round_trip_small(self) -> None:
        for values in ([0, 0, 0], [1, 2, 3], [0, 5, 0], [7, 0, 9]):
            code = encode_vector(values, self.schema)
            self.assertEqual(decode_vector(code, self.schema), values)

    def test_round_trip_large(self) -> None:
        values = [2**40, 2**50, 2**60]
        code = encode_vector(values, self.schema)
        self.assertEqual(decode_vector(code, self.schema), values)

    def test_injective_no_collision(self) -> None:
        seen: dict[int, tuple[int, ...]] = {}
        for a in range(40):
            for b in range(40):
                for c in range(40):
                    code = encode_vector([a, b, c], self.schema)
                    self.assertNotIn(code, seen)
                    seen[code] = (a, b, c)

    def test_unpair_inverts_pair(self) -> None:
        for a in range(100):
            for b in range(100):
                self.assertEqual(unpair(pair(a, b)), (a, b))

    def test_schema_mismatch_rejected(self) -> None:
        with self.assertRaises(PairingError):
            encode_vector([1, 2], self.schema)
        with self.assertRaises(PairingError):
            encode_vector([1, 2, 3, 4], self.schema)

    def test_negative_rejected(self) -> None:
        with self.assertRaises(PairingError):
            pair(-1, 0)
        with self.assertRaises(PairingError):
            pair(0, -1)
        with self.assertRaises(PairingError):
            unpair(-1)

    def test_property_round_trip(self) -> None:
        rng = random.Random(1234)
        for _ in range(5000):
            values = [rng.randint(0, 10000) for _ in range(3)]
            code = encode_vector(values, self.schema)
            self.assertEqual(decode_vector(code, self.schema), values)


if __name__ == "__main__":
    unittest.main()
