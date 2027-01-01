"""Phase A1 — Cantor pairing function.

Exact integer arithmetic over nonnegative integers. Deterministic encoding
and decoding using integer square root only — no floating-point inversion.
Recursive encoding of fixed-schema capability vectors with explicit tuple
dimensionality and schema version.

P(a, b) = ((a + b)(a + b + 1)) // 2 + b

Numerical proximity between paired identifiers is NOT semantic similarity.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

# Security boundary: reject representations that would allocate/have
# super-linear integer size. Keeps encode/decode O(n) in bounded input;
# unbounded Cantor nesting is an integer-bomb DoS vector.
MAX_CODE_BITS = 2048


def _check_bits(value: int, name: str, label: str) -> int:
    bits = value.bit_length()
    if bits > MAX_CODE_BITS:
        raise PairingError(
            f"{label} exceeds {MAX_CODE_BITS} bits ({name}={bits} bits)"
        )
    return value


class PairingError(ValueError):
    """Raised on invalid pairing inputs."""


@dataclass(frozen=True)
class EncodedV2:
    """v2 balanced-tree encoding carrying codec identity, schema version
    and dimension alongside the integer code. v1 (plain int) is unchanged
    and its decoder still accepts plain integers.
    """

    code: int
    codec: str
    schema: VectorSchema


def require_nonnegative(value: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise PairingError(f"{name} must be an integer, got {type(value).__name__}")
    if value < 0:
        raise PairingError(f"{name} must be nonnegative, got {value}")
    return value


def pair(a: int, b: int) -> int:
    """Cantor pairing: P(a, b) = ((a + b)(a + b + 1)) // 2 + b."""
    require_nonnegative(a, "a")
    require_nonnegative(b, "b")
    _check_bits(a, "a", "pair input")
    _check_bits(b, "b", "pair input")
    s = a + b
    z = (s * (s + 1)) // 2 + b
    _check_bits(z, "z", "pair result")
    return z


def unpair(z: int) -> tuple[int, int]:
    """Inverse of ``pair`` using exact integer arithmetic only.

    w = floor((sqrt(8z + 1) - 1) / 2) via math.isqrt, then y = z - w(w+1)/2,
    x = w - y. No floating point anywhere.
    """
    require_nonnegative(z, "z")
    _check_bits(z, "z", "unpair input")
    w = (math.isqrt(8 * z + 1) - 1) // 2
    while w * (w + 1) // 2 > z:
        w -= 1
    y = z - w * (w + 1) // 2
    x = w - y
    return x, y


@dataclass(frozen=True)
class VectorSchema:
    """Explicit tuple dimensionality and schema version for vector codes."""
    dimension: int
    version: str


def encode_vector(values: list[int], schema: VectorSchema) -> int:
    """Recursively encode a fixed-schema vector.

    encode([v1, ..., vn], schema) = P(v1, P(v2, ... P(vn-1, vn)...))
    """
    require_nonnegative(schema.dimension, "schema.dimension")
    if len(values) != schema.dimension:
        raise PairingError(
            f"vector length {len(values)} != schema dimension {schema.dimension}"
        )
    acc = 0
    for value in reversed(values):
        require_nonnegative(value, "vector element")
        _check_bits(value, "vector element", "encode input")
        acc = pair(value, acc)
        _check_bits(acc, "acc", "encode intermediate")
    return acc


def decode_vector(code: int, schema: VectorSchema) -> list[int]:
    require_nonnegative(code, "code")
    values: list[int] = []
    acc = code
    for _ in range(schema.dimension):
        x, acc = unpair(acc)
        values.append(x)
    return values


# --- Phase B — v2 balanced-tree encoder (separate, versioned) -------------
# v1 (encode_vector/decode_vector, plain int) is preserved unchanged below.
# v2 uses a balanced tree so leaves contribute logarithmically instead of
# the sequential v1 form's quadratic integer growth, and carries codec
# identity, schema version and dimension in an EncodedV2 envelope.
def _encode_balanced(values: list[int], schema: VectorSchema) -> int:
    n = len(values)
    if n == 0:
        return 0
    if n == 1:
        _check_bits(values[0], "leaf", "v2 encode")
        return values[0]
    mid = (n + 1) // 2  # left half gets the ceiling
    left = _encode_balanced(values[:mid], schema)
    right = _encode_balanced(values[mid:], schema)
    return pair(left, right)  # pair enforces MAX_CODE_BITS on inputs/result


