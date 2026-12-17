"""Opt-in installation of stable releases from the official GitHub repository."""

import asyncio
from contextlib import suppress
import hashlib
from dataclasses import dataclass
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp

import httpx
from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import QMessageBox, QProgressDialog, QPushButton

VERSION = "0.2.1"
REPO = "stully18/chessScanner"
API = f"https://api.github.com/repos/{REPO}/releases/latest"
INSTALLER = "chessScanner-Setup-x64.exe"
LIMIT = 400 * 1024**2
HEADERS = {"User-Agent": f"chessScanner/{VERSION}"}


@dataclass(frozen=True)
class Release:
    tag: str
    size: int
    sha256: str

    @property
    def url(self):
        return f"https://github.com/{REPO}/releases/download/{self.tag}/{INSTALLER}"


def latest(data):
    tag = data["tag_name"]
    if (
        data["draft"]
        or data["prerelease"]
        or not re.fullmatch(r"v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}", tag)
    ):
        return None
    if tuple(map(int, tag[1:].split("."))) <= tuple(map(int, VERSION.split("."))):
        return None
    for asset in data["assets"]:
        if asset["name"] != INSTALLER:
            continue
        digest = asset.get("digest") or ""
        if (
            not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
            or not 0 < asset["size"] <= LIMIT
        ):
            raise ValueError("Invalid installer metadata")
        return Release(tag, asset["size"], digest[7:])
    raise ValueError("Missing Windows installer")


async def check(transport=None):
    async with httpx.AsyncClient(
        headers=HEADERS, timeout=8, transport=transport
    ) as client:
        response = await client.get(API)
        response.raise_for_status()
        return latest(response.json())


async def download(release, directory, progress, transport=None):
    path = directory / INSTALLER
    digest = hashlib.sha256()
    size = 0
    url = release.url
    async with httpx.AsyncClient(
        headers=HEADERS, timeout=30, transport=transport
    ) as client:
        for _ in range(3):
            async with client.stream("GET", url) as response:
                if response.has_redirect_location:
                    url = response.next_request.url
                    if (
                        url.scheme != "https"
                        or url.host
                        not in (
                            "release-assets.githubusercontent.com",
                            "objects.githubusercontent.com",
                        )
                        or url.port
                        or url.userinfo
                    ):
                        raise ValueError("Unexpected redirect")
                    continue
                response.raise_for_status()
                with path.open("xb") as out:
                    async for chunk in response.aiter_bytes(262144):
                        size += len(chunk)
                        if size > release.size:
                            raise ValueError("Unexpected installer size")
                        out.write(chunk)
                        digest.update(chunk)
                        progress(size * 100 // release.size)
                if size != release.size or digest.hexdigest() != release.sha256:
                    raise ValueError("Installer checksum mismatch")
                return path
    raise ValueError("Too many redirects")


class UpdateButton(QPushButton):
    checked = Signal(object, bool)
    ready = Signal(object)
    progress = Signal(int)

    def __init__(self, runtime):
        super().__init__("Check for updates")
        self.setToolTip(f"chessScanner {VERSION} · Check GitHub for updates")
        self.runtime = runtime
        self.release = None
        self.task = None
        self.dialog = None
        self.checked.connect(self.show_release)
        self.ready.connect(self.install)
        self.clicked.connect(self.request)

    def start(self, manual=False):
        self.setEnabled(False)

        async def worker():
            try:
                result = await asyncio.wait_for(check(), 15)
            except (
                httpx.HTTPError,
                TimeoutError,
                KeyError,
                TypeError,
                ValueError,
                AttributeError,
            ):
                result = False
            self.checked.emit(result, manual)

        self.task = self.runtime.submit(worker())

    def show_release(self, result, manual):
        self.setEnabled(True)
        if result:
            self.release = result
            self.setText(f"Update to {result.tag}")
            self.setObjectName("primary")
            self.style().unpolish(self)
            self.style().polish(self)
            if manual:
                self.request()
        elif manual:
            if result is False:
                QMessageBox.warning(
                    self,
                    "Update check",
                    "Could not check GitHub. Try again when online.",
                )
            else:
                QMessageBox.information(
                    self, "Update check", f"You're up to date (v{VERSION})."
                )

    def request(self):
        if not self.release:
            self.start(True)
            return
        release = self.release
        if (
            QMessageBox.question(
                self,
                "Update chessScanner",
                f"Download {release.tag} ({release.size / 1e6:.0f} MB) from GitHub and restart chessScanner?\n\nThe installer includes Stockfish. Restarting clears this session.",
                QMessageBox.Yes | QMessageBox.No,
                QMessageBox.No,
            )
            != QMessageBox.Yes
        ):
            return
        self.dialog = QProgressDialog(
            f"Downloading {release.tag}…", "Cancel", 0, 100, self.window()
        )
        self.dialog.setWindowModality(Qt.ApplicationModal)
        self.dialog.setAutoClose(False)
        self.dialog.setAutoReset(False)
        self.dialog.setWindowTitle("Update chessScanner")
        self.dialog.canceled.connect(self.cancel)
        self.progress.connect(self.dialog.setValue)
        self.dialog.show()
        self.setEnabled(False)
        self.task = self.runtime.submit(self.fetch(release))

    async def fetch(self, release):
        directory = None
        path = None
        try:
            directory = Path(mkdtemp(prefix="chessScanner-"))
            path = await asyncio.wait_for(
                download(release, directory, self.progress.emit), 600
            )
        except (httpx.HTTPError, ValueError, OSError):
            pass
        finally:
            if directory and path is None:
                with suppress(OSError):
                    (directory / INSTALLER).unlink(missing_ok=True)
                    directory.rmdir()
        self.ready.emit(path)

    def cancel(self):
        if self.task:
            self.task.cancel()
        if self.dialog:
            self.dialog.deleteLater()
            self.dialog = None
        self.setEnabled(True)

    def install(self, path):
        if not self.dialog:
            return
        self.dialog.close()
        self.cancel()
        if path:
            try:
                subprocess.Popen(
                    [str(path), "/SP-", "/SILENT", "/NORESTART", "/RESTARTAPP=1"],
                    cwd=str(path.parent),
                )
            except OSError:
                QMessageBox.warning(
                    self,
                    "Update failed",
                    "Windows could not start the installer. Your current version is unchanged.",
                )
                return
            self.window().close()
        else:
            QMessageBox.warning(
                self,
                "Update failed",
                "Could not download and verify the installer. Your current version is unchanged.",
            )
