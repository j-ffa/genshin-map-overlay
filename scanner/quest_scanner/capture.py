"""Getting frames: from the game window (Windows), from the screen, or from a folder of screenshots.

Screen capture is the same kind of thing as a screenshot or a stream: it reads what is on the display.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Iterator

import cv2
import numpy as np

IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".webp"}
GAME_WINDOWS = [("UnityWndClass", "Genshin Impact"), ("UnityWndClass", "\u539f\u795e"), (None, "Genshin Impact")]


def aspect_warning(w: int, h: int) -> str | None:
    if h <= 0 or abs(w / h - 16 / 9) / (16 / 9) <= 0.03:
        return None
    return (f"The game picture is {w}x{h}, not 16:9. The list is only read reliably in 16:9 "
            f"(e.g. 1920x1080 or 2560x1440, windowed or borderless).")


def load_image(path: Path) -> np.ndarray | None:
    data = np.fromfile(str(path), dtype=np.uint8)  # works with non-ASCII paths on Windows
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    return img


def folder_frames(folder: Path) -> Iterator[tuple[str, np.ndarray]]:
    for p in sorted(folder.iterdir()):
        if p.suffix.lower() in IMAGE_SUFFIXES and p.is_file():
            img = load_image(p)
            if img is not None:
                yield p.name, img


def _client_rect_windows() -> tuple[int, int, int, int] | None:
    """(left, top, width, height) of the game window's client area in screen pixels, or None."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    hwnd = 0
    for cls, title in GAME_WINDOWS:
        hwnd = user32.FindWindowW(cls, title)
        if hwnd:
            break
    if not hwnd or user32.IsIconic(hwnd):
        return None
    rect = wintypes.RECT()
    if not user32.GetClientRect(hwnd, ctypes.byref(rect)):
        return None
    origin = wintypes.POINT(0, 0)
    if not user32.ClientToScreen(hwnd, ctypes.byref(origin)):
        return None
    if rect.right <= 0 or rect.bottom <= 0:
        return None
    return origin.x, origin.y, rect.right, rect.bottom


def _dpi_aware() -> None:
    import ctypes

    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


class ScreenSource:
    """Frames of the Genshin Impact window on Windows; with whole_screen=True (or off Windows) the primary monitor."""

    def __init__(self, whole_screen: bool = False):
        import mss

        self._sct = mss.mss()
        self.whole_screen = whole_screen or sys.platform != "win32"
        if sys.platform == "win32":
            _dpi_aware()
        self.last_size: tuple[int, int] | None = None
        self.last_area: tuple[int, int, int, int] | None = None  # (left, top, width, height) on screen, last grab

    def grab(self) -> np.ndarray | None:
        """BGR frame, or None while the game window cannot be found (closed or minimised)."""
        if self.whole_screen:
            mon = self._sct.monitors[1]
            area = {"left": mon["left"], "top": mon["top"], "width": mon["width"], "height": mon["height"]}
        else:
            rect = _client_rect_windows()
            if rect is None:
                return None
            area = {"left": rect[0], "top": rect[1], "width": rect[2], "height": rect[3]}
        self.last_area = (area["left"], area["top"], area["width"], area["height"])
        shot = np.asarray(self._sct.grab(area))
        frame = np.ascontiguousarray(shot[:, :, :3])  # BGRA -> BGR
        self.last_size = (frame.shape[1], frame.shape[0])
        return frame

    def close(self) -> None:
        self._sct.close()
