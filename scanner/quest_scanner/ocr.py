"""Text recognition: a thin wrapper around RapidOCR (PaddleOCR models on onnxruntime, no GPU, no network)."""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

# RapidOCR misses text that touches the edge of the image it is given, so crops get a margin first.
PAD = 40


@dataclass
class Box:
    """One recognised line of text. Coordinates are fractions of the whole frame (x / width, y / height),
    so the same layout code works at any resolution."""

    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    score: float = 1.0
    rgb: tuple[int, int, int] | None = None  # colour of the glyphs, sampled only for the status column
    extra: dict = field(default_factory=dict)

    @property
    def yc(self) -> float:
        return (self.y0 + self.y1) / 2

    def to_json(self) -> dict:
        d = {"x0": round(self.x0, 4), "y0": round(self.y0, 4), "x1": round(self.x1, 4), "y1": round(self.y1, 4),
             "text": self.text, "score": round(self.score, 3)}
        if self.rgb is not None:
            d["rgb"] = list(self.rgb)
        return d

    @classmethod
    def from_json(cls, d: dict) -> "Box":
        return cls(d["x0"], d["y0"], d["x1"], d["y1"], d["text"], d.get("score", 1.0),
                   tuple(d["rgb"]) if d.get("rgb") else None)


class RapidEngine:
    """read(frame, crop) -> boxes in frame fractions."""

    def __init__(self):
        from rapidocr_onnxruntime import RapidOCR

        self._ocr = RapidOCR()

    def read(self, frame: np.ndarray, crop: tuple[float, float, float, float]) -> list[Box]:
        h, w = frame.shape[:2]
        x0, y0 = int(crop[0] * w), int(crop[1] * h)
        x1, y1 = int(crop[2] * w), int(crop[3] * h)
        part = frame[y0:y1, x0:x1]
        padded = cv2.copyMakeBorder(part, PAD, PAD, PAD, PAD, cv2.BORDER_REPLICATE)
        result, _ = self._ocr(padded)
        boxes = []
        for pts, text, score in result or []:
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            boxes.append(Box((min(xs) - PAD + x0) / w, (min(ys) - PAD + y0) / h,
                             (max(xs) - PAD + x0) / w, (max(ys) - PAD + y0) / h, str(text).strip(), float(score)))
        return boxes


def sample_glyph_rgb(frame: np.ndarray, box: Box) -> tuple[int, int, int]:
    """Mean colour of the brightest 15 % of pixels inside a text box: the strokes, not the card behind them."""
    h, w = frame.shape[:2]
    x0, x1 = max(int(box.x0 * w), 0), min(int(np.ceil(box.x1 * w)), w)
    y0, y1 = max(int(box.y0 * h), 0), min(int(np.ceil(box.y1 * h)), h)
    region = frame[y0:y1, x0:x1].reshape(-1, 3).astype(np.float32)
    if region.size == 0:
        return (0, 0, 0)
    lum = region.mean(axis=1)
    top = region[lum >= np.percentile(lum, 85)]
    b, g, r = top.mean(axis=0)  # OpenCV frames are BGR
    return (int(round(r)), int(round(g)), int(round(b)))
