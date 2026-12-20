"""Isolated Browser preview service speaking newline-delimited JSON over pipes."""

import argparse
import json
import multiprocessing
import os
from pathlib import Path
from queue import Empty
import re
import sys
from uuid import uuid4

if __name__ == '__main__':
    multiprocessing.freeze_support()

from velour.metadata import VERSION


PROTOCOL_VERSION = 5
MAX_REQUEST_BYTES = 2 * 1024 * 1024


class Workbench:
    def __init__(self, root, *, desktop_version=VERSION, app_dir=None, isolated=True):
        from velour.core import config
        from velour.core.subscriptions import Subscriber
        from velour.core.task_service import TaskService
        from velour.i18n.locales import LANGUAGES, set_lang

        self.root = root
        self.isolated = isolated
        self.desktop_version = desktop_version
        self.imported_history = set()
        if isolated:
            profile_marker = root / '.uav-migrated-profile'
            if profile_marker.is_file() and profile_marker.read_text(encoding='ascii').strip() == '2':
                from velour.entrypoints.workbench_migration import HISTORY_MAP

                self.imported_history = {tuple(item) for item in json.loads(
                    (root / HISTORY_MAP).read_text(encoding='utf-8'))}
        configured = config.get_download_directory()
        if configured and Path(configured).is_absolute():
            self.destination = configured
        elif not isolated and app_dir:
            self.destination = str(Path(app_dir) / 'download')
        else:
            self.destination = str(root / 'Downloads')
        self.notify_on_complete = config.get_notify_on_complete()
        self.notify_on_tracking_new = config.get_notify_on_tracking_new()
        self.close_to_tray = config.get_close_to_tray()
        self.auto_collect_clipboard = config.get_auto_collect_clipboard()
        self._clipboard_sequence = None
        theme = config._load_prefs().get('theme')
        self.theme = theme if theme in ('dark', 'light', 'system') else None
        configured_lang = config.get_ui_lang()
        self.language = configured_lang if configured_lang in dict(LANGUAGES) else 'zh-Hans'
        set_lang(self.language)
        config.load_cf_overrides()
        self.queue = config.queue_csv_path()
        self.service = TaskService(self.queue, subscriber=Subscriber(self.queue))
        from functools import partial
        from velour.core.url_import import file_urls

        self.service.files.reader = partial(file_urls, max_json_urls=None)
        self.service.ready.result()
        self.question = None
        self.discovery = None
        self.tracking = None
        self.preferences = None
        self.closed = False
        self._session = uuid4().hex
        self._revision = 0
        self._items = {}
        self._rows = {}
        self._paused = False
        self._imports = {}
        self._seen_snapshot = False

    def execute(self, method, params):
        if method == 'hello':
            if params.get('protocol') != PROTOCOL_VERSION:
                raise ValueError('界面与下载服务的协议版本不匹配。')
            self._tracking().begin()
            return {'protocol': PROTOCOL_VERSION, 'version': self.desktop_version,
                    'mode': 'isolated' if self.isolated else 'production',
                    'profile': str(self.root), 'destination': self.destination, 'theme': self.theme,
                    'lang': self.language, 'closeToTray': self.close_to_tray,
                    'notifyOnTrackingNew': self.notify_on_tracking_new}
        if method == 'tasks.snapshot':
            return self.snapshot(params.get('cursor'), collect_clipboard=params.get('collectClipboard') is True)
        if method == 'tasks.confirm-creator':
            token, accepted = params.get('token'), params.get('accepted')
            if not self.question or token != self.question['token'] or type(accepted) is not bool:
                raise ValueError('确认请求已失效。')
            self.question = None
            result = self.service.submit('confirm_creator', token, accepted).result()
            if accepted:
                self.service.submit('save').result()
            return {'accepted': bool(result)}
        if method == 'tasks.add':
            return self.add(params)
        if method == 'tasks.submit-draft':
            return self.submit_draft(params)
        if method == 'tasks.export':
            return self.export_queue(params)
        if method == 'tasks.save':
            self.service.submit('save').result()
            return {'saved': True}
        if method == 'tasks.open-destination':
            directory = Path(self.destination)
            directory.mkdir(parents=True, exist_ok=True)
            os.startfile(directory)
            return {'opened': True}
        if method == 'tasks.import-files':
            return self.import_files(params)
        if method == 'tasks.read-link-files':
            return self.read_link_files(params)
        if method == 'tasks.local-subtitles':
            return self.local_subtitles(params)
        if method == 'tasks.action':
            return self.act(params)
        if method == 'tasks.product':
            return self.product(params)
        if method == 'tasks.undo-remove':
            restored = self.service.submit('undo_remove').result()
            if restored:
                self.service.submit('save').result()
            return {'restored': bool(restored)}
        if method.startswith('browse.'):
            return self.browse(method, params)
        if method.startswith('tracking.'):
            return self._tracking().execute(method.split('.', 1)[1], params)
        if method.startswith(('settings.', 'updates.')):
            if self.preferences is None:
                from velour.entrypoints.workbench_settings import WorkbenchSettings

                self.preferences = WorkbenchSettings(self)
            return self.preferences.execute(method, params)
        if method == 'app.shutdown':
            if self.discovery:
                self.discovery.close()
            if self.tracking:
                self.tracking.close()
            if self.preferences:
                self.preferences.close()
            self.service.close().result()
            self.closed = True
            return {'saved': True}
        raise ValueError('无法处理此操作。')

    def set_destination(self, path):
        self.destination = path
        if self.discovery:
            self.discovery.destination = path
        if self.tracking:
            self.tracking.set_destination(path)

    def _tracking(self):
        if self.tracking is None:
            from velour.entrypoints.workbench_tracking import Tracking

            self.tracking = Tracking(self.service, self.destination)
        return self.tracking

    def browse(self, method, params):
        if self.discovery is None:
            from velour.entrypoints.workbench_discovery import Discovery

            self.discovery = Discovery(self.service, self.queue, self.destination)
        browser = self.discovery
        if method == 'browse.options':
            return browser.options()
        if method == 'browse.previous':
            return browser.previous_picks(params.get('action'))
        if method == 'browse.filters':
            return browser.filters(params.get('start') is True)
        if method == 'browse.scan':
            return browser.start_scan(params.get('revision'))
        if method == 'browse.scan-status':
            return browser.scan_status(params)
        if method == 'browse.load':
            return browser.load(params)
        if method == 'browse.status':
            return browser.status(params.get('revision'))
        if method == 'browse.credits':
            return browser.credit_status(params.get('revision'))
        if method == 'browse.cancel':
            return browser.cancel(params.get('revision'), credits_only=params.get('creditsOnly') is True)
        if method == 'browse.select':
            return browser.selection(params.get('keys'))
        if method == 'browse.submit':
            return browser.submit(params)
        if method == 'browse.open':
            return browser.open_work(params.get('key'))
        if method == 'browse.open-site':
            return browser.open_site(params.get('site'))
        if method == 'browse.creator':
            result = browser.edit_creator(params)
            if self.tracking:
                self.tracking.creator_changed()
            return result
        raise ValueError('未知的发现页操作。')

    def collect_clipboard(self):
        from velour.core.url_import import draft_links
        from velour.entrypoints.workbench_clipboard import changed_text

        content = changed_text(self._clipboard_sequence)
        if content is None:
            return 0
        self._clipboard_sequence, text = content
        candidates = ' '.join(re.findall(r'https?://\S+', text))
        urls = list(dict.fromkeys(url for _, url in draft_links(candidates, allow_listing=False) if url))
        if not urls:
            return 0
        result = self.service.submit('add_batch', [{'url': url} for url in urls], self.destination,
                                     False, {'entry': 'clipboard'}).result()
        if result['added']:
            self.service.submit('save').result()
        return result['added']

    def snapshot(self, cursor=None, *, collect_clipboard=False):
        from velour.apps.downloads import ACTIVE_STATES, FAILED_STATES, PAUSED_STATES, QUEUED_STATES, SAVED_STATE, video_code
        from velour.core.subscriptions import work_key
        from velour.core.task_outcome import can_retry_video, effective_outcome, is_completed_successfully, persistent_problem
        from velour.sites.hanime1 import canonical_watch

        manager = self.service.manager
        notices = []
        clipboard_added = 0
        if collect_clipboard and self.auto_collect_clipboard:
            try:
                clipboard_added = self.collect_clipboard()
            except (OSError, ValueError) as error:
                notices.append(str(error))
        for source in (manager.space_notices, self.service.errors):
            while True:
                try:
                    notices.append(source.get_nowait())
                except Empty:
                    break
        previous = self._rows
        base = f'{self._session}:{self._revision}'
        items = {}
        rows = {}
        for item in manager.snapshot_items():
            job_id = item.job_id or item.url
            items[job_id] = item
            if item == self._items.get(job_id):
                rows[job_id] = previous[job_id]
                continue
            outcome = effective_outcome(item)
            error, error_code = persistent_problem(item)
            read_only = (item.url, item.dest) in self.imported_history
            try:
                code = video_code(item.url, item.name)
            except ValueError:
                code = ''
            rows[job_id] = {
                'id': job_id, 'url': item.url, 'title': item.name or item.url,
                'code': code, 'updatedAt': item.updated_at,
                'workKey': work_key(item.url), 'local': item.local,
                'source': item.task_source, 'creator': item.creator_name,
                'canCancel': item.can_cancel and not read_only, 'hasVideo': item.has_video, 'readOnly': read_only,
                'category': ('active' if item.state in ACTIVE_STATES else
                             'queued' if item.state in QUEUED_STATES or item.state == SAVED_STATE else
                             'failed' if item.state in FAILED_STATES else
                             'paused' if item.state in PAUSED_STATES else ''),
                'incomplete': not read_only and can_retry_video(item),
                'queued': not read_only and item.state in ACTIVE_STATES | QUEUED_STATES | {SAVED_STATE, '已暫停'}
                and item.state not in {'取消中', '停止中'},
                'state': item.state, 'action': '' if read_only else item.action, 'progress': item.progress,
                'speed': item.speed, 'eta': item.eta, 'error': error, 'destination': item.dest,
                'errorCode': error_code, 'phase': outcome.phase,
                'complete': is_completed_successfully(item), 'video': outcome.video,
                'subtitle': outcome.subtitle, 'resume': item.resume_hint,
                'scheduledAt': item.not_before, 'retryAt': item.next_retry_at,
            }
            if outcome.video == 'succeeded' and not item.local:
                creator_link = canonical_watch(item.url)
                if creator_link:
                    rows[job_id]['creatorLink'] = creator_link
        order = list(rows)
        order_changed = order != list(previous)
        changed = [row for job_id, row in rows.items() if row != previous.get(job_id)]
        completion = None
        if self.notify_on_complete and self._seen_snapshot:
            from velour.core import config

            completed = [row for row in changed if not row['local'] and row['complete']
                         and not previous.get(row['id'], {}).get('complete')]
            if any(row['source'] == 'subscription' for row in completed):
                if config.get_subscriber_preferences()['subscription_mode'] == 'silent':
                    completed = [row for row in completed if row['source'] != 'subscription']
            if completed:
                completion = {'ids': [row['id'] for row in completed],
                              'style': config.get_completion_notification_style()}
        self._seen_snapshot = True
        self._items = items
        paused = manager.dispatch_paused
        imports = dict(running=0, paused=0, stopping=0, added=0)
        for pool in (getattr(self.service, 'listings', None), getattr(self.service, 'files', None)):
            if pool is not None:
                counts = pool.snapshot()
                for key in imports:
                    imports[key] += counts.get(key, 0)
        if changed or order_changed or paused != self._paused or imports != self._imports:
            self._revision += 1
        self._rows, self._paused, self._imports = rows, paused, imports

        result = {'cursor': f'{self._session}:{self._revision}', 'paused': paused,
                  'imports': imports, 'notices': list(dict.fromkeys(notices))}
        while not self.question or not self.service.awaiting_creator(self.question['token']):
            self.question = None
            try:
                token, url = self.service.creator_confirmations.get_nowait()
            except Empty:
                break
            self.question = {'token': token, 'url': url}
        result['question'] = self.question
        if clipboard_added:
            result['clipboardAdded'] = clipboard_added
        if completion:
            result['completion'] = completion
        if cursor != base:
            return dict(result, rows=list(rows.values()))
        result.update(base=base, changes=changed)
        if order_changed:
            result['order'] = order
        return result

    def add(self, params):
        from velour.core.subscriptions import work_key
        from velour.sites import validate_url

        urls = params.get('urls')
        if (not isinstance(urls, list) or not 1 <= len(urls) <= 100
                or any(not isinstance(url, str) or len(url) > 2048 for url in urls)):
            raise ValueError('每次可提交 1 至 100 条作品链接。')
        destination = params.get('destination')
        if destination is None:
            destination = self.destination
        elif (not isinstance(destination, str) or not Path(destination).is_absolute()
              or any(ord(char) < 32 for char in destination) or not Path(destination).is_dir()):
            raise ValueError('请选择可访问的下载目录。')
        existing = {work_key(item.url) for item in self.service.manager.snapshot_items()}
        result = []
        for original in urls:
            url = original.strip()
            key = work_key(url)
            if not url.startswith(('https://', 'http://')) or not validate_url(url):
                result.append({'url': original, 'status': 'unsupported'})
            elif key in existing:
                result.append({'url': original, 'status': 'duplicate'})
            else:
                try:
                    if params.get('start') is True:
                        accepted = self.service.submit('enqueue', url, destination).result()
                        if not accepted:
                            raise ValueError('任务未接受。')
                    else:
                        accepted = self.service.submit('add_video', {'url': url}, destination).result()
                        if accepted is False:
                            raise ValueError('任务未接受。')
                    existing.add(key)
                    result.append({'url': original, 'status': 'accepted'})
                except (OSError, ValueError) as error:
                    result.append({'url': original, 'status': 'failed', 'error': str(error)})
        if any(item['status'] == 'accepted' for item in result):
            self.service.submit('save').result()
        return result

    def submit_draft(self, params):
        from velour.entrypoints.workbench_batch import batch_destination, batch_options

        urls = params.get('urls')
        if (not isinstance(urls, list) or not 1 <= len(urls) <= 100
                or any(not isinstance(url, str) or not url or len(url) > 2048
                       or any(char.isspace() for char in url) for url in urls)):
            raise ValueError('每次可提交 1 至 100 条作品链接。')
        destination = batch_destination(params, self.destination)
        options = batch_options(params)
        imported = params.get('imported', [])
        if not isinstance(imported, list) or len(imported) > len(urls) or any(url not in urls for url in imported):
            raise ValueError('导入链接与当前批次不一致。')
        options['inline_creator'] = True
        options['imported'] = frozenset(imported)
        result = self.service.submit(
            'submit_link_draft', '\n'.join(urls), destination, params.get('start') is True, options,
        ).result()
        self.service.submit('save').result()
        return result['rows']

    def export_queue(self, params):
        value = params.get('path')
        if not isinstance(value, str) or not Path(value).is_absolute() or any(ord(char) < 32 for char in value):
            raise ValueError('请选择导出文件。')
        path = Path(value).resolve()
        if path.suffix.lower() not in {'.csv', '.json'}:
            raise ValueError('请选择 CSV 或 JSON 导出文件。')
        if path.name.casefold() == 'download_queue.csv' or path.is_relative_to(Path(self.queue).resolve().parent):
            raise ValueError('请选择应用数据目录之外的导出文件。')
        self.service.submit('export', str(path)).result()
        return {'path': str(path)}

    def import_files(self, params):
        from velour.core.subscriptions import VIDEO_EXTENSIONS
        from velour.entrypoints.workbench_batch import batch_destination

        values = params.get('paths')
        if not isinstance(values, list) or not values or any(not isinstance(path, str) for path in values):
            raise ValueError('请选择要导入的文件。')
        lists, videos = [], []
        for value in dict.fromkeys(values):
            path = Path(value)
            if not path.is_absolute() or path.is_symlink() or not path.is_file():
                continue
            if path.suffix.lower() in VIDEO_EXTENSIONS:
                videos.append(str(path.resolve()))
            elif path.suffix.lower() in {'.txt', '.csv', '.json'}:
                lists.append(str(path.resolve()))
        destination = batch_destination(params, self.destination)
        added = self.service.submit('local_subtitles', videos).result() if videos else 0
        if lists:
            self.service.submit('import_files', lists, destination).result()
        return {'lists': len(lists), 'videos': added, 'skipped': len(values) - len(lists) - added}

    def read_link_files(self, params):
        from threading import Event
        from velour.core.url_import import file_urls

        values = params.get('paths')
        if not isinstance(values, list) or not 1 <= len(values) <= 32:
            raise ValueError('每次最多读取 32 个链接文件。')
        paths = []
        size = 0
        for value in values:
            if not isinstance(value, str) or not Path(value).is_absolute() or any(ord(char) < 32 for char in value):
                raise ValueError('请选择链接文件。')
            path = Path(value)
            if path.suffix.lower() not in {'.txt', '.csv', '.json'} or not path.is_file():
                raise ValueError('请选择可读取的 TXT、CSV 或 JSON 链接文件。')
            size += path.stat().st_size
            paths.append(path)
        if size > 16 * 1024 * 1024:
            raise ValueError('链接文件合计不能超过 16 MiB。')
        links = {}
        for url in file_urls(paths, Event(), max_json_urls=None):
            links[url] = None
            if len(links) > 10_000:
                raise ValueError('每次最多预览 10,000 条链接。')
        return {'urls': list(links)}

    def local_subtitles(self, params):
        from velour.core.subscriptions import VIDEO_EXTENSIONS

        values = params.get('paths')
        if not isinstance(values, list) or not 1 <= len(values) <= 32:
            raise ValueError('每次最多选择 32 个本地视频。')
        paths = {}
        for value in values:
            if not isinstance(value, str) or any(ord(char) < 32 for char in value):
                continue
            path = Path(value)
            if path.is_absolute() and path.suffix.lower() in VIDEO_EXTENSIONS and not path.is_symlink() and path.is_file():
                resolved = str(path.resolve())
                paths[os.path.normcase(resolved)] = resolved
        added = 0
        if paths:
            added = self.service.submit('local_subtitles', list(paths.values())).result()
        return {'added': added, 'skipped': len(values) - added}

    def act(self, params):
        from velour.apps.downloads import ACTIVE_STATES, QUEUED_STATES

        action = params.get('action')
        if action in {'clear_all', 'cancel_all', 'stop_imports'}:
            if action != 'stop_imports' and params.get('confirmed') is not True:
                raise ValueError('请先确认全局操作。')
            self.service.submit(action).result()
            return {'accepted': True}
        if action in {'pause_all', 'resume_dispatch'}:
            return {'accepted': bool(self.service.submit(action).result())}
        ids = params.get('ids')
        if (not isinstance(ids, list) or not ids or len(ids) > 20_000
                or any(not isinstance(task_id, str) for task_id in ids)):
            raise ValueError('请选择要操作的任务。')
        rows = {item.job_id or item.url: item for item in self.service.manager.snapshot_items()}
        if action == 'cancel':
            eligible = {key: rows[key].url for key in dict.fromkeys(ids)
                        if key in rows and rows[key].can_cancel
                        and (rows[key].url, rows[key].dest) not in self.imported_history}
            if params.get('details') is not True:
                return {'count': self.service.submit('cancel_many', list(eligible.values())).result()}
            canceled = set(self.service.submit('cancel_many', list(eligible.values()), True).result())
            return [{'id': key, 'accepted': True} if eligible.get(key) in canceled
                    else {'id': key, 'accepted': False, 'reason': 'state_changed'}
                    for key in dict.fromkeys(ids)]
        if action == 'remove':
            records = [rows[key] for key in dict.fromkeys(ids) if key in rows]
            if not records:
                raise ValueError('任务已移除。')
            if any(row.state in ACTIVE_STATES | QUEUED_STATES for row in records) and params.get('confirmed') is not True:
                raise ValueError('请确认停止并移除这些任务。')
            can_undo = self.service.submit('remove_records', [row.job_id for row in records], False).result()
            self.service.submit('save').result()
            return {'count': len(records), 'undoable': bool(can_undo)}
        if action == 'start_subscription':
            urls = [rows[key].url for key in dict.fromkeys(ids)
                    if key in rows and rows[key].task_source == 'subscription'
                    and rows[key].action in {'start', 'resume', 'retry'} and rows[key].state != '已取消'
                    and (rows[key].url, rows[key].dest) not in self.imported_history]
            return {'count': self.service.submit('start_subscription_tasks', urls).result() if urls else 0}
        service_action = {'start': 'retry', 'retry': 'retry', 'resume': 'resume', 'pause': 'pause'}.get(action)
        if not service_action:
            raise ValueError('任务操作无效。')
        result = []
        for task_id in dict.fromkeys(ids):
            item = rows.get(task_id)
            if item and (item.url, item.dest) in self.imported_history:
                result.append({'id': task_id, 'accepted': False, 'reason': 'read_only', 'error': '迁移副本中的旧版成品为只读。'})
                continue
            if item is None or item.action != action:
                result.append({'id': task_id, 'accepted': False, 'reason': 'state_changed', 'error': '任务状态已变化。'})
                continue
            try:
                accepted = bool(self.service.submit(service_action, item.url).result())
                receipt = {'id': task_id, 'accepted': accepted}
                if not accepted:
                    receipt['reason'] = 'declined'
                result.append(receipt)
            except (OSError, ValueError) as error:
                result.append({'id': task_id, 'accepted': False, 'error': str(error)})
        return result

    def product(self, params):
        action = params.get('action')
        key = params.get('id')
        row = next((row for row in self.service.manager.snapshot_items() if (row.job_id or row.url) == key), None)
        if row is None or action not in {'folder', 'watch', 'subtitles', 'inspect'}:
            raise ValueError('任务已变更，请刷新后重试。')
        directory = Path(row.url).parent if row.local else Path(row.dest)
        if action == 'folder':
            if not directory.is_absolute() or not directory.is_dir():
                raise ValueError('此任务的保存目录不存在或无法访问。')
            os.startfile(directory)
            return {'accepted': True}

        if action == 'inspect' and (not directory.is_absolute() or not directory.is_dir()):
            return {'status': 'missing_folder', 'subtitles': []}
        if action == 'inspect' and not row.local and not row.output_filename:
            return {'status': 'unrecorded', 'subtitles': []}
        path = Path(row.url) if row.local else Path(row.dest) / row.output_filename
        suffixes = {'.mp4', '.mkv', '.ts', '.mov', '.m4v', '.webm', '.avi'}
        trusted = (row.has_video and path.is_absolute() and path.suffix.lower() in suffixes
                   and not path.is_symlink() and path.is_file())
        if trusted and not row.local:
            trusted = (row.error_code != 'subtitle_source_changed'
                       and path.resolve().parent == Path(row.dest).resolve()
                       and path.stat().st_size == row.output_bytes)
        if action == 'inspect':
            if not trusted:
                return {'status': 'unavailable', 'subtitles': []}
            from velour.subtitles.engine import subtitle_paths

            subtitles = [language for language, filename in subtitle_paths(str(path)).items()
                         if not Path(filename).is_symlink() and Path(filename).is_file()]
            return {'status': 'available', 'subtitles': subtitles}
        if not trusted:
            raise ValueError('找不到可验证的视频文件。请检查任务的保存目录。')
        if action == 'subtitles':
            if (row.url, row.dest) in self.imported_history:
                raise ValueError('迁移副本中的旧版成品为只读。')
            self.service.submit('product_subtitles', row.job_id, '').result()
        else:
            os.startfile(path)
        return {'accepted': True}


