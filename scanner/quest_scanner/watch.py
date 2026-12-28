"""The live loop: decide which captured frames are worth reading, read them, report progress."""

from __future__ import annotations

import time
from typing import Callable

import cv2
import numpy as np

from .reader import FrameRead, looks_like_list_screen, read_frame

STABLE_MAX = 2.5  # mean grey difference (0-255) between two captures below which the list is standing still
NEW_MIN = 1.5  # ... and above which it differs from the last frame that was read
FORCE_AFTER = 4.0  # seconds without a read while the list screen is up: read anyway (e.g. an animated background)
BACKOFF = 3.0  # seconds to wait after a read that found no list


def fingerprint(frame: np.ndarray) -> np.ndarray:
    h, w = frame.shape[:2]
    panel = frame[int(0.10 * h):int(0.89 * h), int(0.52 * w):]
    grey = cv2.cvtColor(panel, cv2.COLOR_BGR2GRAY)
    return cv2.resize(grey, (96, 96), interpolation=cv2.INTER_AREA).astype(np.int16)


def distance(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.abs(a - b).mean())


class Gate:
    """Decides, frame by frame, whether to run the text recognition."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.prev: np.ndarray | None = None
        self.last_read: np.ndarray | None = None
        self.last_read_t = -1e9
        self.cooldown_until = 0.0
        self.last_reason = ""

    def should_read(self, frame: np.ndarray) -> bool:
        now = self.clock()
        if now < self.cooldown_until:
            self.last_reason = "cooling down"
            return False
        if not looks_like_list_screen(frame):
            self.prev = None
            self.last_reason = "not the list screen"
            return False
        fp = fingerprint(frame)
        prev, self.prev = self.prev, fp
        stable = prev is not None and distance(fp, prev) <= STABLE_MAX
        new = self.last_read is None or distance(fp, self.last_read) >= NEW_MIN
        forced = now - self.last_read_t >= FORCE_AFTER
        # moving for a long time while the list is up: the picture may be animated, so read anyway
        if (stable and new) or (not stable and forced and prev is not None):
            self.last_read, self.last_read_t = fp, now
            self.last_reason = "reading"
            return True
        self.last_reason = "moving" if not stable else "nothing new"
        return False

    def read_failed(self) -> None:
        """The frame looked like the list but the text recognition found no list header."""
        self.cooldown_until = self.clock() + BACKOFF
        self.last_read = None


def process(frame: np.ndarray, engine, book, gate: Gate | None = None) -> FrameRead:
    fr = read_frame(frame, engine, book)
    if gate is not None and not fr.is_list:
        gate.read_failed()
    return fr
