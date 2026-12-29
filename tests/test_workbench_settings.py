from concurrent.futures import Future
from pathlib import Path

import pytest

from velour.apps import downloads
from velour.core import config
from velour.entrypoints.workbench import Workbench
from velour.entrypoints.workbench_settings import WorkbenchSettings
from velour.entrypoints.workbench_updates import Asset, Release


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
    from velour.entrypoints import workbench_clipboard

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
    assert result['cookie_preview'] == 'fixt…cret' and result['cookie_length'] == len(secret)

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


def test_previous_picks_are_explicit_and_unavailable_rows_survive(preview):
    from velour.core.browse_draft import read_draft, save_draft

    path = Path(preview.queue).with_suffix('.browse-draft.csv')
    save_draft(path, [{'url': 'https://supjav.com/123.html', 'title': 'valid'},
                      {'url': 'https://example.invalid/123', 'title': 'missing'}])
    options = preview.execute('browse.options', {})
    assert not options['current'] and options['unavailable'] == ['missing']
    restored = preview.execute('browse.previous', {'action': 'restore'})
    assert len(restored['current']) == 1 and restored['unavailable'] == ['missing']
    preview.execute('browse.select', {'keys': []})
    preview.discovery.persist()
    assert [row['title'] for row in read_draft(path)] == ['missing']
    preview.execute('browse.previous', {'action': 'discard'})
    assert not read_draft(path)


def test_review_protects_membership_and_supports_mixed_alias_decisions(preview):
    tracking = preview._tracking()
    tracking.settings['subscription_mode'] = 'off'
    source = tracking.source
    rows = [dict(artist=name, artist_source=f'https://hanime1.me/search?query={name}')
            for name in ('Existing', 'Alias', 'Alpha', 'Beta')]
    source.apply([dict(rows[0], list='black')])
    owner = source.view()['authors'][0]
    tracking.review = tracking._review(rows)['review']
    assert tracking.review[0]['membership'] == 'black'
    with pytest.raises(ValueError):
        tracking.execute('apply', {'target': 'white', 'candidates': [tracking.review[0]['candidate']]})
    with pytest.raises(ValueError):
        source.apply([dict(rows[0], list='white', unlisted_only=True)])
    choices = {row['candidate']: action for row, action in zip(tracking.review[1:],
               ('alias:' + owner['id'], 'white', 'black'))}
    tracking.execute('apply', {'choices': choices})
    tracking.active.result(5)
    authors = {row['name']: row for row in source.view()['authors']}
    assert authors['Existing']['list'] == 'black' and authors['Existing']['source_count'] == 2
    assert authors['Alpha']['list'] == 'white' and authors['Beta']['list'] == 'black'


def test_creator_confirmation_is_consumed_once(preview, monkeypatch):
    url = 'https://supjav.com/123.html'
    preview.execute('tasks.add', {'urls': [url]})
    preview.execute('tasks.action', {'action': 'pause_all'})
    row = preview.snapshot()['rows'][0]
    monkeypatch.setattr(preview.service.subscriber, 'entry_verdict',
                        lambda url, entry, allow_unknown=False: '' if allow_unknown else 'confirm_creator')
    for answer in (False, True):
        preview.execute('tasks.action', {'action': 'start', 'ids': [row['id']]})
        question = preview.snapshot()['question']
        assert question['url'] == url
        params = dict(token=question['token'], accepted=answer)
        assert preview.execute('tasks.confirm-creator', params)['accepted'] == answer
        assert preview.snapshot()['question'] is None
        with pytest.raises(ValueError):
            preview.execute('tasks.confirm-creator', params)
    with pytest.raises(ValueError):
        preview.execute('tasks.action', {'action': 'remove', 'ids': [row['id']]})
    preview.execute('tasks.action', {'action': 'remove', 'ids': [row['id']], 'confirmed': True})
    assert not preview.snapshot()['rows']


def test_cross_page_scan_reuses_current_page_and_stops_on_repeat(preview):
    preview.execute('browse.options', {})
    discovery = preview.discovery
    pages = []

    def fetch(site, base, query, page, language, cancel_check):
        pages.append(page)
        return {'categories': [], 'videos': [{'url': f'https://supjav.com/{min(page, 3)}.html'}]}

    discovery.fetcher = fetch
    revision = discovery.load({'site': 'SupJav', 'page': 2})['revision']
    discovery.pending.result(3)
    discovery.status(revision)
    scan = discovery.start_scan(revision)
    discovery.scan.result(3)
    result = discovery.scan_status(scan)
    assert pages == [2, 1, 3, 4]
    assert len(result['videos']) == 3 and result['reason'] == 'repeat'
    discovery.load({'site': 'SupJav', 'page': 1})
    assert discovery.scan_status(scan)['status'] == 'stale'


