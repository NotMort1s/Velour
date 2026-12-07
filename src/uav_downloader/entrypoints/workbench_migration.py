"""Prepare an independent Browser profile from a closed legacy Browser."""

from contextlib import closing
import csv
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from uav_downloader import sites
from uav_downloader.apps.downloads import DONE_STATES
from uav_downloader.core.browse_draft import read_draft
from uav_downloader.core.config import VALID_RESOLUTION_PREFS
from uav_downloader.core.download_storage import SCHEMA, _read_json, identity_hash, task_identity
from uav_downloader.core.queue_store import write_csv_snapshot
from uav_downloader.core.subscriptions import Subscriber
from uav_downloader.core.task_outcome import SUBTITLE_STATES
from uav_downloader.core.task_queue import LEGACY_RECOVERY_BYTES, LEGACY_RECOVERY_ROWS
from uav_downloader.metadata import PRODUCT_NAME

HISTORY_MAP = 'migration-history.json'


def _filesystem_path(path):
    """Allow Windows staging paths to exceed MAX_PATH without persisting them."""
    if os.name != 'nt':
        return path
    value = os.path.abspath(path)
    if value.startswith('\\\\?\\'):
        return path
    return Path('\\\\?\\UNC\\' + value[2:] if value.startswith('\\\\') else '\\\\?\\' + value)


def _reject_links(path):
    if any(part.is_symlink() or part.is_junction() for part in (path, *path.parents)):
        raise ValueError('旧版数据目录包含链接，请直接选择其实际位置。')


def _regular_file(path):
    _reject_links(path)
    return path.is_file()


def _fingerprint(path):
    path = _filesystem_path(path)
    if not _regular_file(path):
        return None
    state = path.stat()
    return state.st_dev, state.st_ino, state.st_size, state.st_mtime_ns


def _copy_verified(source, destination):
    source, destination = _filesystem_path(source), _filesystem_path(destination)
    with source.open('rb') as old, destination.open('xb') as new:
        shutil.copyfileobj(old, new)
        new.flush()
        os.fsync(new.fileno())
    with source.open('rb') as old, destination.open('rb') as new:
        if file_digest(old, 'sha256').digest() != file_digest(new, 'sha256').digest():
            raise ValueError('复制期间旧版数据发生变化，请关闭旧版 Browser 后重试。')


def _copy_task_cache(url, resolution, source, target, stamps):
    site = sites.validate_url(url)
    if site is None:
        return 0
    key = identity_hash(task_identity(url, site.validate_url(url), resolution))
    relative = Path('.uav') / 'c' / key[:16]
    directory = _filesystem_path(source / relative)
    _reject_links(directory)
    if not directory.is_dir():
        return 0
    copied = 0
    for media in directory.iterdir():
        if not re.fullmatch(r'[0-9a-f]{16}', media.name):
            continue
        manifest_file = media / 'manifest.json'
        stamp = _fingerprint(manifest_file)
        if stamp is None:
            continue
        manifest = _read_json(manifest_file)
        media_key = manifest.get('media_key', '')
        if (manifest.get('schema') != SCHEMA or manifest.get('task_key') != key
                or not isinstance(media_key, str) or not re.fullmatch(r'[0-9a-f]{64}', media_key)
                or media_key[:16] != media.name or not isinstance(manifest.get('segments'), dict)):
            continue
        names = [f'{int(index):06d}.mp4' for index in manifest['segments']
                 if re.fullmatch(r'[0-9]{1,9}', index)]
        direct = manifest.get('direct')
        direct_file = direct.get('file') if isinstance(direct, dict) else None
        if isinstance(direct_file, str) and re.fullmatch(r'direct-[0-9a-f]{32}\.part', direct_file):
            names.append(direct_file)
        destination = target / relative / media.name
        if (destination / 'manifest.json').is_file():
            copied += 1
            continue
        for name in set(names):
            original = media / name
            original_stamp = _fingerprint(original)
            if original_stamp is None:
                continue
            destination.mkdir(parents=True, exist_ok=True)
            _copy_verified(original, destination / name)
            stamps[original] = original_stamp
        if destination.is_dir():
            _copy_verified(manifest_file, destination / 'manifest.json')
            stamps[manifest_file] = stamp
            copied += 1
    return copied


