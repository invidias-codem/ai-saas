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


def demo() -> None:
    """Self-check: round-trip, injectivity, no collisions."""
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
        assert decode_vector(code, schema) == values, "round-trip failed"
        assert code not in seen, "collision detected"
        seen[code] = tuple(values)
    for a in range(64):
        for b in range(64):
            assert unpair(pair(a, b)) == (a, b), "unpair(pair) failed"


if __name__ == "__main__":
    demo()
    print("pairing: OK")
