import time
import threading
from urllib.parse import parse_qs, urlsplit

import pytest

from velour.entrypoints.workbench import Workbench
from velour.entrypoints.workbench_discovery import Discovery
from velour.sites.hanime1 import Hanime1BrowseError


def test_site_filters_route_only_known_tags_and_keep_the_selected_category(tmp_path, monkeypatch):
    from velour.core.browse_service import listing_url

    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    visited = []
    categories = [
        {'name': 'First', 'url': 'https://www.pornhub.com/video?o=cm'},
        {'name': 'Second', 'url': 'https://www.pornhub.com/video?c=123'},
    ]

    def fetch(site, base, query, page, language, *, cancel_check):
        visited.append(listing_url(site, base or categories[0]['url'], query, page, language))
        return {'categories': categories[::1 if len(visited) == 1 else -1], 'videos': []}

    def browse(**params):
        revision = app.execute('browse.load', params)['revision']
        app.discovery.pending.result(timeout=3)
        return app.execute('browse.status', {'revision': revision})

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=fetch)
    try:
        options = app.execute('browse.options', {})
        assert {choice['value'] for choice in options['pornhubFilters']['hd']} == {'', '1'}
        tag = next(row for row in options['jableTags'] if row['slug'] == 'glasses')
        first, second = browse(site='Pornhub')['categories']
        filtered = browse(site='Pornhub', category=first['id'], filters={'hd': '1'}, page=3)
        assert filtered['categories'] == [second, first]
        assert parse_qs(urlsplit(visited[-1]).query) == {'hd': ['1'], 'o': ['cm'], 'page': ['3']}
        browse(site='Pornhub', query='sample title', filters={'o': 'mv', 'duration': '10-30'})
        assert parse_qs(urlsplit(visited[-1]).query) == {
            'search': ['sample title'], 'o': ['mv'], 'min_duration': ['10'], 'max_duration': ['30'],
        }
        browse(site='JableTV', filters={'tag': tag['slug']}, page=2)
        assert urlsplit(visited[-1]).path == '/tags/glasses/'
        assert parse_qs(urlsplit(visited[-1]).query) == {'from': ['2']}
        with pytest.raises(ValueError):
            browse(site='JableTV', filters={'tag': 'https://example.invalid/'})
        with pytest.raises(ValueError):
            browse(site='Pornhub', filters={'hd': 'unknown'})
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_discovery_ignores_replaced_search_and_keeps_cross_page_draft(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    queries = []

    def fetch(site, base, query, page, language, *, cancel_check):
        queries.append((site, base, query, page))
        return {
            'categories': [{'name': '最新', 'url': 'https://supjav.com/'}],
            'videos': [{'url': f'https://supjav.com/{page}.html', 'title': f'作品 {page}',
                        'thumbnail': 'https://img.supjav.com/test.jpg'}],
        }

    def load(page):
        return app.execute('browse.load', {'site': 'SupJav', 'query': '作品', 'page': page})['revision']

    def result(revision):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            reply = app.execute('browse.status', {'revision': revision})
            if reply['status'] != 'loading':
                return reply
            time.sleep(.01)
        raise AssertionError('Discovery worker did not return')

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=fetch)
    try:
        stale = load(1)
        current = load(2)
        assert result(stale)['status'] == 'stale'
        second, = result(current)['videos']
        assert queries[-1] == ('SupJav', '', '作品', 2)
        first, = result(load(1))['videos']
        assert first['key'] != second['key']
        assert app.execute('browse.select', {'keys': [first['key'], second['key']]}) == {'count': 2}
        assert app.execute('app.shutdown', {})['saved']
        app = Workbench(tmp_path)
        draft = app.execute('browse.options', {})['draft']
        assert [item['key'] for item in draft] == [first['key'], second['key']]
        one, = app.execute('browse.submit', {'keys': [first['key']], 'start': False})
        assert one['status'] == 'accepted'
        duplicate, = app.execute('browse.submit', {'keys': [first['key']], 'start': False})
        assert duplicate['status'] == 'duplicate'
        row, = app.snapshot()['rows']
        assert row['workKey'] == first['key'] and row['queued']
    finally:
        if not app.closed:
            assert app.execute('app.shutdown', {})['saved']


