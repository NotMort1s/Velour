import inspect
import re
import types
from pathlib import Path

from velour.apps import browse as gui_modern
from velour.i18n import locales
from velour.ui import theme as ui_theme
from velour.core import thumbnails


def _rgb(hex_color):
    return tuple(int(hex_color[index:index + 2], 16) / 255
                 for index in (1, 3, 5))


def _luminance(hex_color):
    channels = []
    for value in _rgb(hex_color):
        channels.append(value / 12.92 if value <= 0.04045
                        else ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def _contrast(a, b):
    light, dark = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def test_responsive_breakpoints_prioritize_readability():
    assert ui_theme.browse_columns_for_width(979) == 2
    assert ui_theme.browse_columns_for_width(1080) == 3
    assert ui_theme.browse_columns_for_width(1499) == 3
    assert ui_theme.browse_columns_for_width(1500) == 4
    assert ui_theme.category_columns_for_width(1119) == 2
    assert ui_theme.category_columns_for_width(1120) == 3


def test_shared_palette_is_valid_and_used_by_both_apps():
    tokens = (
        ui_theme.ACCENT, ui_theme.BG_DARK, ui_theme.BG_CARD,
        ui_theme.TEXT_PRI, ui_theme.TEXT_SEC, ui_theme.BORDER,
    )
    assert all(len(token) == 2 for token in tokens)
    assert all(re.fullmatch(r'#[0-9A-Fa-f]{6}', color)
               for token in tokens for color in token)
    assert gui_modern.ACCENT is ui_theme.ACCENT


def test_primary_text_contrast_is_accessible_in_both_themes():
    for index in (0, 1):
        assert _contrast(ui_theme.TEXT_PRI[index], ui_theme.BG_DARK[index]) >= 7
        assert _contrast(ui_theme.TEXT_PRI[index], ui_theme.BG_CARD[index]) >= 7


def test_current_version_and_global_copy_are_complete():
    assert gui_modern.APP_VERSION == '1.0.0'
    for language, strings in locales.STRINGS.items():
        assert strings['version_label'] == 'v1.0.0', language


def test_all_readme_languages_are_complete_and_cross_linked():
    root = Path(__file__).resolve().parents[1]
    readmes = {
        'zh-Hans': root / 'README.zh-CN.md',
        'en': root / 'README.en.md',
        'ja': root / 'README.ja.md',
    }
    language_labels = ('繁體中文', '简体中文', 'English', '日本語')

    for language, path in readmes.items():
        assert path.is_file(), language
        text = path.read_text(encoding='utf-8')
        assert '\ufffd' not in text, language
        assert len(text.splitlines()) >= 70, language
        assert all(label in text for label in language_labels), language
        assert all(token in text for token in (
            'UAV Downloader', 'UAV_Browser.exe', 'UAV_Watcher.exe',
            '.ja.srt', '.en.srt', '.zh-TW.srt',
            'ghcr.io/alos21750/uav-downloader:latest',
            'JableTV', 'MissAV', 'SupJav', 'Hanime1',
        )), language

    assert '重新排队' in readmes['zh-Hans'].read_text(encoding='utf-8')
    assert 'requeue' in readmes['en'].read_text(encoding='utf-8').lower()
    assert '再キュー' in readmes['ja'].read_text(encoding='utf-8')


def test_main_readme_describes_the_fork_release_and_implemented_features():
    root = Path(__file__).resolve().parents[1]
    text = (root / 'README.md').read_text(encoding='utf-8')
    assert '\ufffd' not in text
    assert all(token in text for token in (
        'https://github.com/NotMort1s/Velour/releases',
        'v1.0.0', 'Hanime1 创作者追踪', '连接诊断',
        'Velour.exe', 'scripts/bump_version.py', 'docs/docker-cli.md',
    ))


def test_windows_security_guidance_does_not_ask_for_defender_bypass():
    root = Path(__file__).resolve().parents[1]
    main_readme = (root / 'README.md').read_text(encoding='utf-8')
    english = (root / 'README.en.md').read_text(encoding='utf-8')
    security_path = root / 'WINDOWS_SECURITY.md'

    assert security_path.is_file()
    security = security_path.read_text(encoding='utf-8')
    combined = '\n'.join((main_readme, english, security))

    assert 'Velour_Watcher_portable.zip' in combined
    assert 'Velour_SHA256SUMS.txt' in security
    assert 'Get-FileHash' in security
    assert 'gh attestation verify' in security
    assert (
        'gh attestation verify .\\Velour_Watcher_portable.zip'
        in security)
    assert 'https://www.microsoft.com/wdsi/filesubmission' in security
    assert 'SmartScreen' in security
    assert 'Defender Antivirus' in security
    assert '未簽章' in security
    assert 'unsigned' in security.lower()
    assert '不要為了上傳而自行還原隔離檔' in security
    assert 'Do not restore a quarantined file merely to upload it' in security
    assert '如果备用包也被检测，请停止运行并报告' in main_readme
    assert 'stop and report it if the fallback is also detected' in english

    lowered = combined.lower()
    for unsafe_advice in (
        'disable defender',
        'turn off defender',
        'add a broad exclusion',
        '停用 defender',
        '關閉 defender',
        '整個資料夾加入排除',
    ):
        assert unsafe_advice not in lowered


def test_modern_defers_initial_workers_until_mainloop():
    init_source = inspect.getsource(gui_modern.ModernApp.__init__)
    assert 'self.after_idle(self._start_initial_background_tasks)' in init_source
    assert 'self._start_update_check(manual=False)' not in init_source

    app = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    calls = []
    app._is_closing = False
    app._start_update_check = lambda **kwargs: calls.append(('update', kwargs))
    app._load_categories = lambda: calls.append(('categories', {}))

    app._start_initial_background_tasks()

    assert calls == [('update', {'manual': False}), ('categories', {})]


def test_app_exposes_windows_proxy_mode_and_mode_aware_status():
    modern_ui = inspect.getsource(gui_modern.ModernApp._build_settings_tab)
    assert "text=T('proxy_windows')" in modern_ui
    assert 'command=self._on_proxy_windows' in modern_ui
    status_source = inspect.getsource(gui_modern.ModernApp._refresh_proxy_status)
    assert "config.get_proxy_mode()" in status_source
    assert "config.refresh_system_proxy()" in status_source
    assert "T('proxy_windows_pac')" in status_source


def test_app_exposes_shared_recognition_quality_without_squeezing_copy():
    modern_ui = inspect.getsource(gui_modern.ModernApp._build_settings_tab)
    assert 'self._recognition_quality_var = ctk.StringVar(' in modern_ui
    assert 'wraplength=SETTINGS_INLINE_HELP_WRAP' in modern_ui
    assert "T('recognition_quality_setting')" in modern_ui
    assert 'values=self._recognition_quality_values()' in modern_ui
    assert "T('recognition_quality_desc')" in modern_ui


def test_quality_selector_persists_to_shared_config(monkeypatch):
    locales.set_lang('en')

    class _Var:
        def __init__(self):
            self.value = ''

        def set(self, value):
            self.value = value

    saved = []
    monkeypatch.setattr(
        gui_modern.config, 'set_recognition_quality',
        lambda value: saved.append(('modern', value)) or value)
    modern = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    modern._recognition_quality_var = _Var()
    assert modern._recognition_quality_values()[0] == 'Auto (recommended)'
    assert modern._recognition_quality_from_label(
        'Auto (recommended)') == 'auto'
    modern._on_recognition_quality_change(
        locales.STRINGS['en']['recognition_quality_balanced'])

    assert saved == [('modern', 'balanced')]
    assert modern._recognition_quality_var.value == 'Balanced'


def test_modern_concurrency_is_editable_persisted_and_clamped(monkeypatch):
    assert gui_modern.MAX_CONCURRENT == 32
    init_source = inspect.getsource(gui_modern.ModernApp.__init__)
    settings_source = inspect.getsource(
        gui_modern.ModernApp._build_settings_tab)
    footer_source = inspect.getsource(
        gui_modern.ModernApp._refresh_downloads)
    assert 'config.get_download_concurrency()' in init_source
    assert 'self._conc_entry = ctk.CTkEntry(' in settings_source
    assert "self._conc_entry.bind('<Return>'" in settings_source
    assert "'subtitle_queue_status'" in footer_source

    class _Var:
        def __init__(self, value):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    app = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    app._conc_var = _Var('99')
    app._dlmgr = types.SimpleNamespace(max_concurrent=2)
    saved = []

    def _save(value):
        saved.append(value)
        return max(1, min(int(value), 32))

    monkeypatch.setattr(gui_modern.config, 'set_download_concurrency', _save)
    app._on_conc_change()

    assert saved == [99]
    assert app._dlmgr.max_concurrent == 32
    assert app._conc_var.get() == '32'

    app._conc_var.set('invalid')
    app._on_conc_change()
    assert saved == [99]
    assert app._conc_var.get() == '32'


def test_app_exposes_and_persists_per_video_worker_limit(monkeypatch):
    modern_ui = inspect.getsource(gui_modern.ModernApp._build_settings_tab)
    assert "T('max_workers_per_video_setting')" in modern_ui
    assert "'max_workers_per_video_desc'" in modern_ui

    assert gui_modern.SETTINGS_INLINE_HELP_WRAP <= 620
    assert modern_ui.count(
        'wraplength=SETTINGS_INLINE_HELP_WRAP') == 5
    assert modern_ui.count("justify='left', anchor='w'") >= 4

    class _Var:
        def __init__(self, value):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    saved = []

    def _save(value):
        saved.append(value)
        return max(1, min(int(value), 16))

    monkeypatch.setattr(
        gui_modern.config, 'set_max_workers_per_video', _save)
    modern = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    modern._workers_var = _Var('99')
    modern._on_workers_change()

    assert saved == [99]
    assert modern._workers_var.get() == '16'


def test_app_exposes_and_persists_filename_mode(monkeypatch):
    modern_ui = inspect.getsource(gui_modern.ModernApp._build_settings_tab)
    assert "T('filename_mode_setting')" in modern_ui
    assert "T('filename_mode_desc')" in modern_ui
    assert 'command=self._on_filename_mode_change' in modern_ui

    class _Var:
        def __init__(self, value=''):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    saved = []

    def _save(value):
        saved.append(value)
        return gui_modern.config.normalize_filename_mode(value)

    monkeypatch.setattr(gui_modern.config, 'set_filename_mode', _save)

    modern = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    modern._filename_mode_var = _Var()
    modern._on_filename_mode_change(modern._filename_mode_values()[1])

    assert saved == ['code-only']
    assert modern._filename_mode_var.get() == modern._filename_mode_values()[1]


def test_language_rebuild_commits_the_focused_worker_entry(monkeypatch):
    class _Var:
        def __init__(self, value):
            self.value = value

        def get(self):
            return self.value

        def set(self, value):
            self.value = value

    saved = []
    monkeypatch.setattr(
        gui_modern.config, 'get_max_workers_per_video', lambda: 16)
    monkeypatch.setattr(
        gui_modern.config, 'set_max_workers_per_video',
        lambda value: saved.append(('modern', value)) or int(value))
    modern = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    modern._workers_var = _Var('3')
    assert modern._commit_workers_preference() == 3
    assert "'max_workers_per_video': self._commit_workers_preference()" in (
        inspect.getsource(gui_modern.ModernApp._apply_language))
    assert saved == [('modern', 3)]


def test_supjav_thumbnail_context_reuses_cf_override_only_on_trusted_zone(
        monkeypatch):
    override = {'cookie': 'test-clearance', 'ua': 'Exact Browser UA'}
    monkeypatch.setattr(
        gui_modern.config, 'get_cf_override',
        lambda host: dict(override) if host == 'supjav.com' else None)

    request_headers, cookies = gui_modern._thumbnail_request_context(
        'https://img.supjav.com/thumbs/example.jpg', 'SupJav')

    assert request_headers['User-Agent'] == 'Exact Browser UA'
    assert request_headers['Referer'] == 'https://supjav.com/'
    assert cookies.get_dict(domain='.supjav.com') == {
        'cf_clearance': 'test-clearance',
    }
    trusted = gui_modern.requests.Request(
        'GET', 'https://img.supjav.com/thumb.jpg', cookies=cookies).prepare()
    disguised = gui_modern.requests.Request(
        'GET', 'https://img.supjav.com.evil.example/thumb.jpg',
        cookies=cookies).prepare()
    insecure = gui_modern.requests.Request(
        'GET', 'http://img.supjav.com/thumb.jpg', cookies=cookies).prepare()
    assert trusted.headers['Cookie'] == 'cf_clearance=test-clearance'
    assert 'Cookie' not in disguised.headers
    assert 'Cookie' not in insecure.headers

    external_headers, external_cookies = gui_modern._thumbnail_request_context(
        'https://images.example.test/thumb.jpg', 'SupJav')
    assert external_headers['User-Agent'] == gui_modern.headers['User-Agent']
    assert 'Referer' not in external_headers
    assert external_cookies is None

    for url, site_key in (
            ('https://img.supjav.com.evil.example/thumb.jpg', 'SupJav'),
            ('http://img.supjav.com/thumb.jpg', 'SupJav'),
            ('https://img.supjav.com/thumb.jpg', 'JableTV')):
        untrusted_headers, untrusted_cookies = (
            gui_modern._thumbnail_request_context(url, site_key))
        assert untrusted_headers == gui_modern.headers
        assert untrusted_cookies is None


def test_failed_thumbnail_replaces_loading_placeholder(monkeypatch):
    configured = []

    class _ImmediateExecutor:
        def submit(self, callback):
            callback()

    class _Label:
        def winfo_exists(self):
            return True

        def configure(self, **kwargs):
            configured.append(kwargs)

    app = gui_modern.ModernApp.__new__(gui_modern.ModernApp)
    app._is_closing = False
    app._grid_gen = 7
    app._build_gen = 9
    app._thumb_executor = _ImmediateExecutor()
    app._ui = lambda callback, gen=None: callback()
    monkeypatch.setattr(gui_modern, '_fetch_thumbnail', lambda *_args: None)

    app._load_thumb_async(
        'https://img.supjav.com/missing.jpg', _Label(), 7, 9, 'SupJav')

    assert configured[-1]['text'] == gui_modern.T('no_thumbnail')


def test_stale_supjav_thumbnail_override_retries_without_credentials(
        monkeypatch):
    calls = []

    class _Response:
        def __init__(self, status_code, content=b''):
            self.status_code = status_code
            self.content = content

        def close(self):
            pass

    class _Session:
        def get(self, url, **kwargs):
            calls.append(kwargs)
            if len(calls) == 1:
                return _Response(403)
            return _Response(200, b'image-bytes')

    class _Image:
        size = (300, 169)

        def convert(self, _mode):
            return self

        def thumbnail(self, _size, _resample):
            pass

    monkeypatch.setattr(thumbnails, '_get_thumb_session', lambda: _Session())
    monkeypatch.setattr(gui_modern.Image, 'open', lambda _stream: _Image())
    monkeypatch.setattr(thumbnails, '_thumb_cache', {})
    monkeypatch.setattr(
        gui_modern.config, 'get_cf_override',
        lambda _host: {'cookie': 'stale', 'ua': 'Stale UA'})

    result = gui_modern._fetch_thumbnail(
        'https://img.supjav.com/thumb.jpg', 'SupJav')

    assert result is not None
    assert len(calls) == 2
    assert calls[0]['headers']['User-Agent'] == 'Stale UA'
    assert calls[0]['cookies'].get_dict(domain='.supjav.com') == {
        'cf_clearance': 'stale',
    }
    assert calls[1]['headers'] == gui_modern.headers
    assert 'cookies' not in calls[1]
