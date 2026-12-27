import pytest

from quest_scanner.reader import CLAIMED, NOT_ACHIEVED, OTHER, colour_class, decide_state, text_state

GREEN = (117, 204, 114)
GREY1 = (144, 138, 122)
GREY2 = (137, 132, 116)
GOLD = (230, 190, 90)


@pytest.mark.parametrize("text,expected", [
    ("Claimed", CLAIMED), ("claimed", CLAIMED), ("Claimd", CLAIMED), ("Clalmed", CLAIMED),
    ("Not achieved", NOT_ACHIEVED), ("Notachieved", NOT_ACHIEVED), ("Not achleved", NOT_ACHIEVED),
    # states the scanner has never seen must never read as one of the two known ones
    ("Claim", OTHER), ("Achieved", OTHER), ("Completed", OTHER), ("", OTHER), ("Go", OTHER),
])
def test_text_state(text, expected):
    assert text_state(text) == expected


def test_colour_class():
    assert colour_class(GREEN) == "green"
    assert colour_class(GREY1) == "grey"
    assert colour_class(GREY2) == "grey"
    assert colour_class(GOLD) == "other"
    assert colour_class(None) is None


def test_words_and_colour_must_agree():
    assert decide_state("Claimed", GREEN) == CLAIMED
    assert decide_state("Not achieved", GREY1) == NOT_ACHIEVED
    assert decide_state("Claimed", GREY1) == OTHER  # a grey 'Claimed' is not believed
    assert decide_state("Not achieved", GREEN) == OTHER
    assert decide_state("Claimed", None) == CLAIMED  # no colour sample (e.g. recorded text only)
    assert decide_state("Claim", GOLD) == OTHER
