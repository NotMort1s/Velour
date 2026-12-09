"""Read bounded Windows clipboard text inside the download service."""

import ctypes
from ctypes import wintypes
import sys


def changed_text(previous):
    if sys.platform != 'win32':
        return None

    user = ctypes.windll.user32
    kernel = ctypes.windll.kernel32
    user.GetClipboardSequenceNumber.restype = wintypes.DWORD
    sequence = user.GetClipboardSequenceNumber()
    if not sequence or sequence == previous or not user.OpenClipboard(None):
        return None

    try:
        sequence = user.GetClipboardSequenceNumber()
        user.GetClipboardData.argtypes = (wintypes.UINT,)
        user.GetClipboardData.restype = wintypes.HANDLE
        handle = user.GetClipboardData(13)  # CF_UNICODETEXT
        if not handle:
            return sequence, ''
        kernel.GlobalSize.argtypes = (wintypes.HANDLE,)
        kernel.GlobalSize.restype = ctypes.c_size_t
        kernel.GlobalLock.argtypes = (wintypes.HANDLE,)
        kernel.GlobalLock.restype = ctypes.c_void_p
        kernel.GlobalUnlock.argtypes = (wintypes.HANDLE,)
        size = min(kernel.GlobalSize(handle) // 2, 65536)
        pointer = kernel.GlobalLock(handle)
        if not pointer:
            return None
        try:
            text = ctypes.string_at(pointer, 2 * size).decode('utf-16-le', errors='replace')
            return sequence, text.partition('\0')[0]
        finally:
            kernel.GlobalUnlock(handle)
    finally:
        user.CloseClipboard()
