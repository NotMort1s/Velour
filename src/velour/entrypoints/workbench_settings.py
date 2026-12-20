"""Settings and update commands for the SpaceUI desktop."""

import json
import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
import webbrowser

from velour import metadata
from velour.core import config, updater
from velour.entrypoints.workbench_updates import RELEASES_PAGE, WorkbenchUpdates


GROUPS = {
    'download': frozenset({'download_directory', 'minimum_free_gb', 'resolution', 'filename_mode',
                           'filename_template', 'download_schedule', 'download_concurrency', 'auto_collect_clipboard',
                           'max_workers_per_video', 'slow_requeue_kbps', 'auto_retry_count', 'speed_limit_mbps'}),
    'tracking': frozenset(config.SUBSCRIBER_BOOLEAN_DEFAULTS.keys() | config.SUBSCRIBER_CHOICES.keys()
                          | config.SUBSCRIBER_INTEGER_DEFAULTS.keys()) - {'disable_auto_update'},
    'connection': frozenset({'proxy_mode', 'proxy_url', 'browse_default_site', 'browse_site_order'}),
    'subtitles': frozenset({'subtitle_mode', 'recognition_quality'}),
    'appearance': frozenset({'theme', 'lang'}),
    'notifications': frozenset({'notify_on_complete', 'notify_on_tracking_new', 'close_to_tray',
                                'completion_notification_style'}),
    'updates': frozenset({'disable_auto_update'}),
}


def _proxy_info(value):
    try:
        parsed = urlsplit(str(value or ''))
        if not parsed.hostname:
            return '', False
        saved = '@' in parsed.netloc
        return urlunsplit((parsed.scheme, parsed.netloc.rsplit('@', 1)[-1], '', '', '')), saved
    except ValueError:
        return '', False


