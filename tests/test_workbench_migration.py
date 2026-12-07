from contextlib import closing
import json
import sqlite3
from uuid import uuid4

import pytest

from uav_downloader.core.subscriptions import SCHEMA, Subscriber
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
    assert result == {'tasks': 1, 'subscriptions': True, 'settings': True, 'profile': str(destination)}
    data = destination / 'Roaming' / PRODUCT_NAME
    new_queue = data / 'download_queue.csv'
    assert new_queue.read_bytes() == queue.read_bytes()
    assert json.loads((data / 'ui_prefs.json').read_text(encoding='utf-8')) == {
        'theme': 'light', 'proxy_mode': 'direct', 'subscription_check_on_startup': False,
        'disable_auto_update': True}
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
