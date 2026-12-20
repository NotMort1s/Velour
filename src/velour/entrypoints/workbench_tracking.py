"""Run Browser subscription commands outside the desktop request loop."""

from concurrent.futures import CancelledError
from math import ceil
from pathlib import Path
from queue import Empty, SimpleQueue
import threading
import time
from uuid import uuid4

from velour.core import config
from velour.core.latest_job import LatestJob
from velour.core.stop import DownloadStopped, StopContext, StopReason, stop_scope
from velour.core.subscriptions import artist_name_key, canonical_watch, creator_search, subscription_destination


class Tracking:
    def __init__(self, service, destination):
        self.service = service
        self.source = service.subscriber
        self.destination = destination
        self.worker, self.transfer_worker, self.reader = LatestJob(), LatestJob(), LatestJob()
        self.events = SimpleQueue()
        self.active = self.transfer = self.read = None
        self.stop = self.transfer_stop = None
        self.operation = self.error = ''
        self.outcome = ''
        self.transfer_id = 0
        self.transfer_outcome = self.transfer_error = ''
        self.progress, self.authors_progress, self.work_errors, self.receipt = {}, {}, {}, {}
        self.view = {'authors': [], 'updates': []}
        self.review = []
        self.directory = None
        self.settings = config.get_subscriber_preferences()
        self.session = uuid4().hex
        self.version = 0
        self.view_version = 0
        self.read_version = 0
        self.needs_view = False
        self.needs_baseline = False
        self.retry_wait = 0
        self.begun = self.closed = False
        self._auto_lock = threading.Lock()
        self._auto_timer = None
        self.next_auto_check_at = None

    def _changed(self):
        self.version += 1

    def set_destination(self, path):
        self.destination = path
        self._changed()

    def begin(self):
        if self.begun:
            return
        self.begun = True

        def load(stop):
            self.source.reconcile()
            self.events.put({'view': self.source.view()})
            if self.settings['subscription_check_on_startup']:
                return self._check(stop)
            return {'view': self.source.view()}

        self._start('check' if self.settings['subscription_check_on_startup'] else 'startup', load)
        self._schedule_auto_check()

    def _schedule_auto_check(self, delay_seconds=None):
        with self._auto_lock:
            if self._auto_timer is not None:
                self._auto_timer.cancel()
                self._auto_timer = None
            minutes = int(self.settings.get('subscription_auto_check_minutes') or 0)
            if self.closed or minutes <= 0:
                self.next_auto_check_at = None
                return
            wait = float(delay_seconds if delay_seconds is not None else minutes * 60)
            self.next_auto_check_at = time.time() + wait
            timer = threading.Timer(wait, self._on_auto_check_due)
            timer.daemon = True
            self._auto_timer = timer
            timer.start()

    def _on_auto_check_due(self):
        if self.closed:
            return
        if self.active is not None or self.transfer is not None:
            self._schedule_auto_check(delay_seconds=60)
            return
        try:
            self._start('check', lambda stop: self._check(stop))
        except ValueError:
            self._schedule_auto_check(delay_seconds=60)
            return
        self._schedule_auto_check()

    def _start(self, name, work, *, transfer=False):
        if self.closed or (self.transfer is not None if transfer else self.active is not None):
            raise ValueError('已有操作正在进行，请等待完成。')
        stop = StopContext()

        def run():
            with stop_scope(stop):
                stop.check()
                return work(stop)

        if transfer:
            self.transfer_stop = stop
            self.transfer_id += 1
            self.transfer_outcome = self.transfer_error = ''
            self.receipt = {}
            self.transfer = self.transfer_worker.submit(run)
        else:
            self.error = ''
            self.stop = stop
            self.operation = name
            self.outcome = ''
            self.progress, self.authors_progress = {}, {}
            self.active = self.worker.submit(run)
        self._changed()
        return {'started': True}

    def _check(self, stop, author='', *, retry=False, baseline=()):
        retry_urls = tuple(self.work_errors) if retry else ()
        view = self.source.check(author, self.destination, stop=stop, progress=self.events.put,
                                 baseline_ids=baseline, retry_only=retry, retry_urls=retry_urls)
        return {'view': view}

    def _review(self, records):
        rows, grouped = [], {}
        for source in records:
            row = dict(source, candidate=source.get('candidate') or uuid4().hex)
            if row.get('artist') and row.get('artist_source'):
                key = artist_name_key(row['artist']), row['artist_source']
                files = row.get('files') or ([row['file']] if row.get('file') else [])
                if key in grouped:
                    existing = grouped[key]
                    existing['files'] = list(dict.fromkeys([*existing['files'], *files]))
                    continue
                row['files'] = list(files)
                grouped[key] = row
            rows.append(row)
        self.source.review_memberships(rows)
        return {'review': rows}

    def _membership(self, operation, stop):
        previous = {row['id']: row for row in self.source.view()['authors'] if row['list'] == 'white'}
        operation()
        result = self.source.view()
        if self.settings['subscription_mode'] != 'off':
            baseline = tuple(row['id'] for row in result['authors']
                             if row['list'] == 'white' and not row['paused'] and not row['baselined']
                             and (row['id'] not in previous or row['source_count'] > previous[row['id']]['source_count']))
            if baseline:
                self.events.put({'view': result})
                return self._check(stop, baseline=baseline)
        return {'view': result}

    def execute(self, method, params):
        self._collect()
        if method == 'status':
            return self.status(params.get('cursor'))
        if method == 'refresh':
            self.needs_view = True
            self._schedule_view()
            return {'accepted': True}
        if method == 'cancel':
            stop = self.transfer_stop if params.get('transfer') is True else self.stop
            if stop:
                stop.request(StopReason.CANCEL)
                self._changed()
            return {'accepted': bool(stop)}
        if method == 'check':
            author = params.get('author', '')
            if author and not any(row['id'] == author and row['list'] == 'white' for row in self.view['authors']):
                raise ValueError('请选择仍在白名单中的作者。')
            return self._start('check', lambda stop: self._check(stop, author, retry=params.get('retry') is True))
        if method == 'scan':
            directory = params.get('directory') or self.destination
            if not isinstance(directory, str) or not Path(directory).is_absolute() or not Path(directory).is_dir():
                raise ValueError('请输入一个存在的绝对目录。')
            recursive = params.get('recursive') is True
            started = self._start('scan', lambda stop: self._review(self.source.scan_local(
                directory, recursive, self.service.manager.snapshot_items(), stop, self.events.put)))
            self.directory, self.review = directory, []
            return started
        if method == 'identify':
            url = params.get('url')
            if not isinstance(url, str) or not canonical_watch(url.strip()):
                raise ValueError('请输入 Hanime1 作品链接。')
            started = self._start('identify', lambda stop: self._review(self.source.preview(url.strip())))
            self.directory, self.review = None, []
            return started
        if method == 'resolve':
            row, = self._candidates([params.get('candidate')])
            url = canonical_watch(str(params.get('url', '')).strip())
            if not self.directory or not row.get('file') or not url:
                raise ValueError('请输入该本地文件对应的 Hanime1 作品链接。')
            directory, previous = self.directory, self.review

            def resolve(stop):
                data = self.source.lookup(url, force=True, credit_only=True)
                self.source.remember_local_match(directory, row['file'], url)
                resolved = dict(row, **{key: value for key, value in data.items() if key != 'file'})
                resolved.update(reason='' if data.get('artist') else 'unknown_creator', evidence='link')
                return self._review([resolved if candidate is row else candidate for candidate in previous])

            return self._start('identify', resolve)
        if method == 'apply':
            choices = params.get('choices')
            if choices is None:
                rows = self._candidates(params.get('candidates'))
                choices = {row['candidate']: params.get('target') for row in rows}
            if not isinstance(choices, dict) or not choices:
                raise ValueError('请选择作者。')
            rows = self._candidates(list(choices))
            decisions = []
            for row in rows:
                target = choices[row['candidate']]
                if (row.get('membership') or not row.get('artist') or not row.get('artist_source')
                        or not isinstance(target, str)):
                    raise ValueError('请选择尚未加入名单且创作者已确认的作品。')
                if target in {'white', 'black', 'ignore'}:
                    decisions.append(dict(row, list=target, unlisted_only=True))
                elif target.startswith('alias:') and target[6:]:
                    decisions.append(dict(row, list='alias', alias_id=target[6:], unlisted_only=True))
                else:
                    raise ValueError('名单无效。')
            remaining = [row for row in self.review if row not in rows]

            def apply(stop):
                def save():
                    self.source.apply(decisions)
                    self.events.put(self._review(remaining))
                return self._membership(save, stop)

            return self._start('membership', apply)
        if method == 'author':
            action = params.get('action')
            authors_param = params.get('authors')
            if authors_param is not None:
                if not isinstance(authors_param, list) or not authors_param or any(not isinstance(a, str) for a in authors_param):
                    raise ValueError('请选择要操作的作者。')
                targets = list(dict.fromkeys(authors_param))
            else:
                targets = [params.get('author')]
            known_ids = {row['id'] for row in self.view['authors']}
            if action not in {'white', 'black', 'ignore', 'pause', 'remove'} or any(item not in known_ids for item in targets):
                raise ValueError('作者或名单操作无效。')
            target_action = '' if action == 'remove' else action
            def apply_authors():
                for author_id in targets:
                    self.source.change_author(author_id, target_action)
            return self._start('membership', lambda stop: self._membership(apply_authors, stop))
        if method == 'clear':
            target = params.get('target')
            if target not in {'white', 'black', 'ignore'}:
                raise ValueError('名单无效。')
            return self._start('membership', lambda stop: {'view': self.source.clear_list(target)})
        if method == 'assign':
            row, = self._works([params.get('work')])
            author = params.get('author')
            if not any(item['id'] == author and item['list'] == 'white' for item in self.view['authors']):
                raise ValueError('请选择要关联的白名单作者。')

            def assign(stop):
                self.source.assign(row['url'], author)
                self.events.put({'works_changed': True, 'work_url': row['url']})
                return {'view': self.source.view()}

            return self._start('membership', assign)
        if method in {'submit', 'ignore'}:
            rows = self._works(params.get('works'))
            if method == 'ignore':
                def ignore(stop):
                    for row in rows:
                        self.source.ignore(row['author_id'], row['url'], params.get('value') is True)
                    return {'view': self.source.view()}
                return self._start('membership', ignore)
            if self.settings['subscription_mode'] == 'off':
                raise ValueError('订阅作品下载已禁用。')
            if not all(row['ready'] for row in rows):
                raise ValueError('部分作品尚未通过下载检查，请刷新后重试。')
            return self._start('submit', lambda stop: {'receipt': self.source.handoff(
                rows, self.destination, params.get('start') is True, manual=True)}, transfer=True)
        if method == 'settings':
            values = params.get('values')
            if not isinstance(values, dict) or not values or not values.keys() <= self.settings.keys():
                raise ValueError('追踪设置无效。')

            def save(stop):
                self.service.submit('set_preferences', values).result()
                return {'settings': config.get_subscriber_preferences()}

            return self._start('settings', save)
        raise ValueError('未知的追踪操作。')

    def _candidates(self, ids):
        indexed = {row['candidate']: row for row in self.review}
        if not isinstance(ids, list) or not ids or any(not isinstance(key, str) or key not in indexed for key in ids):
            raise ValueError('选中的作者信息已失效。')
        return [indexed[key] for key in dict.fromkeys(ids)]

    def _works(self, values):
        indexed = {(row['author_id'], row['url']): row for row in self.view['updates']}
        if not isinstance(values, list) or not values or len(values) > 1000:
            raise ValueError('请选择 1 至 1000 项作品。')
        keys = [(value.get('author'), value.get('url')) for value in values if isinstance(value, dict)]
        if len(keys) != len(values) or any(key not in indexed for key in keys):
            raise ValueError('所选订阅作品已失效，请刷新后重试。')
        return [indexed[key] for key in dict.fromkeys(keys)]

    def _schedule_view(self):
        if self.needs_view and self.read is None and not self.closed:
            self.needs_view = False
            self.read_version = self.view_version
            self.read = self.reader.submit(self.source.view)

    def reload_settings(self):
        self.settings = config.get_subscriber_preferences()
        self._schedule_auto_check()
        self._changed()

    def creator_changed(self):
        self.needs_view = self.needs_baseline = True

    def _collect(self):
        cooldown = getattr(self.source.source, 'cooldown', None)
        wait = ceil(cooldown()) if cooldown else 0
        if wait != self.retry_wait:
            self.retry_wait = wait
            self._changed()
        while True:
            try:
                event = self.events.get_nowait()
            except Empty:
                break
            if 'targets' in event:
                self.authors_progress = {key: {'phase': 'queued'} for key in event['targets']}
            elif 'author' in event:
                self.authors_progress[event['author']] = event
            elif event.get('works_changed'):
                self.needs_view = True
                if event.get('work_url') and event.get('error_code'):
                    self.work_errors[event['work_url']] = event['error_code']
                elif event.get('work_url'):
                    self.work_errors.pop(event['work_url'], None)
            elif 'phase' in event:
                self.progress = event
            else:
                self._accept(event)
            self._changed()
        if self.read and self.read.done():
            read, self.read = self.read, None
            self._finish(read, 'read')
        if self.active and self.active.done():
            active, stop = self.active, self.stop
            self.active, self.stop = None, None
            self.outcome = self._finish(active, 'active')
            if stop.requested.is_set() and self.outcome == 'complete':
                self.outcome = 'cancelled'
        if self.transfer and self.transfer.done():
            transfer, stop = self.transfer, self.transfer_stop
            self.transfer = self.transfer_stop = None
            outcome = self._finish(transfer, 'transfer')
            self.transfer_outcome = 'cancelled' if stop.requested.is_set() and outcome == 'complete' else outcome
            self.needs_view = True
        self._schedule_view()
        if self.needs_baseline and not (self.active or self.transfer or self.closed):
            self.needs_baseline = False
            if self.settings['subscription_mode'] != 'off':
                def baseline(stop):
                    authors = tuple(row['id'] for row in self.source.view()['authors']
                                    if row['list'] == 'white' and not row['paused'] and not row['baselined'])
                    return self._check(stop, baseline=authors) if authors else {'view': self.source.view()}
                self._start('membership', baseline)

    def _finish(self, future, category):
        message = ''
        try:
            result = future.result()
        except (DownloadStopped, CancelledError):
            self.needs_view = True
            outcome = 'cancelled'
        except (ValueError, OSError) as error:
            message = str(error) if isinstance(error, ValueError) else '无法写入或读取追踪数据。'
            outcome = 'failed'
        except Exception as error:
            message = f'操作失败，请稍后重试（{type(error).__name__}）。'
            outcome = 'failed'
        else:
            if category == 'read' and self.read_version != self.view_version:
                self.needs_view = True
            else:
                self._accept({'view': result} if category == 'read' else result)
            outcome = 'complete'
        if category == 'transfer':
            self.transfer_error = message
        elif message:
            self.error = message
        self._changed()
        return outcome

    def _accept(self, result):
        for key, value in result.items():
            if key in {'view', 'review', 'settings', 'receipt'}:
                setattr(self, key, value)
                if key == 'view':
                    self.view_version += 1
                elif key == 'settings':
                    self._schedule_auto_check()

    def status(self, cursor):
        cursor_now = f'{self.session}:{self.version}'
        if cursor == cursor_now:
            return {'cursor': cursor_now}
        authors = [{key: value for key, value in row.items() if key != 'error'} for row in self.view['authors']]
        updates = []
        for row in self.view['updates']:
            code = self.work_errors.get(row['url']) or row.get('error_code')
            updates.append(dict(row, ready=False, error_code=code) if code and row['state'] == 'pending' else row)
        return {'cursor': cursor_now, 'busy': self.active is not None, 'transferring': self.transfer is not None,
                'transferId': self.transfer_id, 'transferOutcome': self.transfer_outcome,
                'transferError': self.transfer_error,
                'transferCancelling': bool(self.transfer_stop and self.transfer_stop.requested.is_set()),
                'cancelling': bool(self.stop and self.stop.requested.is_set()),
                'operation': self.operation, 'outcome': self.outcome, 'error': self.error,
                'progress': self.progress, 'retryWait': self.retry_wait,
                'authorProgress': self.authors_progress, 'authors': authors, 'updates': updates,
                'review': self.review, 'receipt': self.receipt, 'settings': self.settings,
                'nextAutoCheckAt': self.next_auto_check_at,
                'destination': subscription_destination(self.destination), 'scanDirectory': self.directory or self.destination}

    def close(self):
        self.closed = True
        with self._auto_lock:
            if self._auto_timer is not None:
                self._auto_timer.cancel()
                self._auto_timer = None
            self.next_auto_check_at = None
        for stop in (self.stop, self.transfer_stop):
            if stop:
                stop.request(StopReason.SHUTDOWN)
        for worker in (self.worker, self.transfer_worker, self.reader):
            worker.close()
        for future in (self.active, self.transfer, self.read):
            if future is not None:
                try:
                    future.result(timeout=8)
                except TimeoutError:
                    if not future.done():
                        raise
                except Exception:
                    pass
