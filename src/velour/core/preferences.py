"""Validated desktop preference transactions, independent of GUI frameworks.

Unlike legacy per-field setters, a failed write is reported to the caller and
runtime settings are changed only after the entire preference file is saved.
Run these operations on the desktop command worker, never the render thread.
"""
import math
import os
import re

from velour.core import config
from velour.core.browse_service import BROWSERS
from velour.sites.base import set_resolution_pref, speed_limiter
from velour.subtitles import settings as translation


CHOICES = {
    'resolution': config.VALID_RESOLUTION_PREFS,
    'subtitle_mode': config.VALID_SUBTITLE_PREFS,
    'filename_mode': config.VALID_FILENAME_MODES,
    'recognition_quality': config.VALID_RECOGNITION_QUALITIES,
    'proxy_mode': config.VALID_PROXY_MODES,
    'theme': {'system', 'light', 'dark'},
    'lang': {'en', 'zh', 'zh-Hans', 'ja', 'th'},
    'completion_notification_style': config.COMPLETION_NOTIFICATION_STYLES,
    'subscription_auto_check_minutes': set(config.VALID_SUBSCRIPTION_CHECK_INTERVALS),
} | config.SUBSCRIBER_CHOICES
LIMITS = {
    'download_concurrency': (config.MIN_DOWNLOAD_CONCURRENCY, config.MAX_DOWNLOAD_CONCURRENCY),
    'max_workers_per_video': (config.MIN_WORKERS_PER_VIDEO, config.MAX_WORKERS_PER_VIDEO),
    'slow_requeue_kbps': (config.MIN_SLOW_REQUEUE_KBPS, config.MAX_SLOW_REQUEUE_KBPS),
    'auto_retry_count': (0, config.MAX_AUTO_RETRY_COUNT),
}


def _browse_site_order(value):
    selected = [site for site in value if isinstance(site, str) and site in BROWSERS] if isinstance(value, list) else []
    return list(dict.fromkeys([*selected, *BROWSERS]))


def read_browse_preferences():
    stored = config._load_prefs()
    default_site = stored.get('browse_default_site')
    return dict(browse_site_order=_browse_site_order(stored.get('browse_site_order')),
                browse_default_site=default_site if isinstance(default_site, str) and default_site in BROWSERS else 'JableTV')


def read_preferences():
    return dict(resolution=config.get_resolution_pref(),
                download_directory=config.get_download_directory() or 'download',
                subtitle_mode=config.get_subtitle_pref(),
                filename_mode=config.get_filename_mode(),
                filename_template=config.get_filename_template(),
                download_schedule=config.get_download_schedule(),
                minimum_free_gb=config.get_minimum_free_gb(),
                auto_retry_count=config.get_auto_retry_count(),
                notify_on_complete=config.get_notify_on_complete(),
                notify_on_tracking_new=config.get_notify_on_tracking_new(),
                close_to_tray=config.get_close_to_tray(),
                auto_collect_clipboard=config.get_auto_collect_clipboard(),
                completion_notification_style=config.get_completion_notification_style(),
                recognition_quality=config.get_recognition_quality(),
                download_concurrency=config.get_download_concurrency(),
                max_workers_per_video=config.get_max_workers_per_video(),
                slow_requeue_kbps=config.get_slow_requeue_kbps(),
                speed_limit_mbps=speed_limiter.limit_bps / (1024 * 1024),
                proxy_mode=config.get_proxy_mode(), proxy_url=config.get_proxy_url(),
                theme=config.get_theme(), lang=config.get_ui_lang() or 'en',
                **read_browse_preferences(),
                **config.get_subscriber_preferences())


