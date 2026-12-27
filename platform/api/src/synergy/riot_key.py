"""Asks Riot whether RIOT_API_KEY works. Never prints the key."""

import sys

import httpx

from synergy.config import get_settings

URL = "https://sg2.api.riotgames.com/lol/status/v4/platform-data"


def describe(key: str, transport: httpx.BaseTransport | None = None) -> tuple[bool, str]:
    if not key:
        return False, "RIOT_API_KEY is empty. Paste your key into platform/.env and save the file."
    try:
        with httpx.Client(transport=transport, timeout=10) as client:
            answer = client.get(URL, headers={"X-Riot-Token": key})
    except httpx.HTTPError, UnicodeEncodeError:
        return False, "Couldn't ask Riot. Check the connection and that the key was pasted whole."
    if answer.status_code in (401, 403):
        return False, "Riot refused the key. It has expired or was not pasted whole."
    if answer.status_code != 200:
        return False, f"Riot answered {answer.status_code}. Try again in a few minutes."
    limits = answer.headers.get("X-App-Rate-Limit", "")
    small = "100:120" in limits.split(",")
    kind = "a development or personal key" if small else "a production key"
    return True, f"The key works. Its limits ({limits or 'not given'}) are those of {kind}."


def main() -> None:
    ok, said = describe(get_settings().riot_api_key.get_secret_value().strip())
    print(said)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
