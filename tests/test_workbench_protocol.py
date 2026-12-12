import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

from velour.core import task_service
from velour.core import task_queue
from velour.entrypoints.workbench import PROTOCOL_VERSION, Workbench
from velour.subtitles.engine import SubtitleResult


def test_workbench_isolated_round_trip(tmp_path):
    profile = tmp_path / 'preview'
    normal = tmp_path / 'normal'
    url = 'https://hanime1.me/watch?v=409355'
    source = Path(__file__).resolve().parents[1] / 'src'

    def request(identifier, method, **params):
        return dict(id=identifier, method=method, params=params)

    def exchange(*requests):
        result = subprocess.run(
            [sys.executable, '-m', 'velour.entrypoints.workbench', '--profile', str(profile)],
            input=''.join(json.dumps(message) + '\n' for message in requests).encode('utf-8'),
            env={**os.environ, 'PYTHONPATH': str(source), 'APPDATA': str(normal)},
            capture_output=True, timeout=25, check=True,
        )
        return [json.loads(line) for line in result.stdout.splitlines()]

    hello = request(1, 'hello', protocol=PROTOCOL_VERSION)
    add = request(2, 'tasks.add', urls=[url, 'https://example.invalid/'], start=False)
    invalid, connected, staged, replayed, closed = exchange(
        request(0, 'hello', protocol=9), hello, add, add, request(3, 'app.shutdown'))
    assert invalid.get('error')
    assert Path(connected['result']['profile']) == profile
    assert staged == replayed
    assert [item['status'] for item in staged['result']] == ['accepted', 'unsupported']
    assert closed['result']['saved']
    _, reopened, duplicate, _ = exchange(
        hello, request(2, 'tasks.snapshot'), request(3, 'tasks.add', urls=[url]),
        request(4, 'app.shutdown'))
    row, = reopened['result']['rows']
    assert row['url'] == url and row['action'] == 'start'
    assert duplicate['result'][0]['status'] == 'duplicate'
    assert not normal.exists()