def serve(app, source, sink):
    from collections import OrderedDict

    replies = OrderedDict()
    initialized = False
    while line := source.readline(MAX_REQUEST_BYTES + 1):
        if len(line) > MAX_REQUEST_BYTES:
            raise ValueError('Protocol frame exceeds the size limit.')
        identifier = None
        request = None
        try:
            request = json.loads(line)
            identifier = request['id']
            method = request['method']
            params = request.get('params', {})
            if type(identifier) is not int or not isinstance(method, str) or not isinstance(params, dict):
                raise ValueError('请求格式无效。')
            if not initialized and method != 'hello':
                raise ValueError('请先初始化下载服务。')
            if identifier in replies:
                previous, response = replies[identifier]
                if previous != request:
                    raise ValueError('请求编号已被其他操作使用。')
            else:
                result = app.execute(method, params)
                if method == 'hello':
                    initialized = True
                response = {'id': identifier, 'result': result}
                if method in {'tasks.confirm-creator', 'tasks.add', 'tasks.submit-draft', 'tasks.action',
                              'tasks.import-files', 'browse.previous', 'browse.submit',
                              'tracking.submit', 'tracking.apply', 'tracking.author',
                              'tracking.clear', 'tracking.settings', 'tracking.assign'}:
                    replies[identifier] = (request, response)
                    if len(replies) > 32:
                        replies.popitem(last=False)
        except (ValueError, TypeError, KeyError, AttributeError, OSError) as error:
            response = {'id': identifier, 'error': str(error)}
        sink.write(json.dumps(response, ensure_ascii=False).encode('utf-8') + b'\n')
        sink.flush()
        if app.closed:
            return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', type=Path, default=None)
    parser.add_argument('--app-dir', type=Path, default=None)
    parser.add_argument('--desktop-version', default=VERSION)
    parser.add_argument('--prepare-legacy-profile', type=Path, metavar='QUEUE_CSV')
    parser.add_argument('--legacy-data', type=Path)
    parser.add_argument('--include-credentials', action='store_true')
    parser.add_argument('--hold-startup', action='store_true')
    parser.add_argument('--migration-report', action='store_true')
    options = parser.parse_args()
    if options.prepare_legacy_profile:
        if options.profile is None:
            parser.error('--prepare-legacy-profile requires --profile')
        from velour.core.paths import product_data_dir
        from velour.entrypoints.workbench_migration import prepare_legacy_profile

        try:
            result = prepare_legacy_profile(
                options.prepare_legacy_profile,
                options.legacy_data or product_data_dir(migrate=False),
                options.profile, include_credentials=options.include_credentials,
                hold_startup=options.hold_startup)
        except Exception as error:
            if not options.migration_report:
                raise
            message = (str(error) if type(error) is ValueError else
                       '无法读取或保存迁移数据。请确认已关闭旧版 Browser，并检查文件与目录权限。')
            print(json.dumps({'error': message}, ensure_ascii=True))
            raise SystemExit(1) from None
        print(json.dumps(result, ensure_ascii=True))
        return
    if options.legacy_data or options.include_credentials or options.hold_startup or options.migration_report:
        parser.error('legacy options require --prepare-legacy-profile')
    isolated = options.profile is not None
    if isolated:
        root = options.profile.resolve()
        root.mkdir(parents=True, exist_ok=True)
        os.environ['APPDATA'] = str(root / 'Roaming')
        os.environ['LOCALAPPDATA'] = str(root / 'Local')
        lock_file = root / '.profile.lock'
    else:
        from velour.core.paths import product_data_dir

        root = product_data_dir().resolve()
        root.mkdir(parents=True, exist_ok=True)
        lock_file = root / '.browser.lock'
    wire = os.fdopen(os.dup(sys.stdout.fileno()), 'wb')
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    with wire, lock_file.open('a+b') as lock:
        if os.name == 'nt':
            import msvcrt

            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        app_dir = options.app_dir.resolve() if options.app_dir else None
        app = Workbench(root, desktop_version=options.desktop_version, app_dir=app_dir, isolated=isolated)
        try:
            serve(app, sys.stdin.buffer, wire)
        finally:
            if not app.closed:
                app.execute('app.shutdown', {})


if __name__ == '__main__':
    main()
