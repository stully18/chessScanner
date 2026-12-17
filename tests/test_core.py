import asyncio
from datetime import date
import json
import os
from pathlib import Path
import unittest
import httpx
import chess
from archive import Archive, day_months, outcome
from engine import Engine
from review import Review, Score, parse, side_for, terminal, classify
from library import row

MONTH = Path(__file__).with_name("month.json").read_bytes()
GAME = "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0"


class ArchiveTests(unittest.IsolatedAsyncioTestCase):
    async def test_cache(self):
        calls = []

        def request(req):
            calls.append(req)
            if len(calls) == 1:
                return httpx.Response(429, headers={"Retry-After": "0"})
            if len(calls) == 2:
                return httpx.Response(200, content=MONTH, headers={"ETag": "game"})
            return httpx.Response(304)

        client = Archive(httpx.MockTransport(request))
        games = await client.get("Stully18", "2026/12")
        self.assertIs(await client.get("stully18", "2026/12"), games)
        self.assertIs(await client.get("stully18", "2026/12", True), games)
        self.assertEqual(calls[-1].headers["If-None-Match"], "game")
        self.assertEqual(
            row(games[0], "stully18")[1:6],
            ("White", "478", "titiloumpaloumpa", "468", "Win"),
        )
        self.assertEqual(row({"rules": "crazyhouse"}, "abc")[2], "—")
        self.assertTrue(row({"rules": "crazyhouse"}, "abc")[-1])

    async def test_boundary(self):
        for response in (
            httpx.Response(200, json={"archives": ["https://evil.test/2025/01"]}),
            httpx.Response(302, headers={"Location": "https://evil.test"}),
            httpx.Response(404),
            httpx.Response(403),
            httpx.Response(200, json={"archives": {}}),
        ):
            client = Archive(httpx.MockTransport(lambda _: response))
            with self.assertRaises(ValueError):
                await client.get("player")
        self.assertIn("2025/01", day_months(date(2025, 1, 1)))
        self.assertEqual(
            list(map(outcome, ["timeout", "timevsinsufficient", "agreed", "other"])),
            ["Loss", "Draw", "Draw", "Unknown"],
        )

    async def test_cancel(self):
        started = asyncio.Event()

        async def reply(req):
            if "/old/" in req.url.path:
                started.set()
                await asyncio.sleep(20)
            return httpx.Response(200, json={"archives": []})

        client = Archive(httpx.MockTransport(reply))
        first = asyncio.create_task(client.get("old"))
        await started.wait()
        first.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await first
        self.assertEqual(await asyncio.wait_for(client.get("new"), 1), [])


class Rules(unittest.TestCase):
    def test_clocks(self):
        game = parse(
            '[TimeControl "600+5"]\n\n1. e4 {[%clk 0:09:55]} e5 {[%clk 0:09:58]} 2. Nf3 *'
        )[0]
        r = Review(game, False)
        self.assertEqual(r.control, "10+5")
        self.assertEqual(r.clocks[0], {True: 600, False: 600})
        self.assertEqual(r.clocks[2], {True: 595, False: 598})
        self.assertEqual(r.clocks[3], {True: None, False: 598})

    def test_replay(self):
        games = parse(
            '[Black "Stully18"]\n\n1. e4 a6 2. e5 d5 3. exd6 *\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O *'
        )
        self.assertEqual(len(games), 2)
        self.assertIs(side_for(games[0], "stully18"), False)
        self.assertIsNone(Review(games[0], False).positions[-1].piece_at(chess.D5))
        self.assertEqual(Review(games[1], True).positions[-1].king(True), chess.G1)
        promotion = Review(
            parse('[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. a8=Q+ *')[0], True
        )
        self.assertEqual(promotion.positions[1].piece_type_at(chess.A8), chess.QUEEN)
        with self.assertRaises(ValueError):
            parse("1. e5 *")
        with self.assertRaises(ValueError):
            parse("invalid")
        self.assertEqual(
            terminal(Review(parse(GAME)[0], False).positions[-1]).display(), "1-0"
        )

    def test_turns(self):
        r = Review(parse(GAME)[0], False)
        self.assertEqual(r.cursor, 0)

        def cp(value):
            return Score(chess.engine.PovScore(chess.engine.Cp(value), True))

        r.scores = {0: cp(0), 1: cp(-500), 2: cp(500)}
        r.update(1)
        r.update(2)
        self.assertEqual(r.jump(1), 1)
        r.seek(2)
        self.assertEqual(r.jump(-1), 1)
        r.vary(r.positions[2], [chess.Move.from_uci("g1f3")])
        self.assertEqual(r.cursor, 2)
        self.assertEqual(len(r.labels), 2)
        r.seek(2)
        self.assertIsNone(r.branch)
        self.assertEqual(classify(cp(0), cp(0), None, True), "Good")


@unittest.skipUnless(os.environ.get("STOCKFISH"), "set STOCKFISH for integration")
class Integration(unittest.IsolatedAsyncioTestCase):
    async def test_review(self):
        r = Review(parse(GAME)[0], False)
        events = []
        done = asyncio.Event()

        def emit(kind, value):
            events.append((kind, value))
            if kind == "status" and (
                value == "Review complete" or "unavailable" in value
            ):
                done.set()

        engine = Engine(emit, 32, 1)
        engine.prioritize(3, 1, r.positions[2])
        task = asyncio.create_task(engine.run(r.positions))
        try:
            await asyncio.wait_for(done.wait(), 45)
            self.assertEqual(events[-1][1], "Review complete")
            self.assertEqual(
                sorted(v[0] for k, v in events if k == "score"), list(range(8))
            )
            self.assertTrue(any(k == "branch" for k, v in events))
            self.assertTrue(any(k == "verified" and v[0] == 6 for k, v in events))
            self.assertIn("1 threads", engine.settings)
            engine.transport.kill()
            await engine.protocol.returncode
            self.assertTrue((await engine.search(chess.Board())).pv)
        finally:
            engine.stop()
            await task
        self.assertIsNone(engine.transport)

    @unittest.skipUnless(
        os.getenv("LONG_GAME"), "set LONG_GAME for full archive fixture"
    )
    async def test_long(self):
        r = Review(parse(json.loads(MONTH)["games"][1]["pgn"])[0], True)
        seen = []

        def emit(kind, data):
            if kind == "score":
                seen.append(data[0])
            if kind == "status" and data == "Review complete":
                engine.stop()

        engine = Engine(emit, 32, 1)
        await asyncio.wait_for(engine.run(r.positions), 240)
        self.assertEqual(seen, list(range(len(r.positions))))
