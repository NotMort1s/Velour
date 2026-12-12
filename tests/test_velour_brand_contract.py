"""Public identity, compatibility, and migration contracts for Velour."""

from pathlib import Path

from velour import metadata
from velour.core import crashlog
from velour.core import paths
from velour.i18n import locales


ROOT = Path(__file__).resolve().parents[1]


def test_product_identity_and_release_channels_are_centralized():
    assert metadata.PRODUCT_NAME == "Velour"
    assert metadata.VERSION == "1.0.0"
    assert metadata.GITHUB_REPOSITORY == "1of3ibuprofen/Velour"
    assert metadata.APP_DISPLAY_NAMES == {
        "browse": "Velour",
        "watch": "Velour Watcher",
        "headless": "Velour CLI",
    }


def test_release_assets_are_velour_first_with_transition_aliases():
    assert metadata.release_asset_candidates("browse") == (
        "Velour.exe",
        "UAV_Browser.exe",
        "ALOS_Browse.exe",
        "JableTV_Modern.exe",
    )
    assert metadata.release_asset_candidates("watch") == (
        "Velour_Watcher.exe",
        "UAV_Watcher.exe",
        "ALOS_Watch.exe",
        "Jable_smalltool.exe",
    )
    assert metadata.release_asset_candidates("watch-portable") == (
        "Velour_Watcher_portable.zip",
        "UAV_Watcher_portable.zip",
        "ALOS_Watch_portable.zip",
        "Jable_smalltool_portable.zip",
    )
    assert metadata.release_asset_candidates("asr-pack") == (
        "Velour_reazonspeech_asr_v1.zip",
        "UAV_reazonspeech_asr_v1.zip",
        "ALOS_reazonspeech_asr_v1.zip",
        "Jable_reazonspeech_asr_v1.zip",
    )


def test_legacy_user_data_trees_migrate_copy_only(tmp_path):
    uav = tmp_path / "UAV Downloader"
    alos = tmp_path / "ALOS Unified AV Downloader"
    jable = tmp_path / "JableTV Downloader"
    current = tmp_path / metadata.PRODUCT_NAME
    uav.mkdir()
    alos.mkdir()
    jable.mkdir()
    current.mkdir()
    (uav / "download_queue.csv").write_text("uav-queue", encoding="utf-8")
    (alos / "ui_prefs.json").write_text("alos-prefs", encoding="utf-8")
    (jable / "queue.csv").write_text("jable-queue", encoding="utf-8")
    (current / "ui_prefs.json").write_text("velour-prefs", encoding="utf-8")

    selected = paths.product_data_dir(tmp_path)

    assert selected == current
    assert (current / "download_queue.csv").read_text(encoding="utf-8") == "uav-queue"
    assert (current / "ui_prefs.json").read_text(encoding="utf-8") == "velour-prefs"
    assert (current / "queue.csv").read_text(encoding="utf-8") == "jable-queue"
    assert (uav / "download_queue.csv").is_file()
    assert (alos / "ui_prefs.json").is_file()
    assert (jable / "queue.csv").is_file()


def test_generic_migration_never_overwrites_existing_data(tmp_path):
    legacy = tmp_path / "legacy"
    current = tmp_path / "current"
    legacy.mkdir()
    current.mkdir()
    (legacy / "same.txt").write_text("legacy", encoding="utf-8")
    (legacy / "missing.txt").write_text("copy-me", encoding="utf-8")
    (current / "same.txt").write_text("current", encoding="utf-8")

    report = paths.migrate_directory(legacy, current)

    assert (current / "same.txt").read_text(encoding="utf-8") == "current"
    assert (current / "missing.txt").read_text(encoding="utf-8") == "copy-me"
    assert report.copied_files == 1
    assert report.skipped_files == 1


def test_legacy_portable_state_names_migrate_to_velour_watcher(tmp_path):
    uav = tmp_path / ".uav-watcher"
    alos = tmp_path / ".alos-watch"
    jable = tmp_path / ".Jable_smalltool"
    current = tmp_path / ".velour-watcher"
    uav.mkdir()
    alos.mkdir()
    jable.mkdir()
    (uav / "state.json").write_text("uav", encoding="utf-8")
    (alos / "config.json").write_text("alos", encoding="utf-8")
    (jable / "seen.json").write_text("jable", encoding="utf-8")

    selected = paths.select_portable_state_dir(tmp_path)

    assert selected == current
    assert (current / "state.json").read_text(encoding="utf-8") == "uav"
    assert (current / "config.json").read_text(encoding="utf-8") == "alos"
    assert (current / "seen.json").read_text(encoding="utf-8") == "jable"
    assert (uav / "state.json").is_file()
    assert (alos / "config.json").is_file()
    assert (jable / "seen.json").is_file()


def test_runtime_source_and_entrypoints_use_velour_namespace():
    assert (ROOT / "src" / "velour" / "__init__.py").is_file()
    assert not (ROOT / "src" / "uav_downloader").exists()
    assert not (ROOT / "src" / "alos_downloader").exists()
    pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
    assert 'name = "velour"' in pyproject
    assert 'velour-browser = "velour.entrypoints.browse:main"' in pyproject
    assert 'velour-watcher = "velour.entrypoints.watch:main"' in pyproject
    assert "alos =" not in pyproject.lower()
    assert list(ROOT.glob("*.py")) == []


def test_visible_runtime_branding_uses_velour():
    source = (ROOT / "src" / "velour" / "core" / "crashlog.py").read_text(
        encoding="utf-8"
    )
    browse = (ROOT / "src" / "velour" / "apps" / "browse.py").read_text(
        encoding="utf-8"
    )
    assert crashlog._app_version() == metadata.VERSION
    assert "ALOS — Crash" not in source
    assert "INTERACTIVE DOWNLOADER  /  ALOS" not in browse
    assert "VELOUR  /  DESKTOP" in browse
    for strings in locales.STRINGS.values():
        for key in (
            "app_brand_1",
            "app_full_name",
            "st_header",
            "st_window_title",
            "st_version_by",
        ):
            assert "ALOS" not in strings[key]
            assert "UAV" not in strings[key]


def test_canonical_windows_packaging_uses_velour_names():
    packaging = ROOT / "packaging" / "windows"
    for name in (
        "Velour.spec",
        "Velour.version",
        "Velour_Watcher.spec",
        "Velour_Watcher.version",
    ):
        assert (packaging / name).is_file()
    assert not list(packaging.glob("ALOS_*.spec"))
    assert not list(packaging.glob("UAV_*.spec"))
