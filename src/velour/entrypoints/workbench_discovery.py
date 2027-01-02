"""Discovery commands for the isolated desktop preview."""

import csv
from hashlib import sha256
from pathlib import Path
import sqlite3
import time
from urllib.parse import parse_qsl, urlencode, urlsplit
import webbrowser

from requests.exceptions import ConnectionError, HTTPError, ProxyError, SSLError, Timeout

from velour.core import config
from velour.core.browse_draft import available_pick, read_draft, save_draft
from velour.core.browse_service import BROWSERS, fetch_listing, hanime_filter_url, video_badge
from velour.core.latest_job import LatestJob
from velour.core.preferences import read_browse_preferences
from velour.core.stop import StopContext, StopReason, stop_scope
from velour.core.subscriptions import canonical_watch, work_key
from velour.i18n import sites as site_i18n
from velour.i18n.locales import T
from velour.sites.base import ListingResponseError, MirrorRequestError, MirrorsBlockedError
from velour.sites.hanime1 import Hanime1BrowseError, Hanime1Browser
from velour.sites.huangguo import HuangguoTransientError
from velour.sites.jabletv import JableTVBrowser
from velour.sites.pornhub import FILTERS as PORNHUB_FILTERS, PornhubBrowser, filter_url as pornhub_filter_url


LISTING_TIMEOUT = 30
JABLE_TAGS = {tag['slug']: dict(tag, group=group)
              for group, tags in JableTVBrowser.fetch_sidebar_tags().items() for tag in tags}


SITE_ROOTS = {
    'Hanime1': 'https://hanime1.me/',
    'JableTV': 'https://jable.tv/',
    'MissAV': 'https://missav.ai/',
    'SupJav': 'https://supjav.com/',
    'Huangguo': 'https://huangguoai.com/',
    'Pornhub': 'https://www.pornhub.com/',
}


def _site_host(site):
    root = SITE_ROOTS.get(site)
    if not root:
        return ''
    return (urlsplit(root).hostname or '').removeprefix('www.')


def _failure_details(error):
    if isinstance(error, Hanime1BrowseError):
        return {key: error.diagnostic[key] for key in ('reason', 'stage', 'status', 'retry_after', 'proxy')
                if key in error.diagnostic}
    if isinstance(error, HuangguoTransientError):
        status = error.status_code
        if status == 429:
            details = {'reason': 'rate', 'status': 429}
            if error.retry_after:
                details['retry_after'] = int(error.retry_after)
            return details
        if status and 500 <= status < 600:
            return {'reason': 'server', 'status': status}
        if status:
            return {'reason': 'http', 'status': status}
        return {'reason': 'network'}
    if isinstance(error, MirrorsBlockedError):
        return {'reason': 'challenge'}
    if isinstance(error, ListingResponseError):
        return {'reason': 'page'}
    if isinstance(error, ProxyError):
        return {'reason': 'proxy'}
    if isinstance(error, SSLError):
        return {'reason': 'tls'}
    if isinstance(error, Timeout):
        return {'reason': 'timeout'}
    if isinstance(error, ConnectionError):
        return {'reason': 'network'}
    statuses = ()
    if isinstance(error, MirrorRequestError):
        statuses = error.statuses
        if not statuses:
            return {'reason': 'redirect' if error.redirect else 'network' if error.network else 'challenge'}
    elif isinstance(error, HTTPError) and error.response is not None:
        statuses = (error.response.status_code,)
    if statuses:
        if 429 in statuses:
            reason = 'rate'
        elif 403 in statuses or 401 in statuses:
            reason = 'forbidden'
        elif 407 in statuses:
            reason = 'proxy'
        elif all(500 <= code < 600 for code in statuses):
            reason = 'server'
        elif statuses == (404,):
            reason = 'missing'
        else:
            reason = 'http'
        return {'reason': reason, 'status': statuses[0] if len(statuses) == 1 else '/'.join(map(str, statuses))}
    if isinstance(error, RuntimeError):
        message = str(error)
        if 'TLS verification failed' in message:
            return {'reason': 'tls'}
        if 'HTTP 403' in message:
            return {'reason': 'forbidden', 'status': 403}
    return {'reason': 'unknown', 'type': type(error).__name__}


def image_url(value):
    try:
        parts = urlsplit(str(value or ''))
        if parts.scheme == 'https' and parts.hostname and not (parts.username or parts.password):
            return parts.geturl()
    except ValueError:
        pass
    return ''