def test_workbench_controls_admission_and_preserves_paused_jobs(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    url = 'https://supjav.com/123.html'
    dispatched = []
    monkeypatch.setattr(app.service.manager, '_start_download_thread', dispatched.append)

    def act(action, *ids):
        return app.execute('tasks.action', {'action': action, 'ids': list(ids)})

    def row():
        return app.execute('tasks.snapshot', {})['rows'][0]

    try:
        assert app.execute('tasks.add', {'urls': [url]})[0]['status'] == 'accepted'
        saved = row()
        assert saved['action'] == 'start' and not dispatched

        with monkeypatch.context() as patch:
            def reject(_destination):
                raise ValueError('模拟剩余空间不足')

            patch.setattr(task_service.TaskService, '_prepare_destination', staticmethod(reject))
            blocked, changed = act('start', saved['id'], 'obsolete-id')
            assert blocked['error'] == '模拟剩余空间不足' and not dispatched
            assert not blocked['accepted'] and 'reason' not in blocked
            assert not changed['accepted'] and changed['reason'] == 'state_changed'
            assert row()['action'] == 'start'

        assert act('start', saved['id'])[0]['accepted']
        download, = dispatched
        app.service.manager._set_context_state(download, '下載中')
        assert row()['action'] == 'pause'
        act('pause_all')
        app.service.manager._complete_download(download, '已取消')
        download.stop.finish()

        deadline = time.monotonic() + 3
        while row()['state'] == '暫停中' and time.monotonic() < deadline:
            time.sleep(.01)
        assert row()['action'] == 'resume'
        assert app.snapshot()['paused']
        act('resume_dispatch')
        assert not app.snapshot()['paused']
        assert row()['action'] == 'resume' and dispatched == [download]

        other = app.service.manager.add_item('https://supjav.com/124.html', state='已暫停')
        canceled = app.execute('tasks.action', {
            'action': 'cancel', 'ids': [other.job_id, 'obsolete-id', other.job_id], 'details': True,
        })
        assert canceled == [
            {'id': other.job_id, 'accepted': True},
            {'id': 'obsolete-id', 'accepted': False, 'reason': 'state_changed'},
        ]
        assert app.service.manager.get_item(other.url).state == '已取消'

        with monkeypatch.context() as patch:
            patch.setattr(task_service, 'download_space_warning', lambda path: '模拟剩余空间不足')
            blocked, = act('resume', saved['id'])
            assert blocked['error'] == '模拟剩余空间不足' and dispatched == [download]
        assert act('resume', saved['id'])[0]['accepted']
        assert len(dispatched) == 2
        resumed = dispatched[-1]
        app.service.manager._complete_download(resumed, '已下載', progress=100)
        resumed.stop.finish()
        assert row()['complete']
    finally:
        for task in dispatched:
            task.stop.finish()
        assert app.execute('app.shutdown', {})['saved']


def test_workbench_reports_shareable_task_diagnostics(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    manager = app.service.manager
    url = 'https://supjav.com/123.html'
    try:
        manager.add_item(url)
        manager._set_state(url, '未完成', error='connection timeout (Cookie: raw-cookie; proxy: user:raw-password)')
        snapshot = app.snapshot()
        item, = snapshot['rows']
        assert item['errorCode'] == 'network' and item['phase'] == 'video'
        assert item['error'] and 'raw-cookie' not in item['error'] and 'raw-password' not in item['error']
        assert 'raw-cookie' in manager.get_item(url).error

        assert app.snapshot(snapshot['cursor'])['changes'] == []
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_workbench_batch_destination_and_queue_export(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    folder = tmp_path / 'one batch'
    folder.mkdir()
    try:
        with pytest.raises(ValueError):
            app.execute('tasks.add', {'urls': ['https://supjav.com/123.html'], 'destination': 'relative'})
        app.execute('tasks.add', {'urls': ['https://supjav.com/123.html'], 'destination': str(folder)})
        app.execute('tasks.add', {'urls': ['https://supjav.com/456.html']})
        assert [Path(row['destination']) for row in app.snapshot()['rows']] == [folder, tmp_path / 'Downloads']
        source = Path(app.queue)
        original = source.read_bytes()
        for unsafe in (source, source.with_name('settings.json'), tmp_path / 'other' / 'download_queue.csv'):
            with pytest.raises(ValueError):
                app.execute('tasks.export', {'path': str(unsafe)})
        export = tmp_path / 'export.json'
        assert app.execute('tasks.export', {'path': str(export)}) == {'path': str(export.resolve())}
        assert len(json.loads(export.read_text(encoding='utf-8'))['items']) == 2
        assert source.read_bytes() == original
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_snapshot_supplies_creator_link_only_for_downloaded_hanime1_works(tmp_path, monkeypatch):
    from velour.core.task_outcome import TaskOutcome

    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    manager = app.service.manager
    completed = 'https://hanime1.me/watch?v=102&ignored=1'
    pending = 'https://hanime1.me/watch?v=103'
    other_site = 'https://supjav.com/123.html'
    try:
        for url in (completed, other_site):
            item = manager.add_item(url, state='已下載')
            item.outcome = TaskOutcome('succeeded', 'failed', 'subtitle')
        manager.add_item(pending)
        rows = {row['url']: row for row in app.snapshot()['rows']}
        assert rows[completed]['creatorLink'] == 'https://hanime1.me/watch?v=102'
        assert 'creatorLink' not in rows[pending]
        assert 'creatorLink' not in rows[other_site]
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_read_link_files_previews_unique_supported_urls_without_queuing(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    first, second, third = 'https://supjav.com/12.html', 'https://hanime1.me/watch?v=34', 'https://supjav.com/56.html'
    links = tmp_path / 'links.txt'
    links.write_text(f'{first}\nhttps://example.invalid/\n', encoding='utf-8-sig')
    csv = tmp_path / 'links.csv'
    csv.write_text(f'example,{first}\nother,{second}\n', encoding='utf-8')
    document = tmp_path / 'links.json'
    unsupported = [{'url': f'https://example.invalid/{index}'} for index in range(5001)]
    document.write_text(json.dumps({'items': [*unsupported, {'url': second}, {'url': third}]}), encoding='utf-8')
    try:
        result = app.execute('tasks.read-link-files', {'paths': [str(links), str(csv), str(document)]})
        assert result == {'urls': [first, second, third]}
        assert not app.snapshot()['rows']
        with pytest.raises(ValueError):
            app.execute('tasks.read-link-files', {'paths': ['relative.txt']})
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_batch_overrides_are_shared_by_link_drafts_and_discovery(tmp_path, monkeypatch):
    from velour.core import config

    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    destination = tmp_path / 'batch downloads'
    destination.mkdir()
    app = Workbench(tmp_path)
    first = 'https://supjav.com/123.html'
    second = 'https://supjav.com/456.html'
    defaults = config.get_resolution_pref(), config.get_subtitle_pref(), config.get_filename_template()
    batch = {
        'destination': str(destination),
        'options': {'resolution': '720', 'subtitle_mode': 'en', 'filename_template': '{code}'},
    }
    try:
        with pytest.raises(ValueError):
            app.execute('tasks.submit-draft', {'urls': [first], 'options': {'entry': 'subscription'}})
        with pytest.raises(ValueError):
            app.execute('tasks.submit-draft', {'urls': [first], 'options': {'filename_template': '{title.__class__}'}})
        assert not app.snapshot()['rows']

        receipts = app.execute('tasks.submit-draft', {**batch, 'urls': [first, 'invalid']})
        assert [row['status'] for row in receipts] == ['saved_new', 'unsupported']
        assert Path(app.queue).is_file()
        assert app.execute('tasks.submit-draft', {'urls': [first]})[0]['status'] == 'existing'

        app.execute('browse.options', {})
        app.discovery.known['selected'] = {'url': second, 'title': 'Selected work'}
        assert app.execute('browse.submit', {**batch, 'keys': ['selected']}) == [
            {'key': 'selected', 'status': 'accepted'},
        ]
        for url in (first, second):
            item = app.service.manager.get_item(url)
            assert (Path(item.dest), item.resolution, item.subtitle_mode, item.filename_template) == (
                destination, '720', 'en', '{code}',
            )
        assert (config.get_resolution_pref(), config.get_subtitle_pref(), config.get_filename_template()) == defaults
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_local_subtitles_use_the_existing_queue_and_video_directory(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    video = tmp_path / 'video.mp4'
    video.write_bytes(b'test video')
    subtitle = video.with_suffix('.ja.srt')

    def generate(path, mode, **kwargs):
        assert Path(path) == video and mode == 'ja'
        subtitle.write_text('1\n00:00:00,000 --> 00:00:01,000\nこんにちは\n', encoding='utf-8')
        return SubtitleResult((str(subtitle),), ())

    monkeypatch.setattr(task_queue, 'generate_subtitles', generate)
    app = Workbench(tmp_path)
    try:
        with pytest.raises(ValueError):
            app.execute('tasks.local-subtitles', {'paths': [str(video)]})
        assert not app.snapshot()['rows']
        app.execute('settings.save', {'group': 'subtitles', 'values': {'subtitle_mode': 'ja'}})
        result = app.execute('tasks.local-subtitles', {'paths': [str(video), str(video), str(video.with_suffix('.txt'))]})
        assert result == {'added': 1, 'skipped': 2}
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            row, = app.snapshot()['rows']
            if row['complete']:
                break
            time.sleep(.01)
        assert row['complete'] and row['local'] and Path(row['destination']) == tmp_path
        assert subtitle.is_file() and video.read_bytes() == b'test video'
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_workbench_delta_reports_updates_and_recovers_stale_cursors(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    url = 'https://supjav.com/123.html'
    try:
        empty = app.snapshot()
        app.execute('tasks.add', {'urls': [url]})
        added = app.snapshot(empty['cursor'])
        row, = added['changes']
        assert added['base'] == empty['cursor'] and added['order'] == [row['id']]
        assert 'rows' not in added

        stable = app.snapshot(added['cursor'])
        assert stable['cursor'] == added['cursor'] and stable['changes'] == []
        assert 'order' not in stable
        app.service.manager._set_state(url, '已暫停', progress=43)
        paused = app.snapshot(stable['cursor'])
        assert [item['id'] for item in paused['changes']] == [row['id']]
        assert paused['changes'][0]['progress'] == 43
        assert 'order' not in paused
        assert app.snapshot(empty['cursor'])['rows'] == paused['changes']

        app.service.submit('remove', url).result(3)
        removed = app.snapshot(paused['cursor'])
        assert removed['order'] == [] and removed['changes'] == []
        assert app.snapshot('previous-process:0')['rows'] == []
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_workbench_production_mode_migrates_legacy_uav_data_and_subscriptions(tmp_path):
    from contextlib import closing
    import hashlib
    import sqlite3
    from velour.core.subscriptions import SCHEMA

    roaming = tmp_path / 'Roaming'
    local = tmp_path / 'Local'
    app_dir = tmp_path / 'PortableApp'
    legacy_dir = roaming / 'UAV Downloader'
    legacy_dir.mkdir(parents=True)
    app_dir.mkdir()
    url = 'https://hanime1.me/watch?v=409355'
    draft_url = 'https://supjav.com/789.html'
    legacy_queue = legacy_dir / 'download_queue.csv'
    legacy_queue.write_text(
        f'網址,名稱,狀態,目標\n{url},历史作品,已下載,{app_dir / "download"}\n',
        encoding='utf-8',
    )
    (legacy_dir / 'download_queue.csv.selection.csv').write_text(
        f'UAV selection draft v1,Title,Subtitle evidence\n{draft_url},旧版草稿,\n',
        encoding='utf-8',
    )
    legacy_scope = hashlib.sha256(os.path.normcase(str(legacy_queue.resolve())).encode()).hexdigest()[:24]
    legacy_db = legacy_dir / 'subscriptions' / legacy_scope / 'subscriber.sqlite3'
    legacy_db.parent.mkdir(parents=True)
    with closing(sqlite3.connect(legacy_db)) as conn:
        conn.executescript(SCHEMA + 'PRAGMA user_version=1;')
        conn.execute(
            "INSERT INTO authors(id,name,identity,list,paused,generation,checked,error) VALUES('a1','Studio Polaris','[\"studiopolaris\",[]]','white',0,1,1,'')"
        )
        conn.commit()

    source = Path(__file__).resolve().parents[1] / 'src'
    requests = [
        {'id': 1, 'method': 'hello', 'params': {'protocol': PROTOCOL_VERSION}},
        {'id': 2, 'method': 'tasks.snapshot', 'params': {}},
        {'id': 3, 'method': 'browse.options', 'params': {}},
        {'id': 4, 'method': 'tracking.refresh', 'params': {}},
        {'id': 5, 'method': 'app.shutdown', 'params': {}},
    ]
    result = subprocess.run(
        [sys.executable, '-m', 'velour.entrypoints.workbench', '--app-dir', str(app_dir)],
        input=''.join(json.dumps(message) + '\n' for message in requests).encode('utf-8'),
        env={**os.environ, 'PYTHONPATH': str(source), 'APPDATA': str(roaming), 'LOCALAPPDATA': str(local)},
        capture_output=True, timeout=25, check=True,
    )
    hello, snap, browse, _track, closed = [json.loads(line) for line in result.stdout.splitlines()]
    velour_dir = (roaming / 'Velour').resolve()
    assert hello['result']['mode'] == 'production'
    assert Path(hello['result']['profile']) == velour_dir
    assert Path(hello['result']['destination']) == (app_dir / 'download').resolve()
    row, = snap['result']['rows']
    assert row['url'] == url and not row.get('readOnly')
    assert [item['url'] for item in browse['result']['draft']] == [draft_url]
    assert closed['result']['saved']
    # Verify legacy subscription DB migrated to Velour's new scope hash!
    velour_scope = hashlib.sha256(os.path.normcase(str((velour_dir / 'download_queue.csv').resolve())).encode()).hexdigest()[:24]
    velour_db = velour_dir / 'subscriptions' / velour_scope / 'subscriber.sqlite3'
    assert velour_db.is_file()
    with closing(sqlite3.connect(velour_db)) as conn:
        assert conn.execute('SELECT name FROM authors').fetchall() == [('Studio Polaris',)]
    assert legacy_queue.is_file() and legacy_db.is_file()