class WorkbenchSettings:
    def __init__(self, app, *, updates=None):
        self.app = app
        self.service = app.service
        self.updates = updates or WorkbenchUpdates(app.root)
        self.update_future = None
        self.release = None
        self.installer = None
        self.startup_done = False
        self.automatic = False
        self.update = {'status': 'idle'}

    def _public(self, values):
        result = {key: value for group in GROUPS.values() for key, value in values.items() if key in group}
        address, secret = _proxy_info(result.get('proxy_url'))
        result['proxy_url'] = '' if secret else address
        result['proxy_endpoint'] = address
        result['proxy_has_credentials'] = secret
        result['download_directory'] = self.app.destination
        result['theme'] = self.app.theme or 'dark'
        result['lang'] = self.app.language
        result['browse_site_order'] = values['browse_site_order']
        return result

    def execute(self, method, params):
        if method == 'settings.get':
            return self._public(self.service.submit('get_preferences').result())
        if method == 'settings.save':
            group = params.get('group')
            values = params.get('values')
            if (not isinstance(group, str) or group not in GROUPS or not isinstance(values, dict)
                    or not values or not values.keys() <= GROUPS[group]):
                raise ValueError('这组设置包含无法保存的字段。')
            tracking = getattr(self.app, 'tracking', None) if group == 'tracking' else None
            if tracking and (tracking.active or tracking.transfer):
                raise ValueError('请等当前追踪操作结束后再保存。')
            if 'download_directory' in values:
                path = values['download_directory']
                if (not isinstance(path, str) or not path.strip() or not Path(path).is_absolute()
                        or any(ord(char) < 32 for char in path)):
                    raise ValueError('请输入完整的下载目录路径。')
            result = self.service.submit('set_preferences', values).result()
            if 'download_directory' in values:
                self.app.set_destination(result['download_directory'])
            if tracking:
                tracking.reload_settings()
            if 'notify_on_complete' in values:
                self.app.notify_on_complete = result['notify_on_complete']
            if 'notify_on_tracking_new' in values:
                self.app.notify_on_tracking_new = result['notify_on_tracking_new']
            if 'close_to_tray' in values:
                self.app.close_to_tray = result['close_to_tray']
            if 'auto_collect_clipboard' in values:
                self.app.auto_collect_clipboard = result['auto_collect_clipboard']
            if 'theme' in values:
                self.app.theme = result['theme']
            if 'lang' in values:
                from velour.i18n.locales import set_lang

                self.app.language = result['lang']
                set_lang(self.app.language)
            return self._public(result)
        if method == 'settings.export-backup':
            raw_path = params.get('path')
            if not isinstance(raw_path, str) or not raw_path.strip() or not Path(raw_path).is_absolute():
                raise ValueError('无效的备份导出路径。')
            target = Path(raw_path)
            prefs = self._public(self.service.submit('get_preferences').result())
            for secret_meta in ('proxy_endpoint', 'proxy_has_credentials'):
                prefs.pop(secret_meta, None)
            if prefs.get('proxy_mode') == 'manual' and not prefs.get('proxy_url'):
                prefs['proxy_mode'] = 'system'
            authors = []
            subscriber = getattr(self.service, 'subscriber', None)
            if subscriber is not None:
                for row in subscriber.view().get('authors', []):
                    if row.get('name') and row.get('list') in ('white', 'black', 'ignore'):
                        authors.append({
                            'artist': row['name'],
                            'artist_source': row.get('source_url') or row.get('artist_source') or '',
                            'list': row['list'],
                        })
            payload = {
                'schema': 'velour-backup-v1',
                'version': metadata.VERSION,
                'preferences': prefs,
                'authors': authors,
            }
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(target.suffix + '.tmp')
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            os.replace(tmp, target)
            return {'path': str(target), 'authors': len(authors)}
        if method == 'settings.import-backup':
            raw_path = params.get('path')
            if not isinstance(raw_path, str) or not raw_path.strip() or not Path(raw_path).is_file():
                raise ValueError('找不到指定的备份文件。')
            data = json.loads(Path(raw_path).read_text(encoding='utf-8'))
            if not isinstance(data, dict) or data.get('schema') != 'velour-backup-v1':
                raise ValueError('不支持的备份文件格式。')
            allowed = frozenset().union(*GROUPS.values()) - {'download_directory', 'proxy_url'}
            incoming = data.get('preferences')
            filtered = {k: v for k, v in incoming.items() if k in allowed} if isinstance(incoming, dict) else {}
            if filtered.get('proxy_mode') == 'manual':
                filtered.pop('proxy_mode', None)
            saved = (
                self.service.submit('set_preferences', filtered).result()
                if filtered else self.service.submit('get_preferences').result()
            )
            if 'theme' in filtered:
                self.app.theme = saved['theme']
            if 'lang' in filtered:
                from velour.i18n.locales import set_lang
                self.app.language = saved['lang']
                set_lang(self.app.language)
            if 'close_to_tray' in filtered:
                self.app.close_to_tray = saved['close_to_tray']
            if 'notify_on_tracking_new' in filtered:
                self.app.notify_on_tracking_new = saved['notify_on_tracking_new']
            tracking = getattr(self.app, 'tracking', None)
            if tracking:
                tracking.reload_settings()
            restored_authors = 0
            subscriber = getattr(self.service, 'subscriber', None)
            raw_authors = data.get('authors')
            if subscriber is not None and isinstance(raw_authors, list):
                valid_rows = [
                    {'artist': str(row['artist']).strip(),
                     'artist_source': str(row.get('artist_source') or '').strip(),
                     'list': row['list']}
                    for row in raw_authors
                    if isinstance(row, dict) and str(row.get('artist') or '').strip()
                    and str(row.get('artist_source') or '').strip()
                    and row.get('list') in ('white', 'black', 'ignore')
                ]
                if valid_rows:
                    subscriber.apply(valid_rows)
                    restored_authors = len(valid_rows)
                    if tracking:
                        tracking.creator_changed()
            return {'preferences': self._public(saved), 'authors': restored_authors}
        if method == 'settings.system-proxy':
            value = self.service.submit('get_system_proxy').result()
            address, _ = _proxy_info(value['endpoint'])
            return {'endpoint': address, 'status': value['status']}
        if method == 'settings.translation':
            return self.service.submit('get_translation', params.get('provider')).result()
        if method == 'settings.save-translation':
            values = params.get('values')
            if (not isinstance(values, dict)
                    or values.keys() - {'provider', 'base_url', 'model', 'api_key', 'clear_key'}
                    or not isinstance(values.get('provider'), str)):
                raise ValueError('翻译设置有误。')
            return self.service.submit('set_translation', values).result()
        if method in {'settings.site', 'settings.save-site', 'settings.test-site'}:
            if method == 'settings.site':
                return self.service.submit('get_cf', params.get('host', 'hanime1.me')).result()
            if method == 'settings.test-site':
                from velour.core import preferences
                return preferences.test_site_access(params.get('host', ''))
            values = params.get('values')
            if not isinstance(values, dict):
                raise ValueError('站点访问设置有误。')
            return self.service.submit('set_cf', values).result()
        if method == 'updates.startup':
            if not self.startup_done:
                self.startup_done = True
                if not config.get_subscriber_preferences()['disable_auto_update']:
                    self._check(automatic=True)
                else:
                    self.update = {'status': 'disabled'}
            return self._status()
        if method == 'updates.check':
            self._status()
            if self.update_future is None and self.installer is None:
                self._check(automatic=False)
            return self._status()
        if method == 'updates.status':
            return self._status()
        if method == 'updates.open':
            if not webbrowser.open(RELEASES_PAGE):
                raise ValueError('无法打开发布页面。')
            return {'opened': True}
        if method == 'updates.download':
            self._status()
            if self.update['status'] not in ('available', 'download_failed') or self.release is None:
                raise ValueError('请先检查可用的 SpaceUI 安装包。')
            self.update_future = self.updates.download(self.release)
            self.update = {'status': 'downloading', 'latest': self.release.version}
            return self._status()
        if method == 'updates.cancel':
            if self.update['status'] == 'downloading':
                self.updates.cancel()
            return self._status()
        if method == 'updates.install-info':
            self._status()
            if self.update['status'] != 'ready' or self.installer is None:
                raise ValueError('请先下载并校验更新安装包。')
            return {'path': str(self.installer), 'sha256': self.release.installer.sha256,
                    'size': self.release.installer.size, 'version': self.release.version}
        raise ValueError('未知设置操作。')

    def _check(self, *, automatic):
        self.automatic = automatic
        self.release = None
        self.update = {'status': 'checking'}
        self.update_future = self.updates.check()

    def _status(self):
        if self.update_future and self.update_future.done():
            future, self.update_future = self.update_future, None
            if self.update['status'] == 'downloading':
                self._download_result(future)
            else:
                self._check_result(future)
        status = dict(self.update, version=self.app.desktop_version, automatic=self.automatic)
        if self.update['status'] == 'downloading':
            status.update(done=self.updates.progress(), total=self.release.installer.size)
        return status

    def _check_result(self, future):
        if self.automatic and config.get_subscriber_preferences()['disable_auto_update']:
            self.update = {'status': 'disabled'}
            return
        try:
            self.release = future.result()
        except Exception:
            self.update = {'status': 'failed'}
            return
        if not self.release:
            self.update = {'status': 'no_release'}
            return
        latest = self.release.version
        self.update = {'status': 'available' if updater.is_newer(latest, self.app.desktop_version) else 'current',
                       'latest': latest}

    def _download_result(self, future):
        latest = self.release.version
        try:
            self.installer = future.result()
        except InterruptedError:
            self.update = {'status': 'available', 'latest': latest, 'cancelled': True}
        except Exception as error:
            message = str(error) if type(error) in {RuntimeError, ValueError} else '无法写入更新安装包。请检查磁盘空间和权限。'
            self.update = {'status': 'download_failed', 'latest': latest, 'error': message}
        else:
            self.update = {'status': 'ready', 'latest': latest}

    def close(self):
        self.updates.close()