def test_discovery_cancellation_is_scoped_to_the_requested_revision(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    fetching = threading.Event()
    stopped = threading.Event()

    def fetch(site, base, query, page, language, *, cancel_check):
        if page == 1:
            fetching.set()
            deadline = time.monotonic() + 2
            while not cancel_check() and time.monotonic() < deadline:
                time.sleep(.01)
            if cancel_check():
                stopped.set()
        return {'categories': [], 'videos': []}

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=fetch)
    try:
        first = app.execute('browse.load', {'site': 'Hanime1'})
        assert fetching.wait(2)
        assert app.execute('browse.cancel', first) == {'accepted': True}
        assert stopped.wait(2)
        assert app.execute('browse.status', first) == {'status': 'cancelled'}
        second = app.execute('browse.load', {'site': 'Hanime1', 'page': 2})
        assert app.execute('browse.cancel', first) == {'accepted': False}
        app.discovery.pending.result(timeout=2)
        assert app.execute('browse.status', second)['status'] == 'ready'
        assert app.execute('browse.cancel', {**second, 'creditsOnly': True}) == {'accepted': True}
        assert app.execute('browse.credits', second) == {'status': 'cancelled'}
        assert app.execute('browse.status', second)['status'] == 'ready'
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_discovery_diagnostic_excludes_request_details(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)

    def denied(*args, **kwargs):
        raise Hanime1BrowseError('challenge', 'https://hanime1.me/search?private=unsafe', 'listing', status=403)

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=denied)
    try:
        request = app.execute('browse.load', {'site': 'Hanime1'})
        try:
            app.discovery.pending.result(timeout=3)
        except Hanime1BrowseError:
            pass
        result = app.execute('browse.status', request)
        assert result['status'] == 'error'
        assert result['diagnostic']['status'] == 403
        assert result['diagnostic']['reason'] == 'challenge'
        assert result['diagnostic']['site'] == 'Hanime1'
        assert 'unsafe' not in str(result)
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_mirror_diagnostic_preserves_response_statuses_without_exception_text(tmp_path, monkeypatch):
    from velour.core import config
    from velour.sites.base import MirrorRequestError

    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    monkeypatch.setattr(config, 'get_proxy_mode', lambda: 'direct')
    app = Workbench(tmp_path)

    def throttled(*args, **kwargs):
        raise MirrorRequestError('https://name:secret@example.test/', statuses={429, 502})

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=throttled)
    try:
        request = app.execute('browse.load', {'site': 'SupJav'})
        with pytest.raises(MirrorRequestError):
            app.discovery.pending.result(timeout=3)
        result = app.execute('browse.status', request)
        assert result['status'] == 'error'
        details = result['diagnostic']
        assert details == {'reason': 'rate', 'site': 'SupJav', 'host': 'supjav.com', 'has_cf_override': False,
                           'stage': 'listing', 'proxy': 'direct', 'status': '429/502',
                           'elapsed_ms': details['elapsed_ms']}
        assert details['elapsed_ms'] >= 0
        assert 'secret' not in str(result)
    finally:
        assert app.execute('app.shutdown', {})['saved']


