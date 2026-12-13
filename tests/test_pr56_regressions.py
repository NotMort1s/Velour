"""Regression cases from the independent PR #56 review; no live networking."""

from pathlib import Path
from types import SimpleNamespace

import pytest

from velour.core import config, task_queue as browse
from velour.core.storage import StorageWriteError
from velour.i18n import locales
from velour.sites import base
from velour.sites.missav import SiteMissAV, enrich_missav_title


def test_legacy_resolution_default_is_preserved_for_cli_and_watcher(monkeypatch):
    monkeypatch.setattr(base, '_resolution_pref', '720')
    monkeypatch.setattr(config, 'get_resolution_pref', lambda: 'highest')
    crawler = base.M3U8Crawler('invalid', silence=True)
    assert crawler._resolution_pref == '720'
    assert base.M3U8Crawler('invalid', silence=True, resolution='480')._resolution_pref == '480'


@pytest.mark.parametrize('template', [
    '{title[99]} {title}', '{title.missing} {title}',
    '{title.__class__} {title}', '{title!r}', '{title:>20}',
    '{title:{code}}', '{} {title}', '{0} {title}',
    '{site}', 'video {site} {site}',
])
def test_filename_template_only_accepts_literal_named_fields(template):
    assert config.normalize_filename_template(template) == '{title}'


def test_missav_url_validation_is_bounded_before_regex(monkeypatch):
    import re
    original = re.match
    seen = []
    def match(pattern, value, *args, **kwargs):
        seen.append(len(value))
        if len(value) > 2048:
            return None  # Do not spend minutes exercising the vulnerable regex.
        return original(pattern, value, *args, **kwargs)
    monkeypatch.setattr(re, 'match', match)
    assert not SiteMissAV.validate_url('https://missav.ai/' + '1' * 100000 + '!')
    assert not seen or max(seen) <= 2048


@pytest.mark.parametrize('title,suffix,tag', [
    ('POW-093 名稱 [無碼流出]', 'uncensored-leak', 'UNCENSORED-LEAK'),
    ('POW-093 名稱 中文字幕', 'chinese-subtitle', 'CHINESE-SUBTITLE'),
    ('POW-093 名稱 英文字幕', 'english-subtitle', 'ENGLISH-SUBTITLE'),
    ('POW-093 名稱 破壞版', 'reducing-mosaic', 'REDUCING-MOSAIC'),
])
def test_missav_variant_survives_code_only_and_code_template(title, suffix, tag):
    value = enrich_missav_title(title, f'https://missav.ai/en/pow-093-{suffix}')
    expected = f'POW-093-{tag}'
    assert base._apply_filename_mode(value, 'code-only') == expected
    assert base._apply_filename_template(value, 'pow-093', 'https://missav.ai/en/pow-093', '{code}') == expected


def test_constructor_timeout_enters_bounded_retry(monkeypatch):
    manager = browse.DownloadManager(auto_retry_count_getter=lambda: 2)
    item = manager.add_item('https://missav.ai/abc-123', state='下載中')
    task = browse._DownloadTask(item.url, 'download', manager._cancel_epoch)
    manager._active[item.url] = task
    monkeypatch.setattr(manager, '_arm_schedule_locked', lambda: None)
    fake = SimpleNamespace(_last_error=ConnectionError('connection timed out'), is_url_vaildate=lambda: False)
    monkeypatch.setattr(browse.M3U8Sites, 'CreateSite', lambda *a, **kw: fake)
    manager._run_download(task)
    assert item.state == '等待重試'
    assert item.retry_count == 1
    assert manager.pending_count == 1


def test_constructor_storage_error_stops_entire_queue(monkeypatch):
    manager = browse.DownloadManager(auto_retry_count_getter=lambda: 2)
    item = manager.add_item('https://missav.ai/abc-123', state='下載中')
    task = browse._DownloadTask(item.url, 'download', manager._cancel_epoch)
    manager._active[item.url] = task
    second = manager.add_item('https://missav.ai/abc-124')
    manager._pending.append(browse._DownloadTask(second.url, 'download', manager._cancel_epoch))
    fake = SimpleNamespace(_last_error=StorageWriteError('output', OSError('device offline'), operation='write'), is_url_vaildate=lambda: False)
    monkeypatch.setattr(browse.M3U8Sites, 'CreateSite', lambda *a, **kw: fake)
    monkeypatch.setattr(manager, '_start_download_thread', lambda task: None)
    manager._run_download(task)
    assert manager.pending_count == 0
    assert second.state == '已取消'
    assert item.state == '未完成'


def test_thai_manual_does_not_claim_unimplemented_thai_output():
    manual = (Path(__file__).parents[1] / 'MANUAL.th.md').read_text(encoding='utf-8')
    assert 'สั่งให้แปลตรงออกมาเป็นภาษาไทยได้ทันที' not in manual
    assert 'ความปลอดภัย 100%' not in manual
