"""Release discovery and staging for the SpaceUI installer channel."""

from dataclasses import dataclass
from hashlib import file_digest, sha256
from pathlib import Path
import re
import shutil
from tempfile import mkdtemp
from threading import Event, Lock

from velour import metadata
from velour.core import config, updater
from velour.core.latest_job import LatestJob


ASSET_NAME = 'Velour_x64_Setup.exe'
SIGNATURE_NAME = ASSET_NAME + '.sig'
RELEASES_PAGE = f'https://github.com/{metadata.GITHUB_REPOSITORY}/releases'
RELEASES_API = f'https://api.github.com/repos/{metadata.GITHUB_REPOSITORY}/releases'
TAG_PATTERN = re.compile(r'(?:velour-v|spaceui-v)([0-9]+\.[0-9]+\.[0-9]+)')
MAX_INSTALLER_SIZE = 512 * 1024 * 1024
MAX_SIGNATURE_SIZE = 4096


@dataclass(frozen=True)
class Asset:
    url: str
    size: int
    sha256: str


@dataclass(frozen=True)
class Release:
    version: str
    installer: Asset
    signature: Asset


def _asset(entry, name, minimum, maximum):
    expected = f"{RELEASES_PAGE}/download/{entry['tag_name']}/{name}"
    for asset in entry.get('assets') or ():
        digest = re.fullmatch(r'sha256:([0-9a-f]{64})', str(asset.get('digest', '')))
        size = asset.get('size')
        if (asset.get('name') == name and asset.get('state') == 'uploaded'
                and asset.get('browser_download_url') == expected and digest
                and type(size) is int and minimum <= size <= maximum):
            return Asset(expected, size, digest[1])
    return None


def compatible_release(releases):
    compatible = []
    for entry in releases:
        if entry.get('draft') or entry.get('prerelease') or not (tag := TAG_PATTERN.fullmatch(str(entry.get('tag_name', '')))):
            continue
        installer = _asset(entry, ASSET_NAME, 3_000_001, MAX_INSTALLER_SIZE)
        signature = _asset(entry, SIGNATURE_NAME, 1, MAX_SIGNATURE_SIZE)
        if installer and signature:
            compatible.append(Release(tag[1], installer, signature))
    return max(compatible, key=lambda item: updater.parse_version(item.version), default=None)


def fetch_release():
    with updater._session() as session:
        response = session.get(
            RELEASES_API, params={'per_page': 100}, timeout=10,
            headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'UAV-Browser-SpaceUI',
                     'X-GitHub-Api-Version': '2022-11-28'},
            **config.proxy_request_kwargs())
        response.raise_for_status()
        return compatible_release(response.json())


def fetch_signature(asset, cancel_check):
    with updater._session() as session, session.get(
            asset.url, stream=True, timeout=10, **config.proxy_request_kwargs()) as response:
        response.raise_for_status()
        content = bytearray()
        for chunk in response.iter_content(chunk_size=MAX_SIGNATURE_SIZE):
            if cancel_check():
                raise InterruptedError('下载已取消。')
            if len(content) + len(chunk) > asset.size:
                raise ValueError('发布签名文件超过预期大小。')
            content.extend(chunk)
    return bytes(content)


class WorkbenchUpdates:
    def __init__(self, root, *, checker=fetch_release, downloader=updater.download_asset,
                 signature_fetcher=fetch_signature):
        self.root = Path(root)
        self.checker = checker
        self.downloader = downloader
        self.signature_fetcher = signature_fetcher
        self.worker = LatestJob()
        self.stop = Event()
        self.progress_lock = Lock()
        self._progress = 0

    def check(self):
        return self.worker.submit(self.checker)

    def progress(self):
        with self.progress_lock:
            return self._progress

    def cancel(self):
        self.stop.set()

    def download(self, release):
        self.stop.clear()
        with self.progress_lock:
            self._progress = 0

        def progress(done, _total):
            with self.progress_lock:
                self._progress = done

        def stage():
            base = self.root / 'updates'
            base.mkdir(exist_ok=True)
            folder = Path(mkdtemp(prefix='spaceui-', dir=base))
            target = folder / ASSET_NAME
            completed = False
            try:
                signature = self.signature_fetcher(release.signature, self.stop.is_set)
                if (len(signature) != release.signature.size
                        or sha256(signature).hexdigest() != release.signature.sha256):
                    raise ValueError('发布签名文件未通过 SHA-256 校验。')
                (folder / SIGNATURE_NAME).write_bytes(signature)
                installer = release.installer
                downloaded = self.downloader(
                    installer.url, str(target), progress_cb=progress,
                    cancel_check=self.stop.is_set, expected_size=installer.size)
                if self.stop.is_set():
                    raise InterruptedError('下载已取消。')
                if not downloaded:
                    raise RuntimeError('更新安装包下载失败。')
                with target.open('rb') as stream:
                    valid = file_digest(stream, 'sha256').hexdigest() == installer.sha256
                if not valid:
                    raise ValueError('更新安装包未通过 SHA-256 校验。')
                completed = True
                return target
            finally:
                if not completed:
                    shutil.rmtree(folder)

        return self.worker.submit(stage)

    def close(self):
        self.cancel()
        self.worker.close()
