"""Offline Browser integration for numbered public drama episodes."""
from types import SimpleNamespace

import pytest

from velour.apps import browse


@pytest.mark.parametrize('url,listing', [
    ('https://huangguoai.com/ai-duanju/', True),
    ('https://huangguoai.com/ai-manju/2/', True),
    ('https://huangguoai.com/video/123/', False),
    ('https://huangguoai.com/video/123/ep-3/', False),
    ('https://huangguoai.com.evil.example/ai-duanju/', False),
    ('https://user:password@huangguoai.com/ai-duanju/', False),
])
def test_huangguo_desktop_listing_gate(url, listing):
    assert browse.ModernApp._is_listing_url(None, url) is listing


def test_huangguo_search_uses_own_browser_not_missav():
    app = SimpleNamespace(
        _site_key='Huangguo', _search_var=SimpleNamespace(get=lambda: '公開短劇'),
        _selected_urls=set(), _selected_videos={}, _selected_source_subtitle_evidence={},
        _update_selection_count=lambda: None, _load_page=lambda: None)
    browse.ModernApp._on_search(app)
    assert app._current_base_url == browse.SITES['Huangguo']['browser'].search_url('公開短劇')
    assert app._page == 1


def test_huangguo_listing_crawl_queues_each_numbered_episode(monkeypatch):
    browser = browse.SITES['Huangguo']['browser']
    added, enqueued, fetched = [], [], []

    def fetch(url, **kwargs):
        fetched.append(url)
        return _episodes('2026-10-10') if len(fetched) == 1 else []

    monkeypatch.setattr(browser, 'fetch_page', fetch)
    monkeypatch.setattr(browse.time, 'sleep', lambda _seconds: None)
    from velour.core.task_queue import DownloadManager
    import threading
    manager = DownloadManager(subtitle_mode_getter=lambda: 'none')
    manager._start_download_thread = enqueued.append
    app = SimpleNamespace(
        _build_gen=1, _is_closing=False, _dlmgr=manager,
        _listing_lock=threading.Lock(), _listing_requests=set(),
        _status_lbl=SimpleNamespace(configure=lambda **_kwargs: None),
        _ui=lambda callback, **_kwargs: callback())
    try:
        browse.ModernApp._crawl_listing(
            app, 'https://huangguoai.com/ai-duanju/', 'public-drama')
        assert len(fetched) == 2
        records = manager.get_items()
        assert [item.url for item in records] == [item['url'] for item in _episodes('')]
        assert all(item.site == 'Huangguo' for item in records)
        assert [item.name for item in records] == ['Public drama - EP 1', 'Public drama - EP 3']
        assert len(enqueued) == 2
    finally:
        manager.cancel_all(cleanup=False)
        assert manager.wait_stopped(timeout=2)



def _episodes(date):
    return [dict(url='https://huangguoai.com/video/123/' + (f'ep-{ep}/' if ep > 1 else ''),
                 title=f'Public drama - EP {ep}', date=date, episode=ep, series_id='123')
            for ep in (1, 3)]
