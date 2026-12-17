"""Contracts for the OS-native keychain store (mirrors Credential Broker).

The `security` CLI (macOS Keychain) is invoked via subprocess; tests fake
that subprocess so no real keychain entry is created.
"""

import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from lattice_cli import keychain


class _FakeSecurity:
    """In-memory stand-in for the macOS `security` Keychain CLI."""

    def __init__(self):
        self.store = {}
        self.fail_add = False

    def __call__(self, cmd, capture_output=True, text=True, **kwargs):
        args = cmd[1:]  # drop leading "security"
        response = SimpleNamespace(returncode=0, stdout="", stderr="")
        verb = args[0]

        def flag(name):
            for i, a in enumerate(args):
                if a == name and i + 1 < len(args):
                    return args[i + 1]
            return None

        if verb == "add-generic-password":
            if self.fail_add or flag("-s") != keychain.SERVICE:
                response.returncode = 1
                response.stderr = "add failed"
            else:
                self.store[flag("-a")] = flag("-w")
        elif verb == "find-generic-password":
            if flag("-s") != keychain.SERVICE:
                response.returncode = 1
            elif flag("-a") in self.store:
                response.stdout = self.store[flag("-a")] + "\n"
            else:
                response.returncode = 1  # errSecItemNotFound
        elif verb == "delete-generic-password":
            self.store.pop(flag("-a"), None)
        return response


class KeychainStoreContracts(unittest.TestCase):
    def setUp(self):
        self.fake = _FakeSecurity()
        self.patcher = patch("lattice_cli.keychain.subprocess.run", self.fake)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()

    def test_store_and_get_secret_round_trip(self):
        keychain.store_secret("lattice:preflight:synthetic", "synthetic-preflight-value")
        self.assertEqual(
            keychain.get_secret("lattice:preflight:synthetic"),
            "synthetic-preflight-value",
        )

    def test_get_secret_missing_returns_none(self):
        self.assertIsNone(keychain.get_secret("lattice:preflight:unknown"))

    def test_store_failure_is_fail_closed(self):
        self.fake.fail_add = True
        with self.assertRaises(OSError):
            keychain.store_secret("lattice:preflight:synthetic", "value")

    def test_delete_secret_removes_entry(self):
        keychain.store_secret("lattice:cron:synthetic", "synthetic-cron-value")
        keychain.delete_secret("lattice:cron:synthetic")
        self.assertIsNone(keychain.get_secret("lattice:cron:synthetic"))
