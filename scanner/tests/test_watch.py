import numpy as np

from quest_scanner.watch import Gate, fingerprint


class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


def list_frame(seed=0, h=360, w=640):
    """A dark header band (list screen) with a body that depends on `seed`."""
    f = np.full((h, w, 3), 50, np.uint8)
    rng = np.random.default_rng(seed)
    f[int(0.1 * h):int(0.89 * h), int(0.52 * w):] = rng.integers(30, 200, (int(0.79 * h), w - int(0.52 * w), 3), dtype=np.uint8)
    return f


def test_world_frames_are_never_read():
    g = Gate(Clock())
    bright = np.full((360, 640, 3), 230, np.uint8)
    for _ in range(5):
        assert not g.should_read(bright)


def test_reads_once_when_the_list_stands_still():
    clock, g = Clock(), Gate()
    g.clock = clock
    page = list_frame(1)
    assert not g.should_read(page)  # first sight: cannot tell yet whether it moves
    assert g.should_read(page)  # same picture twice: standing still and new
    for _ in range(5):
        clock.t += 0.4
        assert not g.should_read(page)  # nothing new
    assert g.last_reason == "nothing new"


def test_waits_while_scrolling_then_reads_the_new_page():
    clock = Clock()
    g = Gate(clock)
    a, b = list_frame(1), list_frame(2)
    g.should_read(a)
    assert g.should_read(a)
    clock.t += 0.4
    assert not g.should_read(b)  # a different picture: moving
    assert g.last_reason == "moving"
    clock.t += 0.4
    assert g.should_read(b)  # settled


def test_animated_list_is_read_after_a_while():
    clock = Clock()
    g = Gate(clock)
    reads = 0
    for i in range(40):
        clock.t += 0.4
        reads += g.should_read(list_frame(i))  # never stands still
    assert 3 <= reads <= 5  # forced every few seconds


def test_failed_read_backs_off():
    clock = Clock()
    g = Gate(clock)
    p = list_frame(1)
    g.should_read(p)
    assert g.should_read(p)
    g.read_failed()
    assert not g.should_read(p)
    assert g.last_reason == "cooling down"
    clock.t += 3.5
    assert g.should_read(p)  # after the pause it looks again


def test_fingerprint_shape():
    assert fingerprint(list_frame(1)).shape == (96, 96)
