from concurrent.futures import Future
from pathlib import Path

import pytest

from uav_downloader.apps import downloads
from uav_downloader.core import config
from uav_downloader.entrypoints.workbench import Workbench
from uav_downloader.entrypoints.workbench_settings import WorkbenchSettings
from uav_downloader.entrypoints.workbench_updates import Asset, Release


@pytest.fixture
def preview(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    try:
        yield app
    finally:
        if not app.closed:
            app.execute('app.shutdown', {})


def test_download_preferences_apply_to_new_tasks_and_keep_old_destinations(preview, tmp_path, monkeypatch):
    first_url = 'https://supjav.com/111.html'
    second_url = 'https://supjav.com/222.html'
    previous = preview.destination
    assert preview.execute('tasks.add', {'urls': [first_url]})[0]['status'] == 'accepted'
    first = preview.snapshot()['rows'][0]
    changed = tmp_path / 'CustomDownloads'
    values = {'download_directory': str(changed), 'minimum_free_gb': 3.5, 'download_concurrency': 3}
    result = preview.execute('settings.save', {'group': 'download', 'values': values})
    assert all(result[key] == value for key, value in values.items())
    assert preview.service.manager.max_concurrent == 3
    assert preview.execute('tasks.add', {'urls': [second_url]})[0]['status'] == 'accepted'
    first_again, second = preview.snapshot()['rows']
    assert first == first_again
    assert first_again['destination'] == previous and second['destination'] == str(changed)
    with pytest.raises(ValueError):
        preview.execute('settings.save', {'group': 'download', 'values': {'minimum_free_gb': 99999}})
    assert preview.execute('settings.get', {})['minimum_free_gb'] == 3.5
    def no_space(_path):
        return type('Disk', (), {'free': 1024})()
    monkeypatch.setattr(downloads.shutil, 'disk_usage', no_space)
    blocked, = preview.execute('tasks.action', {'action': 'start', 'ids': [second['id']]})
    assert not blocked['accepted'] and '3.5 GiB' in blocked['error']
    assert config.get_download_directory() == str(changed)


def test_clipboard_collection_is_opted_in_per_snapshot_and_uses_pending_queue(preview, monkeypatch):
    from uav_downloader.entrypoints import workbench_clipboard

    calls = []
    url = 'https://supjav.com/888010.html'

    def clipboard(sequence):
        calls.append(sequence)
        return (3, f'copied ({url}). {url} https://unsupported.test/private') if sequence != 3 else None

    monkeypatch.setattr(workbench_clipboard, 'changed_text', clipboard)
    assert preview.execute('tasks.snapshot', {})['rows'] == [] and not calls
    preview.execute('settings.save', {'group': 'download', 'values': {'auto_collect_clipboard': False}})
    assert preview.execute('tasks.snapshot', {'collectClipboard': True})['rows'] == [] and not calls
    preview.execute('settings.save', {'group': 'download', 'values': {'auto_collect_clipboard': True}})
    snapshot = preview.execute('tasks.snapshot', {'collectClipboard': True})
    assert snapshot['clipboardAdded'] == 1
    item, = snapshot['rows']
    assert item['url'] == url and item['action'] == 'start'
    assert url in Path(preview.queue).read_text(encoding='utf-8')
    assert 'clipboardAdded' not in preview.execute('tasks.snapshot', {'collectClipboard': True})
    assert calls == [None, 3]


def test_completion_notices_follow_style_and_silent_subscriptions(preview, monkeypatch):
    manager = preview.service.manager
    style = preview.execute('settings.save', {'group': 'notifications', 'values': {
        'notify_on_complete': True, 'completion_notification_style': 'tasks',
    }})
    assert style['completion_notification_style'] == config.get_completion_notification_style() == 'tasks'
    historical = manager.add_item('https://supjav.com/100.html', state='已下載')
    regular = manager.add_item('https://supjav.com/101.html')
    subscription = manager.add_item('https://supjav.com/102.html', task_source='subscription')
    monkeypatch.setattr(config, 'get_subscriber_preferences', lambda: {'subscription_mode': 'silent'})
    assert 'completion' not in preview.snapshot()
    manager._set_state(regular.url, '已下載', error='subtitle error')
    manager._set_state(subscription.url, '已下載')
    assert 'completion' not in preview.snapshot()
    manager._set_state(regular.url, '字幕辨識中', error='')
    manager._set_state(regular.url, '已下載', error='')
    assert preview.snapshot()['completion'] == {'ids': [regular.job_id], 'style': 'tasks'}
    assert regular.job_id != historical.job_id and 'completion' not in preview.snapshot()
    preview.execute('settings.save', {'group': 'notifications', 'values': {'notify_on_complete': False}})
    manager._set_state(manager.add_item('https://supjav.com/103.html').url, '已下載')
    assert 'completion' not in preview.snapshot()


def test_settings_redact_credentials_and_separate_update_startup_policy(preview):
    secret = 'fixture-only-secret'
    result = preview.execute('settings.save', {'group': 'connection', 'values': {
        'proxy_mode': 'manual', 'proxy_url': f'http://tester:{secret}@127.0.0.1:7890',
    }})
    assert result['proxy_url'] == '' and result['proxy_has_credentials']
    assert result['proxy_endpoint'] == 'http://127.0.0.1:7890'
    assert secret not in str(result)
    result = preview.execute('settings.save-site', {'values': {
        'host': 'hanime1.me', 'cookie': secret, 'ua': 'Test Agent',
    }})
    assert result['has_cookie'] and secret not in str(result)

    class Updates:
        def __init__(self):
            self.calls = 0

        def check(self):
            self.calls += 1
            ready = Future()
            asset = Asset('fixture', 0, '')
            ready.set_result(Release('9.8.7', asset, asset))
            return ready

        def close(self):
            pass

    fake = Updates()
    preview.preferences.close()
    preview.preferences = WorkbenchSettings(preview, updates=fake)
    preview.execute('settings.save', {'group': 'updates', 'values': {'disable_auto_update': True}})
    assert preview.execute('updates.startup', {})['status'] == 'disabled'
    assert fake.calls == 0
    manual = preview.execute('updates.check', {})
    assert manual['status'] == 'available' and not manual['automatic'] and fake.calls == 1
    assert preview.execute('updates.startup', {}) == manual


def test_task_history_removal_can_be_undone_and_leaves_files_alone(preview):
    url = 'https://supjav.com/333.html'
    preview.service.manager.add_item(url, state='已下載', dest=preview.destination)
    row = preview.snapshot()['rows'][0]
    product = Path(preview.destination) / 'keep.txt'
    product.parent.mkdir(exist_ok=True)
    product.write_text('preserve', encoding='utf-8')
    removed = preview.execute('tasks.action', {'action': 'remove', 'ids': [row['id']]})
    assert removed == {'count': 1, 'undoable': True}
    assert not preview.snapshot()['rows'] and product.read_text(encoding='utf-8') == 'preserve'
    assert preview.execute('tasks.undo-remove', {}) == {'restored': True}
    assert preview.snapshot()['rows'][0]['id'] == row['id']


def test_tracking_group_refreshes_live_policy_without_changing_updates(preview):
    tracking = preview._tracking()
    values = {'block_links': False, 'block_file_import': True, 'unknown_artist': 'ask',
              'block_browse_single': False, 'block_browse_batch': True, 'subscription_mode': 'off'}
    saved = preview.execute('settings.save', {'group': 'tracking', 'values': values})
    assert all(saved[key] == tracking.settings[key] == value for key, value in values.items())
    with pytest.raises(ValueError):
        preview.execute('settings.save', {'group': 'tracking', 'values': {'disable_auto_update': True}})


def test_workbench_preserves_import_origin_and_single_work_selection(preview, monkeypatch):
    urls = [f'https://supjav.com/{index}.html' for index in range(101, 105)]
    checks = []
    original = preview.service._creator_inputs

    def capture(action, args):
        result = original(action, args)
        checks.extend(result)
        return result

    monkeypatch.setattr(preview.service, '_creator_inputs', capture)
    preview.execute('tasks.submit-draft', {'urls': urls[:2], 'imported': [urls[1]]})
    assert checks[:2] == [(urls[0], 'links'), (urls[1], 'file_import')]
    preview.execute('browse.options', {})
    preview.discovery.known.update({url: {'url': url, 'title': url} for url in urls[2:]})
    preview.execute('browse.select', {'keys': urls[2:]})
    with pytest.raises(ValueError):
        preview.execute('browse.submit', {'keys': urls[2:], 'single': True})
    preview.execute('browse.submit', {'keys': [urls[3]], 'single': True})
    assert preview.discovery.selected == [urls[2]]
    assert (urls[3], 'browse_single') in checks
    assert [row['category'] for row in preview.snapshot()['rows']] == ['queued'] * 3
    for action in ('clear_all', 'cancel_all'):
        with pytest.raises(ValueError):
            preview.execute('tasks.action', {'action': action})
    assert len(preview.snapshot()['rows']) == 3
    preview.execute('tasks.action', {'action': 'clear_all', 'confirmed': True})
    assert not preview.snapshot()['rows']
