from contextlib import closing
import csv
import json
from hashlib import sha256
from pathlib import Path
import sqlite3
from uuid import uuid4

import pytest

from uav_downloader.core.subscriptions import SCHEMA, Subscriber
from uav_downloader.core.browse_draft import save_draft
from uav_downloader.core.direct_transfer import DirectTransfer
from uav_downloader.core.download_storage import DownloadStorage, PublishedOutput, task_identity
from uav_downloader.core.stop import StopContext
from uav_downloader.entrypoints.workbench import Workbench
from uav_downloader.entrypoints.workbench_migration import prepare_legacy_profile
from uav_downloader.metadata import PRODUCT_NAME


def test_migration_copies_the_selected_queue_and_committed_subscription_wal(tmp_path):
    legacy = tmp_path / 'legacy'
    legacy.mkdir()
    queue = legacy / 'old-queue.csv'
    queue.write_text('網址,名稱\nhttps://supjav.com/123.html,示例\n', encoding='utf-8')
    prefs = {'theme': 'light', 'proxy_mode': 'manual', 'proxy_url': 'http://user:secret@localhost:80',
             'subscription_check_on_startup': True}
    (legacy / 'ui_prefs.json').write_text(json.dumps(prefs), encoding='utf-8')
    (legacy / 'translation_api.json').write_text('{"key":"secret"}', encoding='utf-8')
    old_scope = Subscriber(queue).database.parent.name
    db = legacy / 'subscriptions' / old_scope / 'subscriber.sqlite3'
    db.parent.mkdir(parents=True)
    destination = tmp_path / 'new-profile'
    key = uuid4().hex
    with closing(sqlite3.connect(db)) as connection:
        connection.executescript(SCHEMA + 'PRAGMA user_version=1;')
        connection.execute('PRAGMA journal_mode=WAL')
        connection.execute('CREATE TABLE fixture (value TEXT)')
        connection.execute('INSERT INTO fixture VALUES (?)', (key,))
        connection.commit()
        before = {file: file.read_bytes() for file in legacy.rglob('*') if file.is_file()}
        result = prepare_legacy_profile(queue, legacy, destination, hold_startup=True)
        assert {file: file.read_bytes() for file in legacy.rglob('*') if file.is_file()} == before
    assert result == {'tasks': 1, 'subscriptions': True, 'settings': True, 'profile': str(destination),
                      'authors': 0, 'works': 0, 'drafts': 0, 'resumeTasks': 0,
                      'missingPaths': 0, 'readOnlyTasks': 0}
    data = destination / 'Roaming' / PRODUCT_NAME
    new_queue = data / 'download_queue.csv'
    with new_queue.open(encoding='utf-8', newline='') as stream:
        assert next(csv.DictReader(stream))['目標'] == str(destination / 'Downloads')
    assert json.loads((data / 'ui_prefs.json').read_text(encoding='utf-8')) == {
        'theme': 'light', 'proxy_mode': 'direct', 'subscription_check_on_startup': False,
        'disable_auto_update': True, 'download_directory': str(destination / 'Downloads')}
    assert not (data / 'translation_api.json').exists()
    new_scope = Subscriber(new_queue).database.parent.name
    assert old_scope != new_scope
    with closing(sqlite3.connect(data / 'subscriptions' / new_scope / db.name)) as connection:
        assert connection.execute('SELECT value FROM fixture').fetchone() == (key,)


def test_migration_preserves_existing_profile_and_leaves_no_partial_result(tmp_path):
    legacy = tmp_path / 'legacy'
    legacy.mkdir()
    queue = legacy / 'invalid.csv'
    queue.write_text('unrelated,table\n1,2\n', encoding='utf-8')
    existing = tmp_path / 'existing'
    existing.mkdir()
    marker = existing / 'marker'
    marker.write_bytes(b'keep')
    with pytest.raises(ValueError, match='全新的'):
        prepare_legacy_profile(queue, legacy, existing)
    assert marker.read_bytes() == b'keep'
    with pytest.raises(ValueError, match='網址列'):
        prepare_legacy_profile(queue, legacy, tmp_path / 'new')
    assert set(tmp_path.iterdir()) == {legacy, existing}


