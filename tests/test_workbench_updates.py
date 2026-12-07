from hashlib import sha256
from pathlib import Path

import pytest

from uav_downloader.entrypoints.workbench_updates import (
    ASSET_NAME, RELEASES_PAGE, Release, WorkbenchUpdates, compatible_release,
)


def release(tag, *, draft=False, digest=None, url=None):
    return {
        'tag_name': tag, 'draft': draft,
        'assets': [{
            'name': ASSET_NAME, 'state': 'uploaded', 'size': 3_000_010,
            'digest': 'sha256:' + 'a' * 64 if digest is None else digest,
            'browser_download_url': url or f'{RELEASES_PAGE}/download/{tag}/{ASSET_NAME}',
        }],
    }


def test_release_selection_rejects_wrong_channel_and_unverified_artifacts():
    rejected = [release('v99.0.0'), release('spaceui-v5.0.0', draft=True),
                release('spaceui-v4.0.0', digest=''), release('spaceui-v3.0.0', url='https://example.com/setup.exe')]
    assert compatible_release(rejected) is None
    verified = compatible_release([*rejected, release('spaceui-v1.2.3'), release('spaceui-v1.4.0')])
    assert verified.version == '1.4.0'
    assert verified.size == 3_000_010 and verified.sha256 == 'a' * 64


def test_staging_verifies_digest_and_removes_a_corrupt_copy(tmp_path):
    payload = b'MZ' + b't' * 3_000_100
    def download(url, path, *, progress_cb, cancel_check, expected_size):
        assert url == 'fixture' and expected_size == len(payload)
        assert not cancel_check()
        Path(path).write_bytes(payload)
        progress_cb(len(payload), len(payload))
        return True
    service = WorkbenchUpdates(tmp_path, downloader=download)
    try:
        bad = Release('2.1.0', 'fixture', len(payload), 'f' * 64)
        with pytest.raises(ValueError, match='SHA-256'):
            service.download(bad).result(timeout=5)
        assert list((tmp_path / 'updates').iterdir()) == []
        good = Release('2.1.0', 'fixture', len(payload), sha256(payload).hexdigest())
        installed = service.download(good).result(timeout=5)
        assert installed.read_bytes() == payload and service.progress() == len(payload)
    finally:
        service.close()
