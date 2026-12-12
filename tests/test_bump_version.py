from pathlib import Path
import json
import pytest

from scripts import bump_version


def test_repo_versions_are_currently_aligned():
    versions = bump_version.read_versions()
    assert len(set(versions.values())) == 1
    assert bump_version.main(["--check"]) == 0


@pytest.mark.parametrize("bad", ["", "v1.2.3", "1.2", "1.2.3.4", "1.2.x", "01.2.3"])
def test_validate_version_rejects_invalid_semver(bad):
    with pytest.raises(ValueError):
        bump_version.validate_version(bad)


def test_apply_version_updates_all_manifest_files(tmp_path):
    (tmp_path / "src" / "velour" / "i18n").mkdir(parents=True)
    (tmp_path / "desktop" / "src-tauri").mkdir(parents=True)

    (tmp_path / "pyproject.toml").write_text('[project]\nname = "velour"\nversion = "1.0.0"\n', encoding="utf-8")
    (tmp_path / "src" / "velour" / "metadata.py").write_text('VERSION = "1.0.0"\n', encoding="utf-8")
    (tmp_path / "src" / "velour" / "i18n" / "locales.py").write_text(
        "STRINGS = {'en': {'version_label': 'v1.0.0'}, 'zh': {'version_label': 'v1.0.0'}}\n",
        encoding="utf-8",
    )
    (tmp_path / "desktop" / "src-tauri" / "Cargo.toml").write_text(
        '[package]\nname = "uav-browser-workbench"\nversion = "1.0.0"\n', encoding="utf-8"
    )
    (tmp_path / "desktop" / "src-tauri" / "tauri.conf.json").write_text(
        json.dumps({"productName": "Velour", "version": "1.0.0"}, indent=2) + "\n", encoding="utf-8"
    )
    (tmp_path / "desktop" / "package.json").write_text(
        json.dumps({"name": "velour-desktop", "version": "1.0.0"}, indent=2) + "\n", encoding="utf-8"
    )

    changed = bump_version.apply_version("1.2.3", tmp_path)
    assert len(changed) == 6
    assert set(bump_version.read_versions(tmp_path).values()) == {"1.2.3"}
    assert (tmp_path / "src" / "velour" / "i18n" / "locales.py").read_text(encoding="utf-8").count("'v1.2.3'") == 2