def _isolate_queue(queue, staged, destination, default_resolution, stamps):
    if queue.stat().st_size > LEGACY_RECOVERY_BYTES:
        raise ValueError('旧版队列超过 Browser 可恢复的大小。')
    history, urls, resumed, unavailable = set(), set(), set(), set()

    def records():
        with queue.open(encoding='utf-8', newline='') as stream:
            rows = csv.DictReader(stream, strict=True)
            if '網址' not in (rows.fieldnames or ()):
                raise ValueError('这个 CSV 缺少旧版 Browser 队列的網址列。')
            fields = list(rows.fieldnames)
            if '目標' not in fields:
                fields.append('目標')
            yield fields
            metadata_seen = False
            for index, row in enumerate(rows):
                if index >= LEGACY_RECOVERY_ROWS + int(metadata_seen):
                    raise ValueError('旧版队列超过 Browser 可恢复的行数。')
                url = row['網址']
                if not url:
                    metadata_seen |= bool(row.get('佇列記錄版本'))
                    yield [row.get(key, '') for key in fields]
                    continue
                urls.add(url)
                old = row.get('目標') or ''
                source = Path(old)
                if row.get('狀態') in DONE_STATES | SUBTITLE_STATES or row.get('視頻結果') == 'succeeded':
                    history.add((url, old))
                elif source.is_absolute():
                    normalized = os.path.normcase(str(source.resolve()))
                    # Partition different old destinations, even if their folder names match.
                    subfolder = sha256(os.fsencode(normalized)).hexdigest()[:20]
                    relative = Path('Downloads') / subfolder
                    row['目標'] = str(destination / relative)
                    if not source.is_dir():
                        unavailable.add(old)
                    else:
                        resolution = (row.get('解析度') or '').strip().lower()
                        if resolution not in VALID_RESOLUTION_PREFS:
                            resolution = default_resolution
                        if _copy_task_cache(url, resolution, source, staged / relative, stamps):
                            resumed.add(url)
                else:
                    row['目標'] = str(destination / 'Downloads')
                yield [row.get(key, '') for key in fields]

    staged_queue = queue.with_name('isolated-queue.csv')
    write_csv_snapshot(staged_queue, records())
    if staged_queue.stat().st_size > LEGACY_RECOVERY_BYTES:
        raise ValueError('更换下载路径后的队列超过 Browser 可恢复的大小。')
    os.replace(staged_queue, queue)
    (staged / HISTORY_MAP).write_text(json.dumps(sorted(history), ensure_ascii=False), encoding='utf-8')
    return len(urls), len(resumed), len(unavailable), len(history)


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
    legacy_draft = source_queue.with_name(source_queue.name + '.selection.csv')
    draft_name = Path(queue_name).with_suffix('.browse-draft.csv')
    if _regular_file(legacy_draft):
        mapping[legacy_draft] = draft_name
    for name in ('ui_prefs.json', 'translation_api.json', 'cf_overrides.json'):
        if name in {'translation_api.json', 'cf_overrides.json'} and not include_credentials:
            continue
        candidate = legacy_data / name
        if _regular_file(candidate):
            mapping[candidate] = Path(name)
    database_files = (old_database, old_database.with_name(old_database.name + '-wal'),
                      old_database.with_name(old_database.name + '-journal'))
    stamps = {path: _fingerprint(path) for path in (*mapping, *database_files)}

    with TemporaryDirectory(prefix='.uav-migration-', dir=_filesystem_path(destination.parent)) as scratch:
        staged = Path(scratch) / 'profile'
        staged_data = staged / 'Roaming' / PRODUCT_NAME
        staged_data.mkdir(parents=True)
        for source, relative in mapping.items():
            _copy_verified(source, staged_data / relative)
        draft_count = len(read_draft(staged_data / draft_name))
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
        prefs['download_directory'] = str(destination / 'Downloads')
        resolution = str(prefs.get('resolution', '')).strip().lower()
        if resolution not in VALID_RESOLUTION_PREFS:
            resolution = 'highest'
        task_count, resume_count, missing_paths, history_count = _isolate_queue(
            staged_data / queue_name, staged, destination, resolution, stamps)
        preferences.write_text(json.dumps(prefs, ensure_ascii=False), encoding='utf-8')

        authors = works = 0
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
                    authors = target.execute('SELECT COUNT(*) FROM authors').fetchone()[0]
                    works = target.execute('SELECT COUNT(*) FROM works').fetchone()[0]
        if any(_fingerprint(path) != stamp for path, stamp in stamps.items()):
            raise ValueError('复制期间旧版数据发生变化，请关闭旧版 Browser 后重试。')
        if destination.exists() or destination.is_symlink():
            raise ValueError('预览数据目录已被创建，请选用另一个目录。')
        report = {'tasks': task_count, 'subscriptions': bool(stamps[old_database]), 'authors': authors,
                  'works': works, 'drafts': draft_count, 'resumeTasks': resume_count,
                  'missingPaths': missing_paths, 'readOnlyTasks': history_count, 'settings': settings_copied,
                  'profile': str(destination)}
        (staged / 'migration-report.json').write_text(json.dumps(report, ensure_ascii=False), encoding='utf-8')
        (staged / '.uav-migrated-profile').write_text('2\n', encoding='ascii')
        staged.rename(_filesystem_path(destination))
    return report
