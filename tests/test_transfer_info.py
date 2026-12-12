"""Direct fallback and resume context remains visible without claiming quality."""
from types import SimpleNamespace

import pytest

from velour.core.task_queue import DownloadManager, _DownloadTask
from velour.core.transfer_info import TransferInfo, transfer_summary
from velour.i18n import locales


@pytest.mark.parametrize('language', ['en', 'zh', 'zh-Hans', 'ja', 'th'])
def test_direct_summary_distinguishes_requested_quality_and_fallback(language):
    original = locales.get_lang()
    try:
        locales.set_lang(language)
        info = TransferInfo('direct', True, 'full_response')
        message = transfer_summary(info, '720')
        assert locales.T('direct_source_fallback') in message
        assert locales.T('direct_quality_unknown', resolution='720') in message
        assert locales.T('direct_resume_full_response') in message
    finally:
        locales.set_lang(original)


def test_transfer_context_round_trips_and_snapshot_is_immutable(tmp_path):
    manager = DownloadManager()
    item = manager.add_item('https://supjav.com/123.html', state='未完成', dest=str(tmp_path), resolution='720')
    item.transfer_info = TransferInfo('direct', True, 'resuming')
    item.source_height = 720
    item.video_width, item.video_height = 1280, 720
    before, = manager.snapshot_items()
    path = tmp_path / 'queue.csv'
    manager.save_csv(str(path))
    loaded = DownloadManager()
    loaded.load_csv(str(path))
    after, = loaded.snapshot_items()
    assert after.transfer_info == before.transfer_info
    assert after.source_kind == 'direct' and after.source_fallback
    assert after.resume_hint == 'resuming' and after.resolution == '720'
    assert (after.source_height, after.video_width, after.video_height) == (720, 1280, 720)
    item.transfer_info = TransferInfo('direct', False, 'restart_required')
    assert before.resume_hint == 'resuming'


def test_progress_captures_actual_source_context_from_owned_job():
    manager = DownloadManager()
    item = manager.add_item('https://supjav.com/123.html', state='下載中')
    task = _DownloadTask(item.url, 'download', manager.cancellation_epoch, job_id=item.job_id)
    task.job = SimpleNamespace(_progress_unit='bytes', transfer_info=TransferInfo('direct', True, 'full_response'),
                               _direct_source_height=480, _media_descriptor={'kind': 'hls', 'variant': {'height': 1080}})
    manager._active[item.url] = task
    manager._on_context_progress(task, 4, 16, 10)
    row, = manager.snapshot_items()
    assert row.transfer_info == task.job.transfer_info and row.source_height == 480
    manager.cancel_all(cleanup=False)
    assert manager.wait_stopped(timeout=1)


def test_invalid_source_context_is_not_interpreted_as_a_notice():
    info = TransferInfo.from_fields('direct', '1', 'Bearer private-content')
    assert info == TransferInfo('direct', True, '')
    assert TransferInfo.from_fields('unknown-source', '1', 'full_response') == TransferInfo()


def test_saved_probe_notice_does_not_restore_a_fake_running_check(tmp_path):
    manager = DownloadManager()
    item = manager.add_item('https://supjav.com/123.html', state='下載中')
    item.transfer_info = TransferInfo('direct', False, 'checking')
    path = tmp_path / 'checking.csv'
    manager.save_csv(str(path))
    restored = DownloadManager()
    restored.load_csv(str(path))
    row, = restored.snapshot_items()
    assert row.state == '未完成' and row.resume_hint == 'needs_check'
    assert restored.active_count == 0
