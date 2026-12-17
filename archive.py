"""Public archive access. All mutable state belongs to one asyncio loop."""

import asyncio
import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime

import httpx

ORIGIN = "https://api.chess.com"
USER_AGENT = "chessScanner/1.0 (https://github.com/stully18/chessScanner)"
DRAWS = {
    "agreed",
    "repetition",
    "stalemate",
    "insufficient",
    "50move",
    "timevsinsufficient",
    "draw",
    "threecheckdraw",
}
LOSSES = {
    "checkmated",
    "timeout",
    "resigned",
    "lose",
    "abandoned",
    "kingofthehill",
    "threecheck",
    "bughousepartnerlose",
}


def player_key(name):
    key = name.strip().lower()
    if not re.fullmatch(r"[a-z0-9_-]+", key):
        raise ValueError("Enter a Chess.com username.")
    return key


def outcome(code):
    if code == "win":
        return "Win"
    if code in LOSSES:
        return "Loss"
    if code in DRAWS:
        return "Draw"
    return "Unknown"


def day_months(day):
    bounds = [
        datetime.combine(day + timedelta(days=i), datetime.min.time()).astimezone(
            UTC
        )
        for i in (0, 1)
    ]
    return {
        d.strftime("%Y/%m") for d in (bounds[0], bounds[1] - timedelta(microseconds=1))
    }


def retry_delay(value, fallback):
    if not value:
        return fallback
    try:
        return max(0, int(value))
    except ValueError:
        try:
            return max(
                0,
                (
                    parsedate_to_datetime(value) - datetime.now(UTC)
                ).total_seconds(),
            )
        except (TypeError, ValueError, OverflowError):
            return fallback


class Archive:
    def __init__(self, transport=None):
        self.lock = asyncio.Lock()
        self.cache = {}
        self.transport = transport
        self.resume = 0

    async def get(self, player, part="archives", refresh=False):
        key = player_key(player)
        base = f"{ORIGIN}/pub/player/{key}/games/"
        pattern = re.escape(base) + r"([0-9]{4}/(?:0[1-9]|1[0-2]))"
        url = base + part
        if part != "archives" and not re.fullmatch(pattern + r"(?:/pgn)?", url):
            raise ValueError("Invalid archive path.")
        async with self.lock:
            cached = self.cache.get(url)
            if cached and not refresh:
                return cached[0]
            headers = {"User-Agent": USER_AGENT}
            if cached:
                headers.update(cached[1])
            async with httpx.AsyncClient(
                transport=self.transport, timeout=15, headers=headers
            ) as client:
                for attempt in range(3):
                    await asyncio.sleep(
                        max(0, self.resume - asyncio.get_running_loop().time())
                    )
                    try:
                        async with asyncio.timeout(35):
                            target = url
                            for _ in range(4):
                                response = await client.get(target)
                                if not response.has_redirect_location:
                                    break
                                target = str(response.next_request.url)
                                if target.rstrip("/").lower() != url:
                                    raise ValueError("Unsafe archive redirect.")
                            else:
                                raise ValueError("Too many redirects.")
                    except (httpx.RequestError, TimeoutError) as exc:
                        if attempt == 2:
                            raise ValueError(
                                "Network or proxy failure. Check your connection."
                            ) from exc
                        await asyncio.sleep(2**attempt)
                        continue
                    code = response.status_code
                    if code == 304 and cached:
                        return cached[0]
                    if code in (429, 408) or 500 <= code < 600:
                        delay = retry_delay(
                            response.headers.get("retry-after"), 2**attempt
                        )
                        self.resume = asyncio.get_running_loop().time() + delay
                        if attempt == 2 or delay > 30:
                            raise ValueError(
                                f"Chess.com HTTP {code}. Retry in {delay:.0f} seconds."
                            )
                        continue
                    if code == 404:
                        raise ValueError("Player or archive not found (404).")
                    if code == 403:
                        raise ValueError("Access denied by Chess.com or proxy (403).")
                    if code != 200:
                        raise ValueError(f"Unexpected response ({code}).")
                    value = await asyncio.to_thread(
                        self.decode, response, part, pattern
                    )
                    validators = {
                        k: response.headers[h]
                        for k, h in (
                            ("If-None-Match", "etag"),
                            ("If-Modified-Since", "last-modified"),
                        )
                        if h in response.headers
                    }
                    self.cache[url] = value, validators
                    return value

    @staticmethod
    def decode(response, part, pattern):
        try:
            if part.endswith("/pgn"):
                if response.content.strip() and not response.text.lstrip(
                    "\ufeff \r\n"
                ).startswith("["):
                    raise ValueError
                return response.content
            field = "archives" if part == "archives" else "games"
            items = response.json()[field]
            if not isinstance(items, list):
                raise ValueError
            if field == "archives":
                return sorted(
                    {re.fullmatch(pattern, item.lower()).group(1) for item in items},
                    reverse=True,
                )
            for g in items:
                if not isinstance(g, dict):
                    raise ValueError
                for color in ("white", "black"):
                    side = g.get(color, {})
                    if not isinstance(side, dict) or not all(
                        isinstance(side.get(k, ""), str) for k in ("username", "result")
                    ):
                        raise ValueError
                if g.get("end_time") is not None:
                    datetime.fromtimestamp(g["end_time"])
                for k in ("url", "pgn", "rules", "time_class", "time_control"):
                    if g.get(k) is not None and not isinstance(g[k], str):
                        raise ValueError
            return items
        except (
            KeyError,
            ValueError,
            TypeError,
            AttributeError,
            OSError,
            OverflowError,
        ) as exc:
            raise ValueError("Incompatible Chess.com response.") from exc
