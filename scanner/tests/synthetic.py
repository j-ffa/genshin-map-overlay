"""Draws synthetic reputation-list screenshots (no game art, no UID) for end-to-end checks of the real OCR.

The layout follows the English client at 2560x1440: breadcrumb top left, "23/25 Completion Progress" top right,
five cards in the right panel, each with a title, the reward number and a status at the right end.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 2560, 1440
GREEN = (117, 204, 114)
GREY = (144, 138, 122)


def _font(size):
    return ImageFont.load_default(size=size)


def page(region="Mondstadt", category="Mondstadt Quests", counts="23/25", rows=(), w=W, h=H) -> Image.Image:
    """rows: [(title, claimed: bool)]"""
    img = Image.new("RGB", (W, H), (96, 150, 200))  # a plain 'sky' on the left half
    d = ImageDraw.Draw(img)
    d.rectangle([W // 2, 0, W, H], fill=(48, 58, 72))  # dark right panel
    d.text((int(0.07 * W), int(0.032 * H)), f"{region} / {category}", font=_font(40), fill=(235, 230, 215))
    d.text((int(0.527 * W), int(0.018 * H)), counts, font=_font(66), fill=(235, 230, 215))
    d.text((int(0.608 * W), int(0.028 * H)), "Completion Progress", font=_font(44), fill=(225, 210, 170))
    for i, (title, claimed) in enumerate(rows):
        top = int((0.118 + 0.1533 * i) * H)
        d.rectangle([int(0.532 * W), top, int(0.968 * W), top + int(0.129 * H)], fill=(66, 78, 94))
        d.text((int(0.615 * W), top + int(0.018 * H)), title, font=_font(40), fill=(236, 232, 220))
        d.text((int(0.615 * W), top + int(0.075 * H)), "100", font=_font(44), fill=(245, 245, 245))
        label, colour = ("Claimed", GREEN) if claimed else ("Not achieved", GREY)
        d.text((int(0.89 * W), top + int(0.077 * H)), label, font=_font(40), fill=colour)
    if (w, h) != (W, H):
        img = img.resize((w, h), Image.LANCZOS)
    return img


def write_pages(folder, size=(W, H)) -> list[Path]:
    """Two pages of a made-up 8-quest 'Liyue' list (names from the real reputation list)."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    a = [("Will of Stone", True), ("A Quiet Day in Liyue Harbor", True), ("...What Do Adventurers Do Again?", False),
         ("Another Horizon of Adventure", True)]
    paths = []
    for n, rows in enumerate([a, a[:2]]):
        p = folder / f"liyue-{n}.png"
        page("Liyue", "Liyue Quests", "3/8", rows, *size).save(p)
        paths.append(p)
    return paths
