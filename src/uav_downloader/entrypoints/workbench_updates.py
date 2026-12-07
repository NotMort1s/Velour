"""Release discovery and staging for the SpaceUI installer channel."""

from dataclasses import dataclass
from hashlib import file_digest
from pathlib import Path
import re
import shutil
from tempfile import mkdtemp
from threading import Event, Lock

from uav_downloader import metadata
from uav_downloader.core import config, updater
from uav_downloader.core.latest_job import LatestJob


ASSET_NAME = 'UAV_Browser_SpaceUI_x64_Setup.exe'
RELEASES_PAGE = f'https://github.com/{metadata.GITHUB_REPOSITORY}/releases'
RELEASES_API = f'https://api.github.com/repos/{metadata.GITHUB_REPOSITORY}/releases'
TAG_PATTERN = re.compile(r'spaceui-v([0-9]+\.[0-9]+\.[0-9]+)')
MAX_INSTALLER_SIZE = 512 * 1024 * 1024


@dataclass(frozen=True)
class Release:
    version: str
    url: str
    size: int
    sha256: str


def compatible_release(releases):
    compatible = []
    for entry in releases:
        if entry.get('draft') or not (tag := TAG_PATTERN.fullmatch(str(entry.get('tag_name', '')))):
            continue
        expected = f'{RELEASES_PAGE}/download/{tag[0]}/{ASSET_NAME}'
        for asset in entry.get('assets') or ():
            digest = re.fullmatch(r'sha256:([0-9a-f]{64})', str(asset.get('digest', '')))
            size = asset.get('size')
            if (asset.get('name') == ASSET_NAME and asset.get('state') == 'uploaded'
                    and asset.get('browser_download_url') == expected and digest
                    and type(size) is int and 3_000_000 < size <= MAX_INSTALLER_SIZE):
                compatible.append(Release(tag[1], expected, size, digest[1]))
                break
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


class WorkbenchUpdates:
    def __init__(self, root, *, checker=fetch_release, downloader=updater.download_asset):
        self.root = Path(root)
        self.checker = checker
        self.downloader = downloader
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
                downloaded = self.downloader(
                    release.url, str(target), progress_cb=progress,
                    cancel_check=self.stop.is_set, expected_size=release.size)
                if self.stop.is_set():
                    raise InterruptedError('下载已取消。')
                if not downloaded:
                    raise RuntimeError('更新安装包下载失败。')
                with target.open('rb') as stream:
                    valid = file_digest(stream, 'sha256').hexdigest() == release.sha256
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
