import asyncio
import threading

from PySide6.QtCore import QObject, Signal

from archive import Archive
from engine import Engine


class Runtime(QObject):
    event = Signal(int, str, object)

    def __init__(self):
        super().__init__()
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.loop.run_forever, daemon=True)
        self.thread.start()
        self.archive = Archive()
        self.engine = self.job = None
        self.lock = asyncio.Lock()
        self.lichess_lock = asyncio.Lock()
        self.lichess_retry = 0
        self.generation = 0

    def submit(self, coro):
        return asyncio.run_coroutine_threadsafe(coro, self.loop)

    async def replace(self, token, positions=None):
        async with self.lock:
            if self.engine:
                self.engine.stop()
                await self.job
                self.engine = self.job = None
            self.generation = token
            if positions:
                self.engine = Engine(
                    lambda kind, value: self.event.emit(token, kind, value)
                )
                self.job = asyncio.create_task(self.engine.run(positions))

    async def focus(self, token, n, revision, branch):
        async with self.lock:
            if token == self.generation and self.engine:
                self.engine.prioritize(n, revision, branch)

    def shutdown(self):
        self.submit(self.replace(-1)).result()
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join()
        self.loop.close()