def test_imported_queue_reuses_cache_and_treats_legacy_history_as_read_only(tmp_path, monkeypatch):
    legacy = tmp_path / 'legacy'
    legacy.mkdir()
    old_downloads = legacy / 'downloads'
    old_downloads.mkdir()
    archived = old_downloads / 'historical.mp4'
    archived.write_bytes(b'original video')
    captions = old_downloads / 'historical.ja.srt'
    captions.write_text('1\n00:00:00,000 --> 00:00:02,000\nこんにちは\n', encoding='utf-8')
    receipt = PublishedOutput(archived.name, '0' * 64, '1' * 64, archived.stat().st_size,
                              sha256(archived.read_bytes()).hexdigest())
    queue = legacy / 'old.csv'
    partial = 'https://supjav.com/123.html'
    previous = 'https://supjav.com/456.html'
    draft = 'https://supjav.com/789.html'
    with queue.open('w', encoding='utf-8', newline='') as stream:
        csv.writer(stream).writerows([
            ('網址', '名稱', '狀態', '目標', '解析度', '視頻憑證'),
            (partial, '未完成', '已暫停', str(old_downloads), 'highest', ''),
            (previous, '历史', '已下載', str(old_downloads), 'highest', receipt.serialize()),
        ])
    save_draft(queue.with_name(queue.name + '.selection.csv'), [{'url': draft, 'title': '发现页草稿'}])
    store = DownloadStorage(old_downloads, task_identity(partial, '123', 'highest'))
    with store.session():
        store.bind_media({'kind': 'hls', 'playlist': 'fixture'})
        segment_url = 'https://example.test/1.ts'
        (store.cache / '000001.mp4').write_bytes(b'segment data')
        store.record_segment(1, segment_url, b'segment data')
        (store.cache / 'unowned.part').write_bytes(b'ignore')
        store.bind_media({'kind': 'direct', 'source': 'fixture'})
        transfer = DirectTransfer(store, 16, reusable=True, block_size=4, context=StopContext())
        transfer.prepare()
        with transfer.path.open('r+b') as stream:
            stream.write(b'abcd')
        transfer.commit(0)
    original = {p.relative_to(legacy): p.read_bytes() for p in legacy.rglob('*') if p.is_file()}
    profile = tmp_path / 'migrated'
    result = prepare_legacy_profile(queue, legacy, profile, hold_startup=True)
    assert result['tasks'] == 2 and result['drafts'] == result['resumeTasks'] == result['readOnlyTasks'] == 1
    assert {p.relative_to(legacy): p.read_bytes() for p in legacy.rglob('*') if p.is_file()} == original

    monkeypatch.setenv('APPDATA', str(profile / 'Roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(profile / 'Local'))
    app = Workbench(profile)
    try:
        before = app.snapshot()
        by_url = {row['url']: row for row in before['rows']}
        copied = Path(by_url[partial]['destination'])
        assert copied.is_relative_to(profile / 'Downloads')
        assert not by_url[partial]['readOnly'] and by_url[partial]['action'] == 'resume'
        assert by_url[previous]['destination'] == str(old_downloads)
        assert by_url[previous]['readOnly'] and not by_url[previous]['action']
        inspect = {'id': by_url[previous]['id'], 'action': 'inspect'}
        assert app.execute('tasks.product', inspect) == {'status': 'available', 'subtitles': ['ja']}
        with pytest.raises(ValueError):
            app.execute('tasks.product', {**inspect, 'action': 'subtitles'})
        ref = {'id': by_url[previous]['id'], 'action': 'start'}
        assert not app.execute('tasks.action', {'ids': [ref['id']], 'action': 'start'})[0]['accepted']
        assert app.execute('browse.options', {})['draft'][0]['url'] == draft
        assert not list(copied.rglob('unowned.part'))
        copied_storage = DownloadStorage(copied, store.identity)
        with copied_storage.session():
            copied_storage.bind_media({'kind': 'hls', 'playlist': 'fixture'})
            assert copied_storage.local_segment_valid(1)
            assert copied_storage.revalidate_segment(1, segment_url)
            assert copied_storage.reusable_segment(1, segment_url)
            copied_storage.bind_media({'kind': 'direct', 'source': 'fixture'})
            resumes = DirectTransfer(copied_storage, 16, reusable=True, block_size=4, context=StopContext())
            assert resumes.completed_bytes == 4
            assert list(resumes.missing_blocks()) == [1, 2, 3]
    finally:
        app.execute('app.shutdown', {})
    assert {p.relative_to(legacy): p.read_bytes() for p in legacy.rglob('*') if p.is_file()} == original
