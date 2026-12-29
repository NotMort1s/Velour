from hashlib import sha256
from pathlib import Path

import pytest

from velour.entrypoints.workbench_updates import (
    ASSET_NAME, SIGNATURE_NAME, RELEASES_PAGE, Asset, Release, WorkbenchUpdates, compatible_release,
)


def release(tag, *, draft=False, digest=None, url=None, signed=True):
    assets = [{
            'name': ASSET_NAME, 'state': 'uploaded', 'size': 3_000_010,
            'digest': 'sha256:' + 'a' * 64 if digest is None else digest,
            'browser_download_url': url or f'{RELEASES_PAGE}/download/{tag}/{ASSET_NAME}',
    }]
    if signed:
        assets.append({
            'name': SIGNATURE_NAME, 'state': 'uploaded', 'size': 256,
            'digest': 'sha256:' + 'b' * 64,
            'browser_download_url': f'{RELEASES_PAGE}/download/{tag}/{SIGNATURE_NAME}',
        })
    return {'tag_name': tag, 'draft': draft, 'assets': assets}


def test_release_selection_rejects_wrong_channel_and_unverified_artifacts():
    rejected = [dict(release('velour-v9.0.0'), prerelease=True), release('v99.0.0'), release('spaceui-v5.0.0', draft=True), release('spaceui-v6.0.0', signed=False),
                release('spaceui-v4.0.0', digest=''), release('spaceui-v3.0.0', url='https://example.com/setup.exe')]
    assert compatible_release(rejected) is None
    verified = compatible_release([*rejected, release('spaceui-v1.2.3'), release('spaceui-v1.4.0')])
    assert verified.version == '1.4.0'
    assert verified.installer.size == 3_000_010 and verified.installer.sha256 == 'a' * 64
    assert verified.signature.size == 256 and verified.signature.sha256 == 'b' * 64


def test_staging_verifies_digest_and_removes_a_corrupt_copy(tmp_path):
    payload = b'MZ' + b't' * 3_000_100
    def download(url, path, *, progress_cb, cancel_check, expected_size):
        assert url == 'fixture' and expected_size == len(payload)
        assert not cancel_check()
        Path(path).write_bytes(payload)
        progress_cb(len(payload), len(payload))
        return True
    detached = b'fixture detached signature'
    signature = Asset('fixture-signature', len(detached), sha256(detached).hexdigest())
    service = WorkbenchUpdates(tmp_path, downloader=download, signature_fetcher=lambda *_: detached)
    try:
        wrong_signature = Release('2.1.0', Asset('fixture', len(payload), 'f' * 64),
                                  Asset(signature.url, signature.size, 'f' * 64))
        with pytest.raises(ValueError, match='发布签名文件'):
            service.download(wrong_signature).result(timeout=5)
        bad = Release('2.1.0', Asset('fixture', len(payload), 'f' * 64), signature)
        with pytest.raises(ValueError, match='SHA-256'):
            service.download(bad).result(timeout=5)
        assert list((tmp_path / 'updates').iterdir()) == []
        good = Release('2.1.0', Asset('fixture', len(payload), sha256(payload).hexdigest()), signature)
        installed = service.download(good).result(timeout=5)
        assert installed.read_bytes() == payload and service.progress() == len(payload)
        assert installed.with_name(SIGNATURE_NAME).read_bytes() == detached
    finally:
        service.close()
