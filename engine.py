import asyncio
import os
import subprocess
import sys
from pathlib import Path

import chess.engine

from review import TURNS, Score, classify, terminal

BINARY = "stockfish-windows-x86-64-universal.exe"
LIMIT = 4 * 1024**3


def executable():
    if getattr(sys, "frozen", False):
        return str(Path(sys.executable).parent / "stockfish" / BINARY)
    return os.environ.get("STOCKFISH", "stockfish")


def memory_job(pid):
    import win32api
    import win32con
    import win32job

    job = win32job.CreateJobObject(None, f"chessScanner-{pid}")
    kind = win32job.JobObjectExtendedLimitInformation
    info = win32job.QueryInformationJobObject(job, kind)
    info["BasicLimitInformation"]["LimitFlags"] = (
        win32job.JOB_OBJECT_LIMIT_JOB_MEMORY
        | win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    )
    info["JobMemoryLimit"] = LIMIT
    win32job.SetInformationJobObject(job, kind, info)
    process = win32api.OpenProcess(
        win32con.PROCESS_SET_QUOTA | win32con.PROCESS_TERMINATE, False, pid
    )
    win32job.AssignProcessToJobObject(job, process)
    if win32job.QueryInformationJobObject(job, kind)["JobMemoryLimit"] != LIMIT:
        raise RuntimeError("4 GiB engine memory limit unavailable.")
    return job


class Engine:
    def __init__(self, emit, hash_mb=1024, threads=None):
        self.emit = emit
        self.threads = threads or max(1, (os.cpu_count() or 1) // 2)
        self.hash_mb = hash_mb
        self.transport = self.job = self.protocol = None
        self.focus = 0
        self.interactive = None
        self.wake = asyncio.Event()
        self.stopping = False
        self.active = None
        self.settings = ""

    def prioritize(self, n, revision, branch):
        self.focus = n
        self.interactive = (revision, branch) if branch is not None else None
        self.wake.set()

    def stop(self):
        self.stopping = True
        self.wake.set()
        if self.active:
            self.active.stop()

    async def start(self):
        opts = (
            {"creationflags": subprocess.CREATE_NO_WINDOW}
            if sys.platform == "win32"
            else {}
        )
        self.transport, self.protocol = await chess.engine.UciProtocol.popen(
            executable(), **opts
        )
        if sys.platform == "win32":
            try:
                self.job = memory_job(self.transport.get_pid())
            except Exception as exc:
                raise RuntimeError(f"Cannot enforce 4 GiB limit: {exc}") from exc
        p = self.protocol
        await p.initialize()
        config = {
            "Threads": min(self.threads, p.options["Threads"].max),
            "Hash": min(self.hash_mb, p.options["Hash"].max),
        }
        if "UCI_ShowWDL" in p.options:
            config["UCI_ShowWDL"] = True
        await p.configure(config)
        await p.ping()
        self.settings = f"{p.id.get('name')} · {config['Threads']} threads · {config['Hash']} MiB · 120/500 ms"
        self.emit("settings", self.settings)

    async def close(self):
        if self.transport:
            try:
                await asyncio.wait_for(self.protocol.quit(), 1)
            except Exception:
                if self.transport.get_returncode() is None:
                    self.transport.kill()
            finally:
                self.transport.close()
                self.job = self.transport = self.protocol = None

    async def search(self, b, seconds=0.12, move=None):
        end = terminal(b)
        if end:
            return end
        for attempt in range(2):
            try:
                if not self.protocol:
                    await asyncio.wait_for(self.start(), 20)
                if self.stopping:
                    raise asyncio.CancelledError
                async with asyncio.timeout(seconds + 5):
                    self.active = await self.protocol.analysis(
                        b,
                        chess.engine.Limit(time=seconds),
                        root_moves=[move] if move else None,
                    )
                    await self.active.wait()
                    if self.stopping:
                        raise asyncio.CancelledError
                    info = self.active.info
                    return Score(
                        info["score"],
                        info.get("depth", 0),
                        tuple(info["pv"]),
                        info.get("wdl"),
                    )
            except (chess.engine.EngineError, TimeoutError, KeyError, BrokenPipeError):
                await self.close()
                if attempt:
                    raise RuntimeError(
                        "Stockfish failed twice. Reopen the game to retry."
                    )
            finally:
                self.active = None

    async def run(self, positions):
        pending = set(range(len(positions)))
        scores = {}
        candidates = None
        try:
            while not self.stopping:
                self.wake.clear()
                if self.interactive:
                    revision, b = self.interactive
                    self.interactive = None
                    self.emit("branch", (revision, await self.search(b, 0.5)))
                elif pending:
                    n = min(
                        pending,
                        key=lambda i: (
                            i not in (self.focus, self.focus - 1),
                            abs(i - self.focus)
                            if i in (self.focus, self.focus - 1)
                            else i,
                        ),
                    )
                    scores[n] = await self.search(positions[n])
                    pending.remove(n)
                    self.emit("score", (n, scores[n]))
                else:
                    if candidates is None:
                        candidates = {
                            i
                            for i in range(1, len(positions))
                            if classify(
                                scores[i - 1],
                                scores[i],
                                positions[i].peek(),
                                positions[i - 1].turn,
                            )
                            in TURNS
                        }
                    if candidates:
                        n = self.focus if self.focus in candidates else min(candidates)
                        self.emit("status", f"Refining · {len(candidates)} remaining")
                        b = positions[n - 1]
                        best = await self.search(b, 0.5)
                        move = positions[n].peek()
                        played = terminal(positions[n]) or (
                            best
                            if best.pv[0] == move
                            else await self.search(b, 0.5, move)
                        )
                        self.emit("verified", (n, best, played))
                        candidates.remove(n)
                    else:
                        self.emit("status", "Review complete")
                        await self.wake.wait()
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            self.emit("status", f"Analysis unavailable · {exc}")
        finally:
            await self.close()