def save_preferences(values, manager):
    values = dict(values)
    unknown = values.keys() - (CHOICES.keys() | LIMITS.keys() | {
        'proxy_url', 'speed_limit_mbps', 'download_directory', 'filename_template',
        'download_schedule', 'minimum_free_gb', 'notify_on_complete', 'notify_on_tracking_new',
        'close_to_tray', 'auto_collect_clipboard',
        'browse_site_order', 'browse_default_site'} | config.SUBSCRIBER_BOOLEAN_DEFAULTS.keys())
    if unknown:
        raise ValueError('Unknown preference')
    if 'browse_site_order' in values:
        if not isinstance(values['browse_site_order'], list):
            raise ValueError('Invalid discovery site order')
        values['browse_site_order'] = _browse_site_order(values['browse_site_order'])
    if 'browse_default_site' in values:
        site = values['browse_default_site']
        if not isinstance(site, str) or site not in BROWSERS:
            raise ValueError('Invalid default discovery site')
    if 'filename_template' in values:
        raw = str(values['filename_template']).strip() or config.DEFAULT_FILENAME_TEMPLATE
        if config.normalize_filename_template(raw) != raw:
            raise ValueError('Invalid filename template')
        values['filename_template'] = raw
    if 'download_schedule' in values:
        raw = str(values['download_schedule']).strip()
        normalized = config.normalize_download_schedule(raw)
        if raw and not normalized:
            raise ValueError('Schedule must use HH:MM')
        values['download_schedule'] = normalized
    if 'minimum_free_gb' in values:
        value = float(values['minimum_free_gb'])
        if not math.isfinite(value) or not 0 <= value <= config.MAX_MINIMUM_FREE_GB:
            raise ValueError('Invalid minimum free space')
        values['minimum_free_gb'] = value
    if 'notify_on_complete' in values and not isinstance(values['notify_on_complete'], bool):
        raise ValueError('Notification setting must be boolean')
    if 'notify_on_tracking_new' in values and not isinstance(values['notify_on_tracking_new'], bool):
        raise ValueError('Tracking notification setting must be boolean')
    if 'close_to_tray' in values and not isinstance(values['close_to_tray'], bool):
        raise ValueError('Close-to-tray setting must be boolean')
    if 'auto_collect_clipboard' in values and not isinstance(values['auto_collect_clipboard'], bool):
        raise ValueError('Clipboard setting must be boolean')
    for key in values.keys() & config.SUBSCRIBER_BOOLEAN_DEFAULTS.keys():
        if not isinstance(values[key], bool):
            raise ValueError(f'{key} must be boolean')
    if 'download_directory' in values:
        value = str(values['download_directory']).strip()
        if not value or '\x00' in value:
            raise ValueError('Invalid download directory')
        values['download_directory'] = os.path.abspath(os.path.expanduser(value))
    for field, choices in CHOICES.items():
        if field in values and values[field] not in choices:
            raise ValueError(f'Invalid {field}')
    for field, (minimum, maximum) in LIMITS.items():
        if field in values:
            raw = values[field]
            value = int(raw)
            if (isinstance(raw, bool) or
                    (isinstance(raw, float) and value != raw) or
                    not minimum <= value <= maximum):
                raise ValueError(f'{field} must be between {minimum} and {maximum}')
            values[field] = value
    speed = values.pop('speed_limit_mbps', None)
    if speed is not None:
        speed = float(speed)
        if not math.isfinite(speed) or not 0 <= speed <= 10000:
            raise ValueError('Speed limit must be between 0 and 10000 MiB/s')
    if 'proxy_url' in values:
        values['proxy_url'] = config.normalize_proxy_url(values['proxy_url'])
    with config._prefs_lock:
        prefs = config._load_prefs()
        prefs.update(values)
        if speed is not None:
            prefs['speed_limit_mbps'] = speed
        if prefs.get('proxy_mode') == 'manual' and not prefs.get('proxy_url'):
            raise ValueError('Manual proxy mode requires a proxy URL')
        config._save_prefs(prefs)
        # Keep caches in the same order as the persisted transaction.
        with config._proxy_lock:
            config._proxy_mode_cache = config._PROXY_UNSET
            config._proxy_url_cache = config._PROXY_UNSET
            config._system_proxy_cache = config._PROXY_UNSET
    if 'resolution' in values:
        set_resolution_pref(values['resolution'])
    if 'download_concurrency' in values:
        manager.max_concurrent = values['download_concurrency']
    if speed is not None:
        speed_limiter.set_limit(speed)
    return read_preferences()


def read_translation(provider=None):
    """Only non-secret profile fields cross into the GUI model."""
    profile = translation.get_translation_settings(provider)
    return dict(provider=profile.provider, base_url=profile.base_url,
                model=profile.model, key_source=profile.api_key_source)


def save_translation(values):
    values = dict(values)
    provider = values.pop('provider')
    if provider not in translation.PROVIDERS:
        raise ValueError('Unknown translation provider')
    translation.save_translation_profile(provider, **values)
    return read_translation(provider)


def _mask_cookie(value):
    text = str(value or '')
    if not text:
        return ''
    return f'{text[:4]}…{text[-4:]}' if len(text) >= 12 else '••••'


def _validate_cf_ua(raw):
    ua = str(raw or '').strip()
    if not ua:
        return ''
    if (len(ua) < 8 or len(ua) > 512
            or not re.fullmatch(r'[\x20-\x7e]+', ua)
            or re.match(r'^(?:user-agent:|https?://)', ua, re.IGNORECASE)
            or ua[0] in '"\'' or ua[-1] in '"\''
            or '<' in ua or '>' in ua):
        raise ValueError(
            'User-Agent 格式无效。请填写单行浏览器标识（8–512 位可见英文字符，不含引号或 user-agent: 前缀），'
            '例如：Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36')
    return ua


