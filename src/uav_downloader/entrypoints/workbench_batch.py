"""Validate download options submitted by the desktop workbench."""

from pathlib import Path

from uav_downloader.core import config


def batch_destination(params, default):
    value = params.get('destination')
    if value is None:
        return default
    if (not isinstance(value, str) or any(ord(char) < 32 for char in value)
            or not Path(value).is_absolute() or not Path(value).is_dir()):
        raise ValueError('请选择可访问的下载目录。')
    return value


def batch_options(params):
    values = params.get('options', {})
    if not isinstance(values, dict) or values.keys() - {'resolution', 'subtitle_mode', 'filename_template', 'apply_to_saved'}:
        raise ValueError('本批下载选项无效。')
    for key, choices in (
        ('resolution', config.VALID_RESOLUTION_PREFS),
        ('subtitle_mode', config.VALID_SUBTITLE_PREFS),
    ):
        if key in values and (not isinstance(values[key], str) or values[key] not in choices):
            raise ValueError('本批下载选项无效。')
    template = values.get('filename_template')
    if 'filename_template' in values and (
        not isinstance(template, str) or config.normalize_filename_template(template) != template
    ):
        raise ValueError('本批文件名模板无效。')
    if 'apply_to_saved' in values and not isinstance(values['apply_to_saved'], bool):
        raise ValueError('本批下载选项无效。')
    return {
        **values,
        'apply_to_saved': params.get('start') is True and values.get('apply_to_saved') is True,
        'allow_unknown': params.get('allowUnknown') is True,
    }
