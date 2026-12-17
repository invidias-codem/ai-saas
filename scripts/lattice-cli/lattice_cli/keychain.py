"""
OS-native secret store for lattice-cli.

Mirrors the Credential Broker architecture (src-tauri/credential-broker):
generated secrets live in the platform credential store; the deployment
state file holds only an opaque reference, never the secret itself.

Platform backends:
  - macOS: Keychain via the `security` CLI (stdlib subprocess).
  - Other platforms: raise a clear error rather than falling back to
    plaintext disk storage (fail-closed).

# ponytail: `security add-generic-password` takes the secret as a command
line argument, so it briefly appears in the process table. The secret never
touches disk, which is the CodeQL boundary. Upgrade path: shell out to a
small helper that reads the secret from stdin, or link Security.framework
via ctypes to avoid argv entirely.
"""

import os
import subprocess
import sys

SERVICE = "xyz.gen1e.lattice-os"


def _security(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["security"] + args,
        capture_output=True,
        text=True,
    )


def store_secret(account: str, secret: str) -> None:
    """Persist `secret` in the keychain under `account`. Fail-closed on error."""
    if sys.platform != "darwin":
        raise OSError("keychain secret store is only supported on macOS")
    # Remove any existing item first; add-generic-password errors on duplicates.
    subprocess.run(
        ["security", "delete-generic-password", "-s", SERVICE, "-a", account],
        capture_output=True,
    )
    r = _security(
        [
            "add-generic-password",
            "-s",
            SERVICE,
            "-a",
            account,
            "-w",
            secret,
        ]
    )
    if r.returncode != 0:
        raise OSError(f"keychain store failed: {r.stderr.strip()}")


def get_secret(account: str) -> str | None:
    """Return the secret for `account`, or None if not present in the keychain."""
    if sys.platform != "darwin":
        raise OSError("keychain secret store is only supported on macOS")
    r = _security(
        [
            "find-generic-password",
            "-s",
            SERVICE,
            "-a",
            account,
            "-w",  # print the password alone on stdout
        ]
    )
    if r.returncode != 0:
        # errSecItemNotFound: no credential stored yet.
        return None
    return r.stdout.strip()


def delete_secret(account: str) -> None:
    """Remove the secret for `account` from the keychain."""
    if sys.platform != "darwin":
        raise OSError("keychain secret store is only supported on macOS")
    subprocess.run(
        ["security", "delete-generic-password", "-s", SERVICE, "-a", account],
        capture_output=True,
    )
