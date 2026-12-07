"""Isolated Browser preview service speaking newline-delimited JSON over pipes."""

import argparse
import json
import os
from pathlib import Path
from queue import Empty
import sys
from uuid import uuid4


PROTOCOL_VERSION = 4
MAX_REQUEST_BYTES = 2 * 1024 * 1024


class Workbench:
    def __init__(self, root):
        from uav_downloader.core import config
        from uav_downloader.core.subscriptions import Subscriber
        from uav_downloader.core.task_service import TaskService
        from uav_downloader.i18n.locales import set_lang

        self.root = root
        self.destination = str(root / 'Downloads')
        set_lang('zh-Hans')
        config.load_cf_overrides()
        self.queue = config.queue_csv_path()
        self.service = TaskService(self.queue, subscriber=Subscriber(self.queue))
        self.service.ready.result()
        self.discovery = None
        self.tracking = None
        self.closed = False
        self._session = uuid4().hex
        self._revision = 0
        self._items = {}
        self._rows = {}
        self._paused = False

    def execute(self, method, params):
        if method == 'hello':
            from uav_downloader.metadata import VERSION

            if params.get('protocol') != PROTOCOL_VERSION:
                raise ValueError('界面与下载服务的协议版本不匹配。')
            self._tracking().begin()
            return {'protocol': PROTOCOL_VERSION, 'version': VERSION,
                    'profile': str(self.root), 'destination': self.destination}
        if method == 'tasks.snapshot':
            return self.snapshot(params.get('cursor'))
        if method == 'tasks.add':
            return self.add(params)
        if method == 'tasks.action':
            return self.act(params)
        if method.startswith('browse.'):
            return self.browse(method, params)
        if method.startswith('tracking.'):
            return self._tracking().execute(method.split('.', 1)[1], params)
        if method == 'app.shutdown':
            if self.discovery:
                self.discovery.close()
            if self.tracking:
                self.tracking.close()
            self.service.close().result()
            self.closed = True
            return {'saved': True}
        raise ValueError('无法处理此操作。')

    def _tracking(self):
        if self.tracking is None:
            from uav_downloader.entrypoints.workbench_tracking import Tracking

            self.tracking = Tracking(self.service, self.destination)
        return self.tracking

    def browse(self, method, params):
        if self.discovery is None:
            from uav_downloader.entrypoints.workbench_discovery import Discovery

            self.discovery = Discovery(self.service, self.queue, self.destination)
        browser = self.discovery
        if method == 'browse.options':
            return browser.options()
        if method == 'browse.load':
            return browser.load(params)
        if method == 'browse.status':
            return browser.status(params.get('revision'))
        if method == 'browse.credits':
            return browser.credit_status(params.get('revision'))
        if method == 'browse.select':
            return browser.selection(params.get('keys'))
        if method == 'browse.submit':
            return browser.submit(params)
        if method == 'browse.open':
            return browser.open_work(params.get('key'))
        if method == 'browse.creator':
            result = browser.edit_creator(params)
            if self.tracking:
                self.tracking.creator_changed()
            return result
        raise ValueError('未知的发现页操作。')

    def snapshot(self, cursor=None):
        from uav_downloader.apps.downloads import ACTIVE_STATES, QUEUED_STATES, SAVED_STATE
        from uav_downloader.core.subscriptions import work_key
        from uav_downloader.core.task_outcome import effective_outcome, is_completed_successfully

        manager = self.service.manager
        notices = []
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
            rows[job_id] = {
                'id': job_id, 'url': item.url, 'title': item.name or item.url,
                'workKey': work_key(item.url), 'local': item.local,
                'source': item.task_source, 'creator': item.creator_name,
                'queued': item.state in ACTIVE_STATES | QUEUED_STATES | {SAVED_STATE, '已暫停'}
                and item.state not in {'取消中', '停止中'},
                'state': item.state, 'action': item.action, 'progress': item.progress,
                'speed': item.speed, 'eta': item.eta, 'error': item.error, 'destination': item.dest,
                'complete': is_completed_successfully(item), 'video': outcome.video,
                'subtitle': outcome.subtitle, 'resume': item.resume_hint,
                'scheduledAt': item.not_before, 'retryAt': item.next_retry_at,
            }
        order = list(rows)
        order_changed = order != list(previous)
        changed = [row for job_id, row in rows.items() if row != previous.get(job_id)]
        self._items = items
        paused = manager.dispatch_paused
        if changed or order_changed or paused != self._paused:
            self._revision += 1
        self._rows, self._paused = rows, paused

        result = {'cursor': f'{self._session}:{self._revision}', 'paused': paused,
                  'notices': list(dict.fromkeys(notices))}
        if cursor != base:
            return dict(result, rows=list(rows.values()))
        result.update(base=base, changes=changed)
        if order_changed:
            result['order'] = order
        return result

    def add(self, params):
        from uav_downloader.core.subscriptions import work_key
        from uav_downloader.sites import validate_url

        urls = params.get('urls')
        if (not isinstance(urls, list) or not 1 <= len(urls) <= 100
                or any(not isinstance(url, str) or len(url) > 2048 for url in urls)):
            raise ValueError('每次可提交 1 至 100 条作品链接。')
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
                        accepted = self.service.submit('enqueue', url, self.destination).result()
                        if not accepted:
                            raise ValueError('任务未接受。')
                    else:
                        self.service.submit('add_video', {'url': url}, self.destination).result()
                    existing.add(key)
                    result.append({'url': original, 'status': 'accepted'})
                except (OSError, ValueError) as error:
                    result.append({'url': original, 'status': 'failed', 'error': str(error)})
        if any(item['status'] == 'accepted' for item in result):
            self.service.submit('save').result()
        return result

    def act(self, params):
        action = params.get('action')
        if action in {'pause_all', 'resume_dispatch'}:
            return {'accepted': bool(self.service.submit(action).result())}
        ids = params.get('ids')
        if (not isinstance(ids, list) or not ids or len(ids) > 20_000
                or any(not isinstance(task_id, str) for task_id in ids)):
            raise ValueError('请选择要操作的任务。')
        service_action = {'start': 'retry', 'retry': 'retry', 'resume': 'resume', 'pause': 'pause'}.get(action)
        if not service_action:
            raise ValueError('任务操作无效。')
        rows = {item.job_id or item.url: item for item in self.service.manager.snapshot_items()}
        result = []
        for task_id in dict.fromkeys(ids):
            item = rows.get(task_id)
            if item is None or item.action != action:
                result.append({'id': task_id, 'accepted': False, 'error': '任务状态已变化。'})
                continue
            try:
                accepted = bool(self.service.submit(service_action, item.url).result())
                result.append({'id': task_id, 'accepted': accepted})
            except (OSError, ValueError) as error:
                result.append({'id': task_id, 'accepted': False, 'error': str(error)})
        return result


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
                if method in {'tasks.add', 'tasks.action', 'browse.submit',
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
    parser.add_argument('--profile', required=True, type=Path)
    root = parser.parse_args().profile.resolve()
    root.mkdir(parents=True, exist_ok=True)
    os.environ['APPDATA'] = str(root / 'Roaming')
    os.environ['LOCALAPPDATA'] = str(root / 'Local')
    wire = os.fdopen(os.dup(sys.stdout.fileno()), 'wb')
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    with wire, (root / '.profile.lock').open('a+b') as lock:
        if os.name == 'nt':
            import msvcrt

            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        app = Workbench(root)
        try:
            serve(app, sys.stdin.buffer, wire)
        finally:
            if not app.closed:
                app.execute('app.shutdown', {})


if __name__ == '__main__':
    main()
