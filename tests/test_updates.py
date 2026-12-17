import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import httpx

from updates import INSTALLER, VERSION, latest, download


class Updates(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.data = {
            "tag_name": "v1.12.0",
            "draft": False,
            "prerelease": False,
            "assets": [
                {
                    "name": INSTALLER,
                    "size": 4,
                    "digest": "sha256:" + hashlib.sha256(b"test").hexdigest(),
                }
            ],
        }
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)

    def test_only_newer_stable(self):
        self.assertEqual(latest(self.data).tag, "v1.12.0")
        for changes in [
            {"tag_name": "v" + VERSION},
            {"tag_name": "v0.1.1"},
            {"draft": True},
            {"prerelease": True},
            {"tag_name": "v1.0.0/other"},
        ]:
            self.assertIsNone(latest({**self.data, **changes}))
        self.data["assets"][0]["digest"] = None
        with self.assertRaises(ValueError):
            latest(self.data)

    async def test_download(self):
        def serve(request):
            if request.url.host == "github.com":
                return httpx.Response(
                    302,
                    headers={
                        "Location": "https://release-assets.githubusercontent.com/release"
                    },
                )
            return httpx.Response(200, content=b"test")

        progress = []
        path = await download(
            latest(self.data),
            self.directory,
            progress.append,
            httpx.MockTransport(serve),
        )
        self.assertEqual(progress[-1], 100)
        self.assertEqual(path.read_bytes(), b"test")

    async def test_wrong_host(self):
        transport = httpx.MockTransport(
            lambda req: httpx.Response(
                302, headers={"Location": "https://elsewhere.example/installer"}
            )
        )
        with self.assertRaises(ValueError):
            await download(latest(self.data), self.directory, lambda _: None, transport)

    async def test_wrong_checksum(self):
        transport = httpx.MockTransport(
            lambda req: httpx.Response(200, content=b"fail")
        )
        with self.assertRaises(ValueError):
            await download(latest(self.data), self.directory, lambda _: None, transport)