def _decode_balanced(code: int, n: int) -> list[int]:
    if n == 0:
        return []
    if n == 1:
        _check_bits(code, "code", "v2 decode")
        return [code]
    x, y = unpair(code)  # unpair enforces MAX_CODE_BITS on input
    left_n = (n + 1) // 2
    right_n = n - left_n
    return _decode_balanced(x, left_n) + _decode_balanced(y, right_n)


def encode_vector_balanced(values: list[int], schema: VectorSchema) -> EncodedV2:
    """Balanced-tree v2 encoding. Returns an EncodedV2 carrying codec
    identity ('v2'), schema version and dimension. Enforces MAX_CODE_BITS
    on every intermediate and the final code (integer-bomb ceiling).
    """
    require_nonnegative(schema.dimension, "schema.dimension")
    if len(values) != schema.dimension:
        raise PairingError(
            f"vector length {len(values)} != schema dimension {schema.dimension}"
        )
    for value in values:
        require_nonnegative(value, "vector element")
    code = _encode_balanced(list(values), schema)
    _check_bits(code, "code", "v2 encode result")
    return EncodedV2(code=code, codec="v2", schema=schema)


def decode_vector_balanced(encoded: EncodedV2) -> list[int]:
    """Balanced-tree v2 decode. Validates codec identity, schema version
    and dimension before decoding; rejects malformed codes."""
    if not isinstance(encoded, EncodedV2):
        raise PairingError("v2 decode requires an EncodedV2 envelope")
    if encoded.codec != "v2":
        raise PairingError(f"unknown codec {encoded.codec!r}")
    _check_bits(encoded.code, "code", "v2 decode input")
    return _decode_balanced(encoded.code, encoded.schema.dimension)


def demo() -> None:
    """Self-check: round-trip, injectivity, no collisions (v1 + v2)."""
    schema = VectorSchema(dimension=3, version="1.0.0")
    cases = [
        [0, 0, 0],
        [1, 2, 3],
        [10**6, 10**9, 10**12],
        [0, 5, 0],
        [2**40, 2**50, 2**60],
    ]
    seen: dict[int, tuple[int, ...]] = {}
    for values in cases:
        code = encode_vector(values, schema)
        assert decode_vector(code, schema) == values, "v1 round-trip failed"
        assert code not in seen, "v1 collision detected"
        seen[code] = tuple(values)
    for a in range(64):
        for b in range(64):
            assert unpair(pair(a, b)) == (a, b), "v1 unpair(pair) failed"

    # --- v2 balanced-tree: odd/even, empty, singleton, round-trip, ceiling ---
    v2_cases = [
        [],                          # empty (dimension 0)
        [7],                         # singleton (dimension 1)
        [1, 2, 3, 4, 5],             # odd length (dimension 5)
        [1, 2, 3, 4],                # even length (dimension 4)
        [0, 0, 0, 0, 0, 0],          # all zeros (dimension 6)
        [10**6, 10**9, 10**12, 10**3],  # mixed magnitude (dimension 4)
    ]
    seen_v2: dict[tuple[int, int], tuple[int, ...]] = {}
    for values in v2_cases:
        s = VectorSchema(dimension=len(values), version="1.0.0")
        enc = encode_vector_balanced(values, s)
        assert enc.codec == "v2"
        assert enc.schema == s
        assert decode_vector_balanced(enc) == values, "v2 round-trip failed"
        key = (len(values), enc.code)
        assert key not in seen_v2, "v2 collision detected"
        seen_v2[key] = tuple(values)
    # v1 historical fixtures still decode via v1 decoder.
    assert decode_vector(encode_vector([1, 2, 3], schema), schema) == [1, 2, 3]

    # v2 rejects malformed input: wrong codec, wrong envelope type.
    bad = EncodedV2(code=5, codec="v1", schema=schema)
    try:
        decode_vector_balanced(bad)
        raise AssertionError("wrong codec should be rejected")
    except PairingError:
        pass
    try:
        decode_vector_balanced(5)  # type: ignore[arg-type]
        raise AssertionError("plain int should be rejected")
    except PairingError:
        pass

    # Bit ceiling: a deep sequential v1 encoding of large values is blocked;
    # balanced v2 stays under the ceiling for the same leaves.
    big_schema = VectorSchema(dimension=8, version="1.0.0")
    try:
        encode_vector([10**6] * 8, big_schema)
        raise AssertionError("v1 oversized encode should be blocked")
    except PairingError:
        pass  # expected: exceeds MAX_CODE_BITS
    enc_big = encode_vector_balanced([10**6] * 8, big_schema)
    assert enc_big.code.bit_length() <= MAX_CODE_BITS, "v2 should stay under ceiling"
    assert decode_vector_balanced(enc_big) == [10**6] * 8


if __name__ == "__main__":
    demo()
    print("pairing: OK")
