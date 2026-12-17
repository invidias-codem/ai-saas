"""Exercise the Keychain API without putting credentials in process arguments."""
import ctypes as ct
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lattice_cli import keychain


class KeychainStoreContracts(unittest.TestCase):
    def setUp(self):
        self.security = Mock()
        self.core = Mock()
        self.enterContext(patch.object(keychain, "_frameworks", return_value=(self.security, self.core)))
        self.enterContext(patch("subprocess.run", side_effect=AssertionError("No subprocess allowed")))

    def test_store_and_get_secret_round_trip(self):
        saved = {}

        def add(_, service_len, service, name_len, name, length, value, item):
            self.assertEqual(service_len, len(service))
            self.assertEqual(name_len, len(name))
            saved[service, name] = ct.create_string_buffer(value, length)
            return 0

        def find(_, service_len, service, name_len, name, length, data, item):
            value = saved[service, name]
            ct.cast(length, ct.POINTER(ct.c_uint32))[0] = len(value)
            ct.cast(data, ct.POINTER(ct.c_void_p))[0] = ct.addressof(value)
            return 0

        self.security.SecKeychainAddGenericPassword.side_effect = add
        self.security.SecKeychainFindGenericPassword.side_effect = find
        keychain.store_secret("fixture", "synthetic-value")
        self.assertEqual(keychain.get_secret("fixture"), "synthetic-value")
        self.security.SecKeychainItemFreeContent.assert_called_once()

    def test_get_secret_missing_returns_none(self):
        self.security.SecKeychainFindGenericPassword.return_value = -25300
        self.assertIsNone(keychain.get_secret("missing"))

    def test_access_denied_is_not_missing(self):
        self.security.SecKeychainFindGenericPassword.return_value = -25293
        with self.assertRaises(OSError):
            keychain.get_secret("locked")

    def test_store_failure_is_fail_closed(self):
        self.security.SecKeychainAddGenericPassword.return_value = -25299
        with self.assertRaises(OSError):
            keychain.store_secret("existing", "synthetic-value")
        self.security.SecKeychainItemDelete.assert_not_called()

    def test_delete_secret_releases_item(self):
        self.security.SecKeychainFindGenericPassword.return_value = 0
        self.security.SecKeychainItemDelete.return_value = 0
        keychain.delete_secret("fixture")
        self.security.SecKeychainItemDelete.assert_called_once()
        self.core.CFRelease.assert_called_once()


class PlatformContracts(unittest.TestCase):
    def test_unsupported_platform_fails_closed(self):
        with patch.object(sys, "platform", "unsupported"):
            for operation in (keychain.get_secret, keychain.delete_secret):
                with self.assertRaises(OSError):
                    operation("fixture")
            with self.assertRaises(OSError):
                keychain.store_secret("fixture", "synthetic-value")