def _validate_cf_cookie(raw):
    text = str(raw or '').strip()
    if not text:
        return ''
    if re.search(r'[\s;,"\'<>]', text) or re.match(r'^(?:cookie:|https?://)', text, re.IGNORECASE):
        raise ValueError(
            'cf_clearance 格式无效。请仅粘贴该字段的值（不要粘贴整段 Cookie、引号或空格），'
            '例如：AbCdEf123456_xyz-789.012')
    value = re.sub(r'^cf_clearance=', '', text, count=1, flags=re.IGNORECASE)
    if not (6 <= len(value) <= 2048) or not re.fullmatch(r'[A-Za-z0-9._~:/+\-]+={0,2}', value):
        raise ValueError(
            'cf_clearance 格式无效。长度需为 6–2048 位且仅含字母、数字及 ._~:/+-= 字符，'
            '例如：AbCdEf123456_xyz-789.012')
    return value


def read_cloudflare(host='jable.tv'):
    override = config.get_cf_override(host) or {}
    cookie = override.get('cookie', '')
    available = sorted({host, 'hanime1.me', *config.cf_override_hosts(),
                        *(domain for domains in config.MIRRORS.values() for domain in domains)})
    # Cookies are never filled back into the editable/display model.
    return dict(host=host, has_cookie=bool(cookie), cookie_preview=_mask_cookie(cookie),
                cookie_length=len(cookie), ua=override.get('ua', ''),
                hosts=config.cf_override_hosts(), available=available)


def save_cloudflare(values):
    values = dict(values)
    if values.keys() - {'host', 'cookie', 'ua', 'clear'}:
        raise ValueError('Unknown Cloudflare setting')
    host = str(values.get('host', '')).strip().lower().rstrip('.')
    if not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}', host):
        raise ValueError('Enter a domain name without a URL or port')
    with config._cf_lock:
        snapshot = dict(config.CF_OVERRIDES)
        entry = dict(snapshot.get(host, {}))
        if values.get('clear'):
            entry = {}
        else:
            if values.get('cookie') is not None:
                cookie = _validate_cf_cookie(values['cookie'])
                if cookie:
                    entry['cookie'] = cookie
                else:
                    entry.pop('cookie', None)
            if 'ua' in values:
                ua = _validate_cf_ua(values['ua'])
                if ua:
                    entry['ua'] = ua
                else:
                    entry.pop('ua', None)
        if entry:
            snapshot[host] = entry
        else:
            snapshot.pop(host, None)
        config._write_cf_snapshot(snapshot)
        config.CF_OVERRIDES = snapshot
    return read_cloudflare(host)


def test_site_access(host):
    import time
    import requests
    from velour.sites.base import _is_cf_interstitial

    normalized = str(host or '').strip().lower().rstrip('.')
    allowed = {'hanime1.me', 'huangguoai.com', 'pornhub.com'} | {
        domain for domains in config.MIRRORS.values() for domain in domains
    }
    if normalized not in allowed:
        raise ValueError('暂不支持测试该域名。')
    override = config.get_cf_override(normalized) or {}
    proxy_mode = config.get_proxy_mode()
    proxy_kwargs = config.proxy_request_kwargs()
    headers = {}
    if override.get('ua'):
        headers['User-Agent'] = override['ua']
    cookies = {'cf_clearance': override['cookie']} if override.get('cookie') else None
    url = f'https://{normalized}/'
    started = time.monotonic()
    status = 0
    reason = 'ok'
    try:
        try:
            from curl_cffi import requests as cffi_requests
            session = cffi_requests.Session(impersonate='chrome')
        except ImportError:
            session = requests.Session()
        try:
            response = session.get(
                url, headers=headers, cookies=cookies, timeout=12, allow_redirects=True, **proxy_kwargs
            )
            status = int(getattr(response, 'status_code', 0) or 0)
            if _is_cf_interstitial(response):
                reason = 'challenge'
            elif status == 429:
                reason = 'rate'
            elif status in (401, 403):
                reason = 'forbidden'
            elif status >= 500:
                reason = 'server'
            elif status >= 400:
                reason = 'http'
            else:
                reason = 'ok'
        finally:
            try:
                session.close()
            except Exception:
                pass
    except Exception as error:
        code = getattr(error, 'code', 0)
        message = str(error).lower()
        name = type(error).__name__.lower()
        if code in (35, 51, 58, 60, 77, 83, 90, 91) or 'ssl' in name or 'certificate' in message:
            reason = 'tls'
        elif code in (5, 97) or 'proxy' in name:
            reason = 'proxy'
        elif code == 28 or 'timeout' in name or 'timed out' in message:
            reason = 'timeout'
        else:
            reason = 'network'
    elapsed_ms = round((time.monotonic() - started) * 1000)
    return {
        'ok': reason == 'ok',
        'host': normalized,
        'status': status,
        'reason': reason,
        'elapsed_ms': elapsed_ms,
        'proxy': proxy_mode,
        'has_cookie': bool(override.get('cookie')),
        'has_ua': bool(override.get('ua')),
    }
