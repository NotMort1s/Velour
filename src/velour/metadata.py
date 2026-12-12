"""Single source of truth for public product and release identity."""

from __future__ import annotations


PRODUCT_NAME = "Velour"
VERSION = "1.0.0"
COMPANY_NAME = "Velour (1of3ibuprofen)"
GITHUB_REPOSITORY = "1of3ibuprofen/Velour"

APP_DISPLAY_NAMES = {
    "browse": "Velour",
    "watch": "Velour Watcher",
    "headless": "Velour CLI",
}

APP_DESCRIPTIONS = {
    "browse": "Modern multi-site media downloader and creator tracker",
    "watch": "Unattended scheduled auto-downloader",
    "headless": "Docker and command-line downloader",
}

_RELEASE_ASSETS = {
    "browse": (
        "Velour.exe",
        "UAV_Browser.exe",
        "ALOS_Browse.exe",
        "JableTV_Modern.exe",
    ),
    "watch": (
        "Velour_Watcher.exe",
        "UAV_Watcher.exe",
        "ALOS_Watch.exe",
        "Jable_smalltool.exe",
    ),
    "watch-portable": (
        "Velour_Watcher_portable.zip",
        "UAV_Watcher_portable.zip",
        "ALOS_Watch_portable.zip",
        "Jable_smalltool_portable.zip",
    ),
    "asr-pack": (
        "Velour_reazonspeech_asr_v1.zip",
        "UAV_reazonspeech_asr_v1.zip",
        "ALOS_reazonspeech_asr_v1.zip",
        "Jable_reazonspeech_asr_v1.zip",
    ),
}

FEATURED_SITES = ("JableTV", "MissAV", "SupJav", "Hanime1", "Huangguo")


def release_asset_candidates(channel: str) -> tuple[str, ...]:
    """Return canonical-first asset names for a logical release channel."""
    try:
        return _RELEASE_ASSETS[str(channel)]
    except KeyError as exc:
        raise ValueError(f"unknown release channel: {channel!r}") from exc


def github_api_latest_url() -> str:
    return (
        "https://api.github.com/repos/"
        f"{GITHUB_REPOSITORY}/releases/latest"
    )
