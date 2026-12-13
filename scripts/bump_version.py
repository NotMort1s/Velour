#!/usr/bin/env python3
"""Synchronize Velour release version across Python, Tauri, Rust, and npm.

Usage:
  python scripts/bump_version.py --check
  python scripts/bump_version.py 1.1.0 --dry-run
  python scripts/bump_version.py 1.1.0 --commit --tag --push
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
ROOT = Path(__file__).resolve().parents[1]


def validate_version(raw: str) -> str:
    version = raw.strip()
    if not SEMVER_RE.fullmatch(version):
        raise ValueError(f"Invalid semantic version {raw!r}; expected MAJOR.MINOR.PATCH (e.g. 1.1.0)")
    return version


def _replace_once(text: str, pattern: str, replacement: str, label: str) -> str:
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.MULTILINE)
    if count != 1:
        raise RuntimeError(f"Expected exactly 1 match for {label}, found {count}")
    return updated


def read_versions(root: Path = ROOT) -> dict[str, str]:
    pyproject = (root / "pyproject.toml").read_text(encoding="utf-8")
    meta = (root / "src" / "velour" / "metadata.py").read_text(encoding="utf-8")
    cargo = (root / "desktop" / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    tauri = json.loads((root / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    pkg = json.loads((root / "desktop" / "package.json").read_text(encoding="utf-8"))

    def extract(text: str, pattern: str, label: str) -> str:
        match = re.search(pattern, text, flags=re.MULTILINE)
        if not match:
            raise RuntimeError(f"Could not find version in {label}")
        return match.group(1)

    return {
        "pyproject.toml": extract(pyproject, r'^version\s*=\s*"([^"]+)"', "pyproject.toml"),
        "src/velour/metadata.py": extract(meta, r'^VERSION\s*=\s*"([^"]+)"', "src/velour/metadata.py"),
        "desktop/src-tauri/Cargo.toml": extract(cargo, r'^version\s*=\s*"([^"]+)"', "desktop/src-tauri/Cargo.toml"),
        "desktop/src-tauri/tauri.conf.json": str(tauri["version"]),
        "desktop/package.json": str(pkg["version"]),
    }


def apply_version(version: str, root: Path = ROOT, *, dry_run: bool = False) -> list[Path]:
    version = validate_version(version)
    changed: list[Path] = []

    def write(path: Path, content: str) -> None:
        if not dry_run:
            path.write_text(content, encoding="utf-8")
        changed.append(path)

    # 1. pyproject.toml
    pyproject_path = root / "pyproject.toml"
    write(
        pyproject_path,
        _replace_once(
            pyproject_path.read_text(encoding="utf-8"),
            r'^version\s*=\s*"[^"]+"',
            f'version = "{version}"',
            "pyproject.toml",
        ),
    )

    # 2. src/velour/metadata.py
    meta_path = root / "src" / "velour" / "metadata.py"
    write(
        meta_path,
        _replace_once(
            meta_path.read_text(encoding="utf-8"),
            r'^VERSION\s*=\s*"[^"]+"',
            f'VERSION = "{version}"',
            "src/velour/metadata.py",
        ),
    )

    # 3. src/velour/i18n/locales.py (optional if present)
    locales_path = root / "src" / "velour" / "i18n" / "locales.py"
    if locales_path.is_file():
        original = locales_path.read_text(encoding="utf-8")
        updated, count = re.subn(
            r"('version_label'\s*:\s*')v\d+\.\d+\.\d+(')",
            rf"\g<1>v{version}\g<2>",
            original,
        )
        if count:
            write(locales_path, updated)

    # 4. desktop/src-tauri/Cargo.toml
    cargo_path = root / "desktop" / "src-tauri" / "Cargo.toml"
    write(
        cargo_path,
        _replace_once(
            cargo_path.read_text(encoding="utf-8"),
            r'^version\s*=\s*"[^"]+"',
            f'version = "{version}"',
            "desktop/src-tauri/Cargo.toml",
        ),
    )

    # 5. desktop/src-tauri/tauri.conf.json
    tauri_path = root / "desktop" / "src-tauri" / "tauri.conf.json"
    write(
        tauri_path,
        _replace_once(
            tauri_path.read_text(encoding="utf-8"),
            r'^(\s*"version"\s*:\s*)"[^"]+"',
            rf'\1"{version}"',
            "desktop/src-tauri/tauri.conf.json",
        ),
    )

    # 6. desktop/package.json
    pkg_path = root / "desktop" / "package.json"
    write(
        pkg_path,
        _replace_once(
            pkg_path.read_text(encoding="utf-8"),
            r'^(\s*"version"\s*:\s*)"[^"]+"',
            rf'\1"{version}"',
            "desktop/package.json",
        ),
    )

    # 7. desktop/src-tauri/Cargo.lock (optional if present)
    lock_path = root / "desktop" / "src-tauri" / "Cargo.lock"
    if lock_path.is_file():
        original_lock = lock_path.read_text(encoding="utf-8")
        updated_lock, lock_count = re.subn(
            r'(name = "uav-browser-workbench"\r?\nversion = )"[^"]+"',
            rf'\g<1>"{version}"',
            original_lock,
            count=1,
        )
        if lock_count == 1:
            write(lock_path, updated_lock)

    # 8. README.md release table & version examples (optional if present)
    readme_path = root / "README.md"
    if readme_path.is_file():
        original_readme = readme_path.read_text(encoding="utf-8")
        updated_readme = re.sub(
            r"Velour-\d+\.\d+\.\d+-win-x64-(portable\.zip|setup\.exe)",
            rf"Velour-{version}-win-x64-\1",
            original_readme,
        )
        updated_readme = re.sub(
            r"`v\d+\.\d+\.\d+`",
            f"`v{version}`",
            updated_readme,
            count=1,
        )
        if updated_readme != original_readme:
            write(readme_path, updated_readme)

    return changed


def _git(root: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=root, check=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", nargs="?", help="New semantic version, e.g. 1.1.0")
    parser.add_argument("--check", action="store_true", help="Verify all version files match and exit")
    parser.add_argument("--dry-run", action="store_true", help="Show target files without modifying them")
    parser.add_argument("--commit", action="store_true", help="Create a git commit for the version bump")
    parser.add_argument("--tag", action="store_true", help="Create annotated tag velour-vX.Y.Z")
    parser.add_argument("--push", action="store_true", help="Push branch and tag to origin")
    args = parser.parse_args(argv)

    if args.check:
        versions = read_versions(ROOT)
        unique = set(versions.values())
        for name, value in versions.items():
            print(f"{name}: {value}")
        if len(unique) != 1:
            print(f"ERROR: version mismatch across files: {versions}", file=sys.stderr)
            return 1
        print(f"OK: all files aligned at {next(iter(unique))}")
        return 0

    if not args.version:
        parser.error("version is required unless --check is passed")

    version = validate_version(args.version)
    tag = f"velour-v{version}"
    changed = apply_version(version, ROOT, dry_run=args.dry_run)
    prefix = "[dry-run] would update" if args.dry_run else "updated"
    for path in changed:
        print(f"{prefix}: {path.relative_to(ROOT)}")

    if args.dry_run:
        return 0

    versions = read_versions(ROOT)
    assert set(versions.values()) == {version}, f"Post-bump mismatch: {versions}"

    if args.commit:
        _git(ROOT, "add", *[str(p.relative_to(ROOT)) for p in changed])
        _git(ROOT, "commit", "-m", f"chore(release): bump version to {version}")
    if args.tag:
        _git(ROOT, "tag", "-a", tag, "-m", f"Velour v{version}")
    if args.push:
        _git(ROOT, "push", "origin", "HEAD")
        if args.tag:
            _git(ROOT, "push", "origin", tag)
    print(f"Ready: version {version} (release tag: {tag})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
