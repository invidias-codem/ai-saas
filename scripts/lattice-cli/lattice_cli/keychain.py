"""Create-only deployment credentials in the macOS login Keychain.

Use the native API so neither command arguments nor subprocess output carry
credentials. Other platforms must fail closed until they have a native store.
"""
import ctypes as ct
import sys

SERVICE = "xyz.gen1e.lattice-os"
_NOT_FOUND = -25300  # errSecItemNotFound


def _frameworks():
    if sys.platform != "darwin":
        raise OSError("Deployment credentials require macOS Keychain")
    security = ct.CDLL("/System/Library/Frameworks/Security.framework/Security")
    core = ct.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    ptr, size = ct.c_void_p, ct.c_uint32
    identity = [ptr, size, ct.c_char_p, size, ct.c_char_p]
    security.SecKeychainAddGenericPassword.argtypes = identity + [size, ct.c_char_p, ct.POINTER(ptr)]
    security.SecKeychainFindGenericPassword.argtypes = identity + [
        ct.POINTER(size), ct.POINTER(ptr), ct.POINTER(ptr)
    ]
    security.SecKeychainItemFreeContent.argtypes = [ptr, ptr]
    security.SecKeychainItemDelete.argtypes = [ptr]
    core.CFRelease.argtypes = [ptr]
    core.CFRelease.restype = None
    return security, core


def _identity(account: str):
    service, name = SERVICE.encode(), account.encode()
    return None, len(service), service, len(name), name


def _check(status: int):
    if status:
        raise OSError(f"Keychain operation failed (OSStatus {status})")


def store_secret(account: str, secret: str) -> None:
    """Adding an existing account fails without deleting its credential."""
    security, _ = _frameworks()
    value = secret.encode()
    _check(security.SecKeychainAddGenericPassword(*_identity(account), len(value), value, None))


def get_secret(account: str) -> str | None:
    security, _ = _frameworks()
    size, data = ct.c_uint32(), ct.c_void_p()
    status = security.SecKeychainFindGenericPassword(
        *_identity(account), ct.byref(size), ct.byref(data), None
    )
    if status == _NOT_FOUND:
        return None
    _check(status)
    try:
        if not data or not size.value:
            raise OSError("Keychain returned an empty credential")
        return ct.string_at(data, size.value).decode()
    finally:
        if data:
            security.SecKeychainItemFreeContent(None, data)


def delete_secret(account: str) -> None:
    """Roll back an item created during an incomplete initialization."""
    security, core = _frameworks()
    item = ct.c_void_p()
    status = security.SecKeychainFindGenericPassword(*_identity(account), None, None, ct.byref(item))
    if status == _NOT_FOUND:
        return
    _check(status)
    try:
        _check(security.SecKeychainItemDelete(item))
    finally:
        core.CFRelease(item)
