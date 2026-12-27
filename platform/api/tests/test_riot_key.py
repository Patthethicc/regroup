import httpx
import pytest

from synergy.riot_key import describe


def answer(status, limit=""):
    return httpx.MockTransport(
        lambda request: httpx.Response(status, headers={"X-App-Rate-Limit": limit})
    )


@pytest.mark.parametrize(
    ("status", "limit", "works", "words"),
    [
        (200, "20:1,100:120", True, "development or personal"),
        (200, "500:10,30000:600", True, "production"),
        (401, "", False, "expired"),
        (403, "", False, "expired"),
        (503, "", False, "503"),
    ],
)
def test_says_what_the_key_is(status, limit, works, words):
    ok, said = describe("RGAPI-secret", answer(status, limit))
    assert ok is works
    assert words in said
    assert "RGAPI-secret" not in said


def test_no_key():
    assert describe("")[0] is False