def test_background_import_and_site_order(preview, tmp_path):
    import time

    order = preview.execute('settings.get', {})['browse_site_order'][::-1]
    preview.execute('settings.save', {'group': 'connection', 'values': {'browse_site_order': order}})
    assert preview.execute('browse.options', {})['sites'] == order
    links = tmp_path / 'links.txt'
    links.write_text('https://supjav.com/111.html', encoding='utf8')
    result = preview.execute('tasks.import-files', {'paths': [str(links), str(tmp_path)]})
    assert result == {'lists': 1, 'videos': 0, 'skipped': 1}
    deadline = time.monotonic() + 5
    while not preview.snapshot()['rows'] and time.monotonic() < deadline:
        time.sleep(.01)
    assert preview.snapshot()['rows'][0]['action'] == 'start'


def test_scan_cancel_does_not_replace_current_listing(preview):
    from threading import Event

    preview.execute('browse.options', {})
    discovery = preview.discovery
    blocked, release = Event(), Event()

    def fetch(site, base, query, page, language, cancel_check):
        if page == 2:
            blocked.set()
            release.wait(3)
            assert cancel_check()
            return {'videos': [], 'categories': []}
        return {'videos': [{'url': 'https://supjav.com/123.html'}], 'categories': []}

    discovery.fetcher = fetch
    revision = discovery.load({'site': 'SupJav'})['revision']
    discovery.pending.result(3)
    initial = discovery.status(revision)
    scan = discovery.start_scan(revision)
    assert blocked.wait(3)
    discovery.scan_status(dict(scan, cancel=True))
    release.set()
    discovery.scan.result(3)
    assert discovery.scan_status(scan)['reason'] == 'cancel'
    assert discovery.status(revision) == initial


def test_live_filter_and_card_removal(preview, monkeypatch):
    from velour.sites.hanime1 import Hanime1Browser

    preview.execute('browse.options', {})
    browser = preview.discovery
    monkeypatch.setattr(Hanime1Browser, 'fetch_filter_catalog', lambda: {'tags': ['test-tag']})
    browser.filters(True)
    if browser.catalog_job:
        browser.catalog_job.result(3)
    assert 'test-tag' in browser.filters(False)['filters']['tags']
    browser.fetcher = lambda *args, **kwargs: {'videos': [], 'categories': []}
    browser.load({'site': 'Hanime1', 'filters': {'tags': ['test-tag']}})
    url = 'https://hanime1.me/watch?v=123'
    browser.known['demo'] = {'url': url}
    source = preview.service.subscriber
    state = {'artist': 'demo', 'membership': 'white'}
    monkeypatch.setattr(source, 'classifications', lambda urls: {url: state})

    def change(link, target):
        assert link == url and target == 'remove_white'
        state['membership'] = ''

    monkeypatch.setattr(source, 'set_work_creator_list', change)
    result = browser.edit_creator({'key': 'demo', 'artist': 'demo', 'target': 'remove_white'})
    assert not result['mark']['membership']


def test_site_access_validation_and_access_probe(preview, monkeypatch):
    import curl_cffi.requests as cffi_requests

    for bad in (
        {'host': 'supjav.com', 'ua': 'user-agent: Mozilla/5.0'},
        {'host': 'supjav.com', 'ua': '"Mozilla/5.0 (Windows NT 10.0)"'},
        {'host': 'supjav.com', 'ua': 'short'},
        {'host': 'supjav.com', 'cookie': 'cf_clearance=abc; other=1'},
        {'host': 'supjav.com', 'cookie': 'abc'},
        {'host': 'supjav.com', 'cookie': 'https://supjav.com/'},
    ):
        with pytest.raises(ValueError):
            preview.execute('settings.save-site', {'values': bad})

    saved = preview.execute('settings.save-site', {'values': {
        'host': 'supjav.com',
        'ua': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36',
        'cookie': 'cf_clearance=AbCdEf123456_xyz-789.012',
    }})
    assert saved['has_cookie'] is True
    assert saved['cookie_preview'] == 'AbCd….012'
    assert saved['cookie_length'] == len('AbCdEf123456_xyz-789.012')
    assert 'AbCdEf123456_xyz-789.012' not in str(saved)

    with pytest.raises(ValueError):
        preview.execute('settings.test-site', {'host': 'evil.test'})

    class FakeResp:
        def __init__(self, status_code, headers, content):
            self.status_code = status_code
            self.headers = headers
            self.content = content

    state = {'resp': FakeResp(200, {}, b'<html>ok</html>')}

    class FakeSession:
        def __init__(self, **_kwargs):
            pass

        def get(self, url, **_kwargs):
            return state['resp']

        def close(self):
            pass

    monkeypatch.setattr(cffi_requests, 'Session', FakeSession)
    ok = preview.execute('settings.test-site', {'host': 'supjav.com'})
    assert ok['ok'] is True and ok['status'] == 200 and ok['reason'] == 'ok'

    state['resp'] = FakeResp(403, {'cf-mitigated': 'challenge'}, b'<title>Just a moment...</title>')
    blocked = preview.execute('settings.test-site', {'host': 'supjav.com'})
    assert blocked['ok'] is False and blocked['status'] == 403 and blocked['reason'] == 'challenge'


