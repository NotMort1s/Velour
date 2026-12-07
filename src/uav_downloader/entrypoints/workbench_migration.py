"""Prepare an independent Browser profile from a closed legacy Browser."""

from contextlib import closing
import csv
from hashlib import file_digest
import json
import os
from pathlib import Path
import shutil
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from uav_downloader.core.subscriptions import Subscriber
from uav_downloader.core.task_queue import LEGACY_RECOVERY_BYTES, LEGACY_RECOVERY_ROWS
from uav_downloader.metadata import PRODUCT_NAME


def _regular_file(path):
    if any(part.is_symlink() or part.is_junction() for part in (path, *path.parents)):
        raise ValueError('旧版数据目录包含链接，请直接选择其实际位置。')
    return path.is_file()


def _fingerprint(path):
    if not _regular_file(path):
        return None
    state = path.stat()
    return state.st_dev, state.st_ino, state.st_size, state.st_mtime_ns


def _copy_verified(source, destination):
    with source.open('rb') as old, destination.open('xb') as new:
        shutil.copyfileobj(old, new)
        new.flush()
        os.fsync(new.fileno())
    with source.open('rb') as old, destination.open('rb') as new:
        if file_digest(old, 'sha256').digest() != file_digest(new, 'sha256').digest():
            raise ValueError('复制期间旧版数据发生变化，请关闭旧版 Browser 后重试。')


def _count_tasks(queue):
    if queue.stat().st_size > LEGACY_RECOVERY_BYTES:
        raise ValueError('旧版队列超过 Browser 可恢复的大小。')
    urls = set()
    with queue.open(encoding='utf-8', newline='') as stream:
        rows = csv.DictReader(stream, strict=True)
        if '網址' not in (rows.fieldnames or ()):
            raise ValueError('这个 CSV 缺少旧版 Browser 队列的網址列。')
        metadata_seen = False
        for index, row in enumerate(rows):
            if index >= LEGACY_RECOVERY_ROWS + int(metadata_seen):
                raise ValueError('旧版队列超过 Browser 可恢复的行数。')
            url = row['網址']
            if url:
                urls.add(url)
            elif row.get('佇列記錄版本'):
                metadata_seen = True
    return len(urls)


def prepare_legacy_profile(source_queue, legacy_data, destination, *,
                           include_credentials=False, hold_startup=False):
    """Validate a copy and publish it only after preparation succeeds."""
    source_queue = Path(source_queue).absolute()
    legacy_data = Path(legacy_data).absolute()
    destination = Path(destination).absolute()
    if not _regular_file(source_queue):
        raise ValueError('请选择旧版 Browser 的下载队列 CSV 文件。')
    if destination.exists() or destination.is_symlink():
        raise ValueError('迁移需要一个全新的预览数据目录。')
    if destination.resolve().is_relative_to(legacy_data.resolve()):
        raise ValueError('请在旧版数据目录之外保存迁移结果。')

    old_database = Subscriber(source_queue).database
    old_database = legacy_data / 'subscriptions' / old_database.parent.name / old_database.name
    queue_name = 'download_queue.csv'
    final_data = destination / 'Roaming' / PRODUCT_NAME
    new_scope = Subscriber(final_data / queue_name).database.parent.name
    mapping = {source_queue: Path(queue_name)}
    for name in ('ui_prefs.json', 'translation_api.json', 'cf_overrides.json'):
        if name in {'translation_api.json', 'cf_overrides.json'} and not include_credentials:
            continue
        candidate = legacy_data / name
        if _regular_file(candidate):
            mapping[candidate] = Path(name)
    database_files = (old_database, old_database.with_name(old_database.name + '-wal'),
                      old_database.with_name(old_database.name + '-journal'))
    stamps = {path: _fingerprint(path) for path in (*mapping, *database_files)}

    with TemporaryDirectory(prefix='.uav-migration-', dir=destination.parent) as scratch:
        staged = Path(scratch) / 'profile'
        staged_data = staged / 'Roaming' / PRODUCT_NAME
        staged_data.mkdir(parents=True)
        for source, relative in mapping.items():
            _copy_verified(source, staged_data / relative)
        task_count = _count_tasks(staged_data / queue_name)
        preferences = staged_data / 'ui_prefs.json'
        settings_copied = preferences.exists()
        prefs = {}
        if settings_copied:
            prefs = json.loads(preferences.read_text(encoding='utf-8'))
            if not isinstance(prefs, (str, dict)):
                raise ValueError('旧版 Browser 设置格式无效。')
        if isinstance(prefs, str):
            prefs = {'theme': prefs}
        if not include_credentials:
            proxy = prefs.get('proxy_url')
            if isinstance(proxy, str) and urlsplit(proxy).username is not None:
                prefs.pop('proxy_url')
                if prefs.get('proxy_mode') == 'manual':
                    prefs['proxy_mode'] = 'direct'
        if hold_startup:
            prefs.update(subscription_check_on_startup=False, disable_auto_update=True)
        if settings_copied or hold_startup:
            preferences.write_text(json.dumps(prefs, ensure_ascii=False), encoding='utf-8')

        if stamps[old_database]:
            if stamps[database_files[2]]:
                raise ValueError('旧版订阅数据库存在未处理的事务，请关闭旧版 Browser 后重试。')
            snapshot = Path(scratch) / old_database.name
            for source in database_files[:2]:
                if stamps[source]:
                    _copy_verified(source, snapshot.with_name(source.name))
            new_database = staged_data / 'subscriptions' / new_scope / snapshot.name
            new_database.parent.mkdir(parents=True)
            with closing(sqlite3.connect(snapshot)) as connection:
                if connection.execute('PRAGMA user_version').fetchone()[0] != 1:
                    raise ValueError('旧版订阅数据库版本不受支持。')
                with closing(sqlite3.connect(new_database)) as target:
                    connection.backup(target)
                    if target.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                        raise ValueError('旧版订阅数据库未通过完整性检查。')
        if any(_fingerprint(path) != stamp for path, stamp in stamps.items()):
            raise ValueError('复制期间旧版数据发生变化，请关闭旧版 Browser 后重试。')
        if destination.exists() or destination.is_symlink():
            raise ValueError('预览数据目录已被创建，请选用另一个目录。')
        (staged / '.uav-migrated-profile').write_text('1\n', encoding='ascii')
        staged.rename(destination)
    return {'tasks': task_count, 'subscriptions': bool(stamps[old_database]),
            'settings': settings_copied,
            'profile': str(destination)}