class Discovery:
    def __init__(self, service, queue, destination, *, fetcher=fetch_listing):
        self.service = service
        self.destination = destination
        self.fetcher = fetcher
        self.worker = LatestJob()
        self.scan_worker = LatestJob()
        self.catalog_worker = LatestJob()
        self.catalog = Hanime1Browser.filter_catalog()
        self.catalog_job = None
        self.scan = None
        self.scan_stop = StopContext()
        self.scan_id = 0
        self.credit_worker = LatestJob()
        self.stop = StopContext()
        self.credit_stop = StopContext()
        self.revision = 0
        self.pending = None
        self.credits = None
        self.credit_marks = {}
        self.credit_progress = {'done': 0, 'total': 0}
        self.credits_cancelled = False
        self.page = []
        self.categories = {}
        self.known = {}
        self.selected = []
        self.draft_path = Path(queue).with_suffix('.browse-draft.csv')
        legacy_draft = Path(queue).with_name(Path(queue).name + '.selection.csv')
        initial_draft = (self.draft_path if self.draft_path.is_file()
                         else (legacy_draft if legacy_draft.is_file() else self.draft_path))
        self.draft_error = False
        self.draft_changed = False
        try:
            picks = read_draft(initial_draft)
        except (OSError, ValueError, csv.Error):
            self.draft_error, picks = True, []
        self.previous = picks
        for pick in picks:
            if available_pick(pick['url']):
                self.known[work_key(pick['url'])] = pick

    def card(self, video):
        url = video['url']
        return {'key': work_key(url), 'url': url, 'title': str(video.get('title') or url),
                'thumbnail': image_url(video.get('thumbnail')), 'duration': str(video.get('duration') or ''),
                'version': video_badge(url, video.get('title'))}

    def options(self):
        browse = read_browse_preferences()
        settings = config.get_subscriber_preferences()
        return {'sites': browse['browse_site_order'], 'site': browse['browse_default_site'],
                'filters': self.catalog,
                'pornhubFilters': {field: [{'value': value, 'label': label.split(' / ', 1)[0]}
                                           for value, label in choices]
                                   for field, choices in PORNHUB_FILTERS.items()},
                'jableTags': [
                    {'name': site_i18n.loc(site_i18n.TAGS, tag['slug'], tag['name']), 'slug': tag['slug'],
                     'group': site_i18n.loc(site_i18n.TAG_GROUPS, tag['group'], tag['group'])}
                    for tag in JABLE_TAGS.values()
                ],
                'skipDownloaded': settings['select_skip_downloaded'],
                'skipBlacklist': settings['select_skip_blacklist'],
                'draft': [self.card(item) for item in self.previous if available_pick(item['url'])],
                'unavailable': [item.get('title') or item['url'] for item in self.previous if not available_pick(item['url'])],
                'current': [self.card(self.known[key]) for key in self.selected],
                'draftError': self.draft_error}

    def previous_picks(self, action):
        if self.draft_error or action not in ('restore', 'discard'):
            raise ValueError('无法处理上次选择。')
        previous, selected = self.previous, self.selected
        if action == 'restore':
            additions = {}
            for item in previous:
                if available_pick(item['url']):
                    additions[work_key(item['url'])] = item
            self.known.update(additions)
            self.selection([*dict.fromkeys([*selected, *additions])])
            self.previous = [item for item in previous if not available_pick(item['url'])]
        else:
            self.previous = []
        self.draft_changed = True
        try:
            self.persist()
        except Exception:
            self.previous, self.selected = previous, selected
            raise
        return self.options()

    def filters(self, start):
        if start and (not self.catalog_job or self.catalog_job.done()):
            self.catalog_job = self.catalog_worker.submit(Hanime1Browser.fetch_filter_catalog)
        if self.catalog_job and not self.catalog_job.done():
            return {'loading': True}
        if self.catalog_job:
            live = self.catalog_job.result()
            self.catalog = {key: list(dict.fromkeys([*live.get(key, ()), *values]))
                            for key, values in self.catalog.items()}
            self.catalog_job = None
        return {'filters': self.catalog}

    def start_scan(self, revision):
        if not self.pending or revision != self.revision or not self.result or self.result['status'] != 'ready':
            raise ValueError('请等待列表加载完成。')
        self.scan_stop.request(StopReason.CANCEL)
        self.scan_stop = stop = StopContext()
        self.scan_id += 1
        self.scan_revision = revision
        site, base, query, language = self.scope
        current = self.requested[1]
        cached = [self.known[key] for key in self.page]
        settings = config.get_subscriber_preferences()
        progress = self.scan_progress = {'page': 0, 'count': 0}

        def run():
            found, seen, reason = {}, set(), ''
            with stop_scope(stop):
                for page in range(1, 51):
                    if stop.requested.is_set():
                        break
                    progress['page'] = page
                    try:
                        rows = cached if page == current else self.fetcher(
                            site, base, query, page, language, cancel_check=stop.requested.is_set)['videos']
                        items = {work_key(row['url']): row for row in rows if available_pick(row.get('url', ''))}
                        if not items:
                            break
                        signature = tuple(items)
                        if signature in seen:
                            reason = 'repeat'
                            break
                        seen.add(signature)
                        found.update(items)
                        progress['count'] = len(found)
                    except Exception as error:
                        reason = _failure_details(error).get('reason', 'network')
                        break
                else:
                    reason = 'limit'
                urls = [row['url'] for row in found.values() if canonical_watch(row['url'])]
                marks = {}
                if urls and self.service.subscriber:
                    source = self.service.subscriber
                    marks = source.classifications(urls)
                    if settings['select_skip_blacklist'] and not stop.requested.is_set():
                        unchecked = [url for url in urls if not marks.get(url, {}).get('checked')]
                        source.prepare_credits(unchecked, stop.requested.is_set,
                                               lambda done, total: progress.update(done=done, total=total))
                        marks = source.classifications(urls)
                return found, marks, 'cancel' if stop.requested.is_set() else reason
        self.scan = self.scan_worker.submit(run)
        return {'id': self.scan_id}

    def scan_status(self, params):
        if not self.scan or params.get('id') != self.scan_id or self.scan_revision != self.revision:
            return {'status': 'stale'}
        if params.get('cancel') is True:
            self.scan_stop.request(StopReason.CANCEL)
        if not self.scan.done():
            return dict(self.scan_progress, status='loading')
        try:
            found, marks, reason = self.scan.result()
        except (OSError, ValueError, sqlite3.Error) as error:
            raise ValueError('无法完成作者检查，已保留原选择。') from error
        self.known.update(found)
        return {'status': 'ready', 'reason': reason, 'videos': [self.card(row) for row in found.values()],
                'marks': {work_key(url): mark for url, mark in marks.items()}}

    def load(self, params):
        site = params.get('site')
        page, query, category = params.get('page', 1), params.get('query', ''), params.get('category', '')
        filters = params.get('filters', {})
        if (site not in BROWSERS or type(page) is not int or not 1 <= page <= 10000
                or not isinstance(query, str) or len(query) > 250 or not isinstance(category, str)
                or not isinstance(filters, dict)):
            raise ValueError('站点、搜索或页码无效。')
        categories = self.categories.get(site, {})
        if category and category not in categories:
            raise ValueError('分类已失效。请重新选择站点。')
        base = categories.get(category, '')
        language = T('missav_lang') if site == 'MissAV' else T('supjav_lang') if site == 'SupJav' else ''
        if site == 'Hanime1' and (filters or query.strip()):
            base, query = hanime_filter_url(dict(filters, query=query.strip()), self.catalog), ''
        elif site == 'Pornhub' and filters:
            if query.strip():
                base = PornhubBrowser.search_url(query.strip())
            base = base or PornhubBrowser.CATEGORIES[0][1]
            category_sort = dict(parse_qsl(urlsplit(base).query)).get('o')
            base = pornhub_filter_url(base, filters)
            if category_sort and not filters.get('o'):
                base += ('&' if '?' in base else '?') + urlencode({'o': category_sort})
            query = ''
        elif site == 'JableTV' and filters:
            tag = filters.get('tag')
            if (filters.keys() != {'tag'} or not isinstance(tag, str) or tag not in JABLE_TAGS
                    or query.strip() or category):
                raise ValueError('JableTV 标签无效。')
            base = JABLE_TAGS[tag]['url']
        elif filters:
            raise ValueError('当前站点不支持此筛选。')
        self.scan_stop.request(StopReason.CANCEL)
        self.scope = site, base, query.strip(), language
        self.stop.request(StopReason.CANCEL)
        self.credit_stop.request(StopReason.CANCEL)
        self.stop = stop = StopContext()
        self.revision += 1
        self.page, self.credits = [], None
        self.credit_marks = {}
        self.credit_progress = {'done': 0, 'total': 0}
        self.credits_cancelled = False

        def fetch():
            with stop_scope(stop):
                return self.fetcher(site, base, query.strip(), page, language,
                                    cancel_check=stop.requested.is_set)

        self.pending = self.worker.submit(fetch)
        self.start_time = time.monotonic()
        self.deadline = self.start_time + LISTING_TIMEOUT
        self.requested = site, page, config.get_proxy_mode()
        self.result = None
        return {'revision': self.revision}

    def cancel(self, revision, *, credits_only=False):
        if type(revision) is not int or revision != self.revision or self.pending is None:
            return {'accepted': False}
        self.credit_stop.request(StopReason.CANCEL)
        self.credits_cancelled = True
        if self.credits is not None:
            self.credits.cancel()
        if not credits_only:
            self.stop.request(StopReason.CANCEL)
            self.pending.cancel()
            self.page = []
            self.result = {'status': 'cancelled'}
        return {'accepted': True}

    def status(self, revision):
        if revision != self.revision or self.pending is None:
            return {'status': 'stale'}
        if self.result is not None:
            return self.result
        site, page, proxy = self.requested
        host = _site_host(site)
        diagnostic = {'site': site, 'host': host,
                      'has_cf_override': bool(host and (config.get_cf_override(host) or {}).get('cookie')),
                      'stage': 'listing', 'proxy': proxy,
                      'elapsed_ms': round((time.monotonic() - self.start_time) * 1000)}
        if not self.pending.done():
            if time.monotonic() < self.deadline:
                return {'status': 'loading'}
            self.stop.request(StopReason.CANCEL)
            self.result = {'status': 'error', 'message': '站点列表请求超时。',
                           'diagnostic': dict(diagnostic, reason='timeout')}
            return self.result
        try:
            data = self.pending.result()
        except Exception as error:
            details = _failure_details(error)
            diagnostic.update(details)
            self.result = {'status': 'error', 'message': '请求失败。请查看连接诊断或稍后重试。',
                           'diagnostic': diagnostic}
        else:
            categories = {sha256(entry['url'].encode()).hexdigest()[:20]: entry for entry in data['categories']}
            self.categories[site] = {key: entry['url'] for key, entry in categories.items()}
            items = {work_key(video['url']): video for video in data['videos']
                     if available_pick(video.get('url', ''))}
            self.known.update(items)
            self.page = list(items)
            if len(self.known) > 4000:
                keep = set(self.selected) | set(items)
                self.known = {key: video for key, video in self.known.items() if key in keep}
            self.result = {'status': 'ready', 'page': page, 'hasNext': bool(items),
                           'categories': [{'id': key, 'name': entry['name']} for key, entry in categories.items()],
                           'videos': [self.card(video) for video in items.values()]}
        return self.result

    def cached_marks(self):
        subscriber = self.service.subscriber
        urls = [self.known[key]['url'] for key in self.page if canonical_watch(self.known[key]['url'])]
        return {work_key(url): mark for url, mark in subscriber.classifications(urls).items()}

    def credit_status(self, revision):
        if revision != self.revision:
            return {'status': 'stale'}
        if self.credits_cancelled:
            return {'status': 'cancelled'}
        subscriber = self.service.subscriber
        urls = [self.known[key]['url'] for key in self.page if canonical_watch(self.known[key]['url'])]
        if not urls or not subscriber:
            return {'status': 'ready', 'marks': {}}
        if self.credits is None:
            self.credit_stop = stop = StopContext()
            try:
                initial = subscriber.classifications(urls)
            except (OSError, sqlite3.Error, ValueError):
                return {'status': 'unavailable'}
            marks = {work_key(url): mark for url, mark in initial.items()}
            unchecked = [url for url in urls if not initial.get(url, {}).get('checked')]
            self.credit_marks = marks
            self.credit_progress = {'done': len(urls) - len(unchecked), 'total': len(urls)}
            if not unchecked:
                return {'status': 'ready', 'marks': marks}

            done_base = len(urls) - len(unchecked)

            def on_item(item_url):
                try:
                    updated = subscriber.classifications([item_url], include_local=False)
                except (OSError, sqlite3.Error, ValueError):
                    return
                merged = dict(self.credit_marks)
                for link, mark in updated.items():
                    key = work_key(link)
                    prior = merged.get(key)
                    if prior and prior.get('local'):
                        mark = dict(mark, local=True)
                    merged[key] = mark
                self.credit_marks = merged

            def on_progress(done, _total):
                self.credit_progress = {'done': done_base + done, 'total': len(urls)}

            def identify():
                with stop_scope(stop):
                    subscriber.prepare_credits(unchecked, stop.requested.is_set, on_progress, on_item=on_item)
                    final = {work_key(url): mark for url, mark in subscriber.classifications(urls).items()}
                    self.credit_marks = final
                    self.credit_progress = {'done': len(urls), 'total': len(urls)}
                    return final

            self.credits = self.credit_worker.submit(identify)
            return {'status': 'loading', 'marks': dict(self.credit_marks), **self.credit_progress}
        if not self.credits.done():
            return {'status': 'loading', 'marks': dict(self.credit_marks), **self.credit_progress}
        try:
            return {'status': 'ready', 'marks': self.credits.result()}
        except (OSError, sqlite3.Error, ValueError):
            return {'status': 'unavailable'}

    def selection(self, keys):
        if (not isinstance(keys, list) or len(keys) > 4000
                or any(not isinstance(key, str) or key not in self.known for key in keys)):
            raise ValueError('所选作品已失效，请刷新后重试。')
        self.selected = list(dict.fromkeys(keys))
        self.draft_changed = True
        return {'count': len(self.selected)}

    def submit(self, params):
        from velour.entrypoints.workbench_batch import batch_destination, batch_options

        destination = batch_destination(params, self.destination)
        options = batch_options(params)
        keys = params.get('keys')
        single = params.get('single') is True
        if single:
            if not isinstance(keys, list) or len(keys) != 1 or not isinstance(keys[0], str) or keys[0] not in self.known:
                raise ValueError('所选作品已失效，请刷新后重试。')
        else:
            self.selection(keys)
            keys = self.selected
        videos = [self.known[key] for key in keys]
        start = params.get('start') is True
        result = self.service.submit('add_batch', videos, destination, start, {
            **options, 'inline_creator': True, 'entry': 'browse_single' if single else 'browse_batch',
        }).result()
        duplicates, skipped = set(result['duplicate_urls']), result['skipped']
        records, retained = [], []
        for key, video in zip(keys, videos):
            url = video['url']
            if url in skipped:
                status = skipped[url]
            elif url not in result['job_urls']:
                status = 'unsupported'
            elif result['job_urls'][url] in duplicates:
                status = 'duplicate'
            else:
                status = 'accepted'
            records.append({'key': key, 'status': status})
            if status != 'accepted':
                retained.append(key)
        self.service.submit('save').result()
        if single:
            if not retained and keys[0] in self.selected:
                self.selected.remove(keys[0])
                self.draft_changed = True
        else:
            self.selected = retained
        self.persist()
        return records

    def open_work(self, key):
        if key not in self.known:
            raise ValueError('作品链接已失效。')
        link = self.known[key]['url']
        if not image_url(link) or not webbrowser.open(link):
            raise ValueError('无法打开作品网页。')
        return {'opened': True}

    def open_site(self, site):
        root = SITE_ROOTS.get(site)
        if not root:
            raise ValueError('站点无效。')
        if not webbrowser.open(root):
            raise ValueError('无法打开站点网页。')
        return {'opened': True}

    def edit_creator(self, params):
        key, target = params.get('key'), params.get('target')
        if key not in self.known or not canonical_watch(self.known[key]['url']) or target not in {'white', 'black', 'ignore', 'remove_white', 'remove_black', 'remove_ignore', 'remove'}:
            raise ValueError('此作品暂时无法设置创作者名单。')
        url = self.known[key]['url']
        subscriber = self.service.subscriber
        current = subscriber.classifications([url]).get(url, {})
        removing = target.startswith('remove')
        if (not removing and not current.get('artist')) or current.get('artist', '') != params.get('artist', ''):
            raise ValueError('创作者待确认，名单未修改。')
        subscriber.set_work_creator_list(url, target)
        mark = subscriber.classifications([url])[url]
        if (mark.get('membership') or '') != ('' if removing else target):
            raise ValueError('缺少可核对的创作者来源，名单未修改。')
        self.credits = None
        return {'refresh': config.get_subscriber_preferences()['browse_refresh_after_creator_edit'],
                'mark': mark}

    def persist(self):
        if self.draft_changed and not self.draft_error:
            current = [self.known[key] for key in self.selected]
            save_draft(self.draft_path, [*current, *self.previous])
            self.draft_changed = False

    def close(self):
        self.stop.request(StopReason.SHUTDOWN)
        self.credit_stop.request(StopReason.SHUTDOWN)
        self.scan_stop.request(StopReason.SHUTDOWN)
        self.scan_worker.close()
        self.catalog_worker.close()
        self.worker.close()
        self.credit_worker.close()
        self.persist()