def test_ignore_list_workbench_actions_and_backup_roundtrip(preview, tmp_path):
    tracking = preview._tracking()
    tracking.settings['subscription_mode'] = 'off'
    source = tracking.source

    rows = [
        dict(artist=name, artist_source=f'https://hanime1.me/search?query={name}')
        for name in ('WhiteA', 'BlackB', 'IgnoreC', 'ReviewD')
    ]
    source.apply([
        dict(rows[0], list='white'),
        dict(rows[1], list='black'),
        dict(rows[2], list='ignore'),
    ])
    tracking.view = source.view()
    tracking.execute('status', {})

    # Local review apply supports 'ignore'
    tracking.review = tracking._review([rows[3]])['review']
    tracking.execute('apply', {'target': 'ignore', 'candidates': [tracking.review[0]['candidate']]})
    tracking.active.result(5)
    by_name = {row['name']: row for row in source.view()['authors']}
    assert by_name['ReviewD']['list'] == 'ignore'
    assert by_name['ReviewD']['source_url'].startswith(rows[3]['artist_source'])

    # Tracking author action moves white -> ignore
    tracking.execute('status', {})
    tracking.execute('author', {'author': by_name['WhiteA']['id'], 'action': 'ignore'})
    tracking.active.result(5)
    by_name = {row['name']: row for row in source.view()['authors']}
    assert by_name['WhiteA']['list'] == 'ignore'

    # Export and re-import backup preserves white, black, and ignore authors with source_url
    backup_path = tmp_path / 'velour-backup.json'
    exported = preview.execute('settings.export-backup', {'path': str(backup_path)})
    assert exported['authors'] == 4

    source.clear_list('ignore')
    source.clear_list('black')
    assert source.view()['authors'] == []

    imported = preview.execute('settings.import-backup', {'path': str(backup_path)})
    assert imported['authors'] == 4
    restored = {row['name']: row['list'] for row in source.view()['authors']}
    assert restored == {
        'WhiteA': 'ignore',
        'BlackB': 'black',
        'IgnoreC': 'ignore',
        'ReviewD': 'ignore',
    }

    # Tracking clear supports 'ignore'
    if tracking.active:
        tracking.active.result(5)
    tracking.execute('status', {})
    if tracking.active:
        tracking.active.result(5)
        tracking.execute('status', {})
    tracking.execute('clear', {'target': 'ignore'})
    tracking.active.result(5)
    assert {row['name']: row['list'] for row in source.view()['authors']} == {'BlackB': 'black'}

def test_backup_alias_pause_and_failed_restore(preview, tmp_path):
    source = preview._tracking().source
    def entry(name, target):
        return dict(artist=name, artist_source=f'https://hanime1.me/search?query={name}', list=target)
    owner = source.apply([entry('Zeta', 'white')])['authors'][0]['id']
    source.apply([dict(entry('Alpha', 'alias'), alias_id=owner)])
    source.change_author(owner, 'pause')
    records = source.backup_authors()
    assert records[0]['paused'] and 'Alpha' in records[0]['aliases'][0]
    source.clear_list('white')
    source.restore_authors(records, lambda: None)
    assert source.backup_authors() == records
    with pytest.raises(ValueError):
        source.change_authors([owner, 'missing'], '')
    assert source.backup_authors() == records
    import json
    path = tmp_path / 'invalid.json'
    path.write_text(json.dumps(dict(schema='velour-backup-v1', preferences={'minimum_free_gb': 37},
                                    authors=[entry('New', 'ignore'), dict(entry('Alpha', 'white'), artist='Wrong')])))
    before = preview.execute('settings.get', {})
    with pytest.raises(ValueError):
        preview.execute('settings.import-backup', {'path': str(path)})
    assert preview.execute('settings.get', {}) == before
    assert source.backup_authors() == records
