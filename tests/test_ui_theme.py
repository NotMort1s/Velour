import re
from pathlib import Path
import requests

from velour import metadata
from velour.core import config, thumbnails
from velour.i18n import locales
from velour.ui import theme as ui_theme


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


def test_shared_palette_is_valid():
    tokens = (
        ui_theme.ACCENT, ui_theme.BG_DARK, ui_theme.BG_CARD,
        ui_theme.TEXT_PRI, ui_theme.TEXT_SEC, ui_theme.BORDER,
    )
    assert all(len(token) == 2 for token in tokens)
    assert all(re.fullmatch(r'#[0-9A-Fa-f]{6}', color)
               for token in tokens for color in token)


def test_primary_text_contrast_is_accessible_in_both_themes():
    for index in (0, 1):
        assert _contrast(ui_theme.TEXT_PRI[index], ui_theme.BG_DARK[index]) >= 7
        assert _contrast(ui_theme.TEXT_PRI[index], ui_theme.BG_CARD[index]) >= 7


def test_current_version_and_global_copy_are_complete():
    assert re.fullmatch(r'\d+\.\d+\.\d+', metadata.VERSION)
    for language, strings in locales.STRINGS.items():
        assert strings['version_label'] == f'v{metadata.VERSION}', language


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
            '.ja.srt', '.en.srt', '.zh-TW.srt',
            'JableTV', 'MissAV', 'SupJav', 'Hanime1',
        )), language
        if language == 'en':
            assert 'Velour' in text and 'https://github.com/NotMort1s/Velour/issues' in text
        else:
            assert 'UAV Downloader' in text

    assert '重新排队' in readmes['zh-Hans'].read_text(encoding='utf-8')
    assert 'requeue' in readmes['en'].read_text(encoding='utf-8').lower()
    assert '再キュー' in readmes['ja'].read_text(encoding='utf-8')


def test_main_readme_describes_the_fork_release_and_implemented_features():
    root = Path(__file__).resolve().parents[1]
    text = (root / 'README.md').read_text(encoding='utf-8')
    assert '\ufffd' not in text
    assert all(token in text for token in (
        'https://github.com/NotMort1s/Velour/releases',
        f'v{metadata.VERSION}', 'Hanime1 创作者追踪', '连接诊断',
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

    assert 'Velour_SHA256SUMS.txt' in security
    assert 'Get-FileHash' in security
    assert 'gh attestation verify' in security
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


def test_supjav_thumbnail_context_reuses_cf_override_only_on_trusted_zone(
        monkeypatch):
    override = {'cookie': 'test-clearance', 'ua': 'Exact Browser UA'}
    monkeypatch.setattr(
        config, 'get_cf_override',
        lambda host: dict(override) if host == 'supjav.com' else None)

    request_headers, cookies = thumbnails._thumbnail_request_context(
        'https://img.supjav.com/thumbs/example.jpg', 'SupJav')

    assert request_headers['User-Agent'] == 'Exact Browser UA'
    assert request_headers['Referer'] == 'https://supjav.com/'
    assert cookies.get_dict(domain='.supjav.com') == {
        'cf_clearance': 'test-clearance',
    }
    trusted = requests.Request(
        'GET', 'https://img.supjav.com/thumb.jpg', cookies=cookies).prepare()
    disguised = requests.Request(
        'GET', 'https://img.supjav.com.evil.example/thumb.jpg',
        cookies=cookies).prepare()
    insecure = requests.Request(
        'GET', 'http://img.supjav.com/thumb.jpg', cookies=cookies).prepare()
    assert trusted.headers['Cookie'] == 'cf_clearance=test-clearance'
    assert 'Cookie' not in disguised.headers
    assert 'Cookie' not in insecure.headers

    external_headers, external_cookies = thumbnails._thumbnail_request_context(
        'https://images.example.test/thumb.jpg', 'SupJav')
    assert external_headers['User-Agent'] == thumbnails.headers['User-Agent']
    assert 'Referer' not in external_headers
    assert external_cookies is None

    for url, site_key in (
            ('https://img.supjav.com.evil.example/thumb.jpg', 'SupJav'),
            ('http://img.supjav.com/thumb.jpg', 'SupJav'),
            ('https://img.supjav.com/thumb.jpg', 'JableTV')):
        untrusted_headers, untrusted_cookies = (
            thumbnails._thumbnail_request_context(url, site_key))
        assert untrusted_headers == thumbnails.headers
        assert untrusted_cookies is None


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
    monkeypatch.setattr(thumbnails.Image, 'open', lambda _stream: _Image())
    monkeypatch.setattr(thumbnails, '_thumb_cache', {})
    monkeypatch.setattr(
        config, 'get_cf_override',
        lambda _host: {'cookie': 'stale', 'ua': 'Stale UA'})

    result = thumbnails._fetch_thumbnail(
        'https://img.supjav.com/thumb.jpg', 'SupJav')

    assert result is not None
    assert len(calls) == 2
    assert calls[0]['headers']['User-Agent'] == 'Stale UA'
    assert calls[0]['cookies'].get_dict(domain='.supjav.com') == {
        'cf_clearance': 'stale',
    }
    assert calls[1]['headers'] == thumbnails.headers
    assert 'cookies' not in calls[1]
