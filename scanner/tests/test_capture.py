import cv2
import numpy as np

from quest_scanner.capture import aspect_warning, folder_frames


def test_aspect_warning():
    assert aspect_warning(2560, 1440) is None
    assert aspect_warning(1920, 1080) is None
    assert aspect_warning(1280, 720) is None
    assert aspect_warning(2560, 1080) is not None  # ultrawide
    assert aspect_warning(1600, 1200) is not None
    assert aspect_warning(0, 0) is None


def test_folder_frames_reads_images_in_name_order_and_non_ascii_names(tmp_path):
    for name, v in (("b.png", 20), ("a.png", 10), ("\u00fcber.png", 30)):
        ok, buf = cv2.imencode(".png", np.full((8, 8, 3), v, np.uint8))
        (tmp_path / name).write_bytes(buf.tobytes())
    (tmp_path / "broken.png").write_bytes(b"nope")
    (tmp_path / "readme.txt").write_text("x")
    names = [n for n, _ in folder_frames(tmp_path)]
    assert names == ["a.png", "b.png", "\u00fcber.png"]
