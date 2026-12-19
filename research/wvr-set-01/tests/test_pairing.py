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


class PairingV2BalancedTree(unittest.TestCase):
    """v2 balanced-tree encoder: separate, versioned, reversible."""

    def setUp(self) -> None:
        from algebraic_routing.pairing import (
            EncodedV2,
            decode_vector_balanced,
            encode_vector_balanced,
            MAX_CODE_BITS,
            PairingError,
            VectorSchema,
        )
        self.EncodedV2 = EncodedV2
        self.decode_vector_balanced = decode_vector_balanced
        self.encode_vector_balanced = encode_vector_balanced
        self.MAX_CODE_BITS = MAX_CODE_BITS
        self.PairingError = PairingError
        self.VectorSchema = VectorSchema

    def test_v2_round_trip_various_shapes(self) -> None:
        for values in ([], [7], [1, 2, 3, 4, 5], [1, 2, 3, 4], [0, 0, 0, 0, 0, 0],
                       [10**6, 10**9, 10**12, 10**3]):
            schema = self.VectorSchema(dimension=len(values), version="1.0.0")
            enc = self.encode_vector_balanced(values, schema)
            self.assertEqual(enc.codec, "v2")
            self.assertEqual(enc.schema, schema)
            self.assertEqual(self.decode_vector_balanced(enc), values)

    def test_v2_injective_per_dimension(self) -> None:
        seen: dict[tuple[int, int], tuple[int, ...]] = {}
        for dim in (1, 2, 3, 4):
            schema = self.VectorSchema(dimension=dim, version="1.0.0")
            for values in __import__("itertools").product(range(6), repeat=dim):
                enc = self.encode_vector_balanced(list(values), schema)
                key = (dim, enc.code)
                self.assertNotIn(key, seen)
                seen[key] = values

    def test_v2_rejects_malformed(self) -> None:
        schema = self.VectorSchema(dimension=3, version="1.0.0")
        bad_codec = self.EncodedV2(code=5, codec="v1", schema=schema)
        with self.assertRaises(self.PairingError):
            self.decode_vector_balanced(bad_codec)
        with self.assertRaises(self.PairingError):
            self.decode_vector_balanced(5)  # type: ignore[arg-type]

    def test_v2_bit_ceiling(self) -> None:
        schema = self.VectorSchema(dimension=8, version="1.0.0")
        # v1 sequential encoding of large leaves is blocked by the ceiling.
        with self.assertRaises(self.PairingError):
            encode_vector([10**6] * 8, schema)
        # v2 balanced encoding stays under the ceiling and round-trips.
        enc = self.encode_vector_balanced([10**6] * 8, schema)
        self.assertLessEqual(enc.code.bit_length(), self.MAX_CODE_BITS)
        self.assertEqual(self.decode_vector_balanced(enc), [10**6] * 8)

    def test_v1_preserved(self) -> None:
        # v1 historical fixtures still encode/decode via the v1 decoder.
        schema = self.VectorSchema(dimension=3, version="1.0.0")
        code = encode_vector([1, 2, 3], schema)
        self.assertEqual(decode_vector(code, schema), [1, 2, 3])


if __name__ == "__main__":
    unittest.main()