def test_discovery_timeout_cancels_the_active_request(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    release = threading.Event()
    app.discovery = Discovery(app.service, app.queue, app.destination,
                              fetcher=lambda *args, **kwargs: release.wait(3))
    try:
        revision = app.execute('browse.load', {'site': 'Hanime1'})
        assert app.execute('browse.status', revision)['status'] == 'loading'
        app.discovery.deadline = 0
        timeout = app.execute('browse.status', revision)
        assert timeout['diagnostic']['reason'] == 'timeout'
        assert app.discovery.stop.requested.is_set()
        release.set()
        app.discovery.pending.result(timeout=3)
        assert app.execute('browse.status', revision) == timeout
    finally:
        release.set()
        assert app.execute('app.shutdown', {})['saved']


def test_discovery_returns_cards_immediately_and_streams_creator_marks(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    gate = threading.Event()
    url1 = 'https://hanime1.me/watch?v=1001'
    url2 = 'https://hanime1.me/watch?v=1002'

    def fetch(site, base, query, page, language, *, cancel_check):
        return {
            'categories': [],
            'videos': [
                {'url': url1, 'title': '作品一', 'thumbnail': 'https://img.example.test/1.jpg'},
                {'url': url2, 'title': '作品二', 'thumbnail': 'https://img.example.test/2.jpg'},
            ],
        }

    def fake_credit(url):
        if url == url2:
            gate.wait(3)
        return {'artist': 'Creator A' if url == url1 else 'Creator B',
                'artist_source': f'https://hanime1.me/search?query={url[-4:]}',
                'title': 'T'}

    app.service.subscriber.source.credit = fake_credit
    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=fetch)
    try:
        rev = app.execute('browse.load', {'site': 'Hanime1'})
        app.discovery.pending.result(timeout=3)
        listing = app.execute('browse.status', rev)
        assert listing['status'] == 'ready'
        assert len(listing['videos']) == 2
        assert 'marks' not in listing

        first_poll = app.execute('browse.credits', rev)
        assert first_poll['status'] == 'loading'
        assert 'marks' in first_poll and first_poll['total'] == 2

        deadline = time.monotonic() + 3
        saw_partial = False
        while time.monotonic() < deadline:
            poll = app.execute('browse.credits', rev)
            if poll.get('marks', {}).get(url1, {}).get('artist') == 'Creator A':
                saw_partial = True
                break
            time.sleep(0.02)
        assert saw_partial
        gate.set()
        deadline = time.monotonic() + 3
        final = None
        while time.monotonic() < deadline:
            poll = app.execute('browse.credits', rev)
            if poll['status'] == 'ready':
                final = poll
                break
            time.sleep(0.02)
        assert final is not None
        assert final['marks'][url1]['artist'] == 'Creator A'
        assert final['marks'][url2]['artist'] == 'Creator B'
    finally:
        gate.set()
        assert app.execute('app.shutdown', {})['saved']


def test_discovery_diagnostic_reports_cf_flag_and_open_site_allowlist(tmp_path, monkeypatch):
    from velour.core import config
    from velour.sites.huangguo import HuangguoTransientError, _HuangguoLayoutError
    from velour.entrypoints.workbench_discovery import _failure_details
    import webbrowser

    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    monkeypatch.setattr(config, 'get_cf_override',
                        lambda host: {'cookie': 'secret-cf-value', 'ua': 'TestUA'} if host == 'supjav.com' else None)
    opened = []
    monkeypatch.setattr(webbrowser, 'open', lambda url: opened.append(url) or True)

    assert _failure_details(HuangguoTransientError(429, 15)) == {'reason': 'rate', 'status': 429, 'retry_after': 15}
    assert _failure_details(HuangguoTransientError(503)) == {'reason': 'server', 'status': 503}
    assert _failure_details(HuangguoTransientError()) == {'reason': 'network'}
    assert _failure_details(_HuangguoLayoutError('layout changed')) == {'reason': 'page'}
    assert _failure_details(RuntimeError('Huangguo TLS verification failed')) == {'reason': 'tls'}
    assert _failure_details(RuntimeError('Huangguo public access was refused (HTTP 403)')) == {'reason': 'forbidden', 'status': 403}

    app = Workbench(tmp_path)

    def blocked(*args, **kwargs):
        raise Hanime1BrowseError('challenge', 'https://supjav.com/', 'listing', status=403)

    app.discovery = Discovery(app.service, app.queue, app.destination, fetcher=blocked)
    try:
        req = app.execute('browse.load', {'site': 'SupJav'})
        with pytest.raises(Hanime1BrowseError):
            app.discovery.pending.result(timeout=3)
        res = app.execute('browse.status', req)
        assert res['status'] == 'error'
        assert res['diagnostic']['host'] == 'supjav.com'
        assert res['diagnostic']['has_cf_override'] is True
        assert 'secret-cf-value' not in str(res)

        assert app.execute('browse.open-site', {'site': 'SupJav'}) == {'opened': True}
        assert opened == ['https://supjav.com/']
        with pytest.raises(ValueError):
            app.execute('browse.open-site', {'site': 'https://evil.test/'})
    finally:
        assert app.execute('app.shutdown', {})['saved']
