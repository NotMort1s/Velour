<div align="center">

<img src="docs/assets/hero-banner.svg" alt="Velour · Desktop Media Workbench" width="100%" />

<p>
  <a href="https://github.com/NotMort1s/Velour/releases"><img src="https://img.shields.io/badge/Release-v1.1.1-7c3aed?style=for-the-badge&logo=github" alt="Release v1.1.1" /></a>
  <a href="https://github.com/NotMort1s/Velour/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/NotMort1s/Velour/ci.yml?branch=main&style=for-the-badge&logo=githubactions&label=CI" alt="Velour CI" /></a>
  <a href="https://github.com/NotMort1s/Velour/issues"><img src="https://img.shields.io/badge/Issues-Feedback%20%26%20Ideas-ec4899?style=for-the-badge&logo=github" alt="GitHub Issues" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Docker-2563eb?style=for-the-badge&logo=windows11" alt="Windows x64 & Docker" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge&logo=apache" alt="Apache 2.0" /></a>
</p>

<p>
  <strong>All-in-One Multi-Site Video Downloader & Hanime1 Creator Auto-Tracker for Windows and Docker</strong><br/>
  Supports <strong>Hanime1 · JableTV · MissAV · SupJav · Huangguo · Pornhub</strong> · Multi-threaded Resume · Local Offline AI Subtitles · System Tray Background Tracking
</p>

<p>
  <a href="https://github.com/NotMort1s/Velour/releases"><strong>⬇️ Download Windows Release</strong></a> ·
  <a href="#-what-velour-does">Highlights</a> ·
  <a href="#-hanime1-creator-tracking-deep-integration">Hanime1 Tracking</a> ·
  <a href="#-interactive-walkthrough">Walkthrough</a> ·
  <a href="#-installation--seamless-migration">Install & Migrate</a> ·
  <a href="https://github.com/NotMort1s/Velour/issues"><strong>💬 Open an Issue</strong></a> ·
  <strong>English</strong> ·
  <a href="README.md">简体中文</a> ·
  <a href="README.md">繁體中文</a> ·
  <a href="README.ja.md">日本語</a>
</p>

</div>

---

## 🎯 What Velour Does

**Velour** is a modern **Tauri v2 + React SpaceUI + Python** desktop workbench (plus headless Docker / CLI) designed for **multi-site video discovery, fast multi-threaded downloading, Hanime1 creator auto-tracking, and local-first AI subtitle generation**:

| Core Workflow | What Velour Delivers |
| :--- | :--- |
| **🔥 Deep Hanime1 Creator Tracking** | Built-in **creator allowlist / blocklist** with scheduled auto-check (30 min – 24 h), system-tray desktop alerts for new releases, local-folder creator identification, alias merging, historical backfill, and per-entry blocklist protection. |
| **🎬 6-Site Unified Discovery & Batch Queue** | Browse **Hanime1, JableTV, MissAV, SupJav, Huangguo, and Pornhub** in one customizable gallery (custom site order, continuous card-size slider `160–380 px`, floating overlay actions, cross-page select-all up to 50 pages / 4,000 items, clipboard capture & native drag-and-drop). |
| **⚡ Reliable Multi-Threaded Resume** | Concurrent HLS segment & direct-HTTP downloads with resume support, slow-download automatic requeue, minimum free disk-space guard, and safe shutdown persistence. |
| **🗣️ Local-First Offline AI Subtitles** | Automatic offline Japanese speech recognition (`.ja.srt`) and multi-engine translation to `.en.srt` / `.zh-TW.srt` (local model or OpenAI / Anthropic / Gemini / compatible APIs; see [AI Subtitles Guide](docs/ai-subtitles.md)). |
| **🖥️ Modern Native Desktop Experience** | Minimize to **system tray** on close, single-instance window wake-up, dark/light/system theme, 5-language UI, one-click settings & creator-list JSON backup/restore, and **signed in-app zero-click updates**. |

---

## 🔥 Hanime1 Creator Tracking (Deep Integration)

Velour includes dedicated tooling built around daily **Hanime1** tracking and library curation:

- **Scheduled Auto-Check & Tray Alerts**: Enable check-on-startup and periodic background checks (every 30m / 1h / 3h / 6h / 12h / 24h). Minimize Velour to the Windows system tray and receive instant desktop notifications whenever allowlisted creators publish new works—click to jump straight to Tracking.
- **Reverse-Identify Creators from Local Folders**: Already have a local video archive? Point Velour at your folder to automatically match titles, identify creators, separate confirmed vs. pending reviews, and batch-add them to your allowlist or blocklist.
- **Dynamic Tags, Aliases & Backfill**: Refresh and search live Hanime1 tags, merge creator aliases, backfill historical works, and select-all across New Works / Allowlist / Blocklist for batch move, pause/resume, removal, or failed-check retries.
- **Granular Blocklist Policies**: Existing list memberships are protected from accidental overwrites, and blocklist enforcement can be configured independently for single/batch discovery, subscriptions, pasted links, file imports, clipboard capture, retries, and resumes.

---

## ✨ Interactive Walkthrough

<div align="center">
  <img src="docs/assets/velour-walkthrough.gif" alt="Velour Desktop Workbench Walkthrough" width="96%" />
  <br/>
  <sub>Live UI recording: Real-time download queue → Customizable multi-site discovery → Hanime1 creator tracking → Unified settings & instant theme switching</sub>
</div>

<br/>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/velour-downloads-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/velour-downloads-light.png" />
    <img src="docs/assets/velour-downloads-dark.png" alt="Velour Downloads Workbench" width="96%" />
  </picture>
  <br/>
  <sub>Native Dark / Light / System themes (automatically matches your GitHub theme)</sub>
</div>

---

## 🖼️ Feature Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/velour-discovery.png" alt="Customizable Discovery Gallery" width="100%" /><br/>
      <strong>Indexed Discovery Gallery & Card Studio</strong><br/>
      <sub>Covers and titles render first while creator badges stream progressively; live preview card studio with 160–380 px slider and floating overlay actions</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-tracking.png" alt="Hanime1 Creator Tracking" width="100%" /><br/>
      <strong>Hanime1 Creator Tracking & Batch Lists</strong><br/>
      <sub>Scheduled auto-checks, alias merging, historical backfill, select-all batch actions, and local directory creator scanning</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/velour-settings.png" alt="Unified Settings & Diagnostics" width="100%" /><br/>
      <strong>Unified Settings, Diagnostics & Backup</strong><br/>
      <sub>Concurrency, disk-space guard, Windows proxy detection, connection diagnostics, subtitle engines, and JSON backup export/import</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-downloads-light.png" alt="Virtualized Download Queue" width="100%" /><br/>
      <strong>Virtualized Queue for Thousands of Tasks</strong><br/>
      <sub>Smooth virtualized history table, status filtering, native file/link drag-and-drop, global pause/cancel, and quick task locator</sub>
    </td>
  </tr>
</table>

---

## 📦 Installation & Seamless Migration

Download the latest Windows x64 release from **[GitHub Releases](https://github.com/NotMort1s/Velour/releases)**:

| Release Asset | Format | Description |
| :--- | :--- | :--- |
| `Velour-1.1.1-win-x64-setup.exe` | **Windows Installer (Recommended)** | Branded multi-language NSIS installer (EN / 简体中文 / 繁體中文 / 日本語) with **in-app Minisign-verified zero-click updates**. |
| `Velour-1.1.1-win-x64-portable.zip` | Portable ZIP | Extract and run `Velour.exe` (keep `velour-core.exe` and `_internal/` in the same folder). |
| `Velour_SHA256SUMS.txt` | Integrity Checksums | SHA-256 digests for verifying all Windows release assets. |

- **Automatic Copy-Only Migration from Legacy `UAV Downloader` (`UAV_Browser.exe`)**: On first launch, Velour automatically copies your existing `download_queue.csv`, `ui_prefs.json`, credentials, discovery drafts, and SQLite `subscriber.sqlite3` from `%APPDATA%\UAV Downloader` into `%APPDATA%\Velour` without modifying or deleting the original files.
- **Docker / CLI**: Headless multi-arch container image `ghcr.io/notmort1s/velour:latest` and CLI usage are documented in [docs/docker-cli.md](docs/docker-cli.md) (Pornhub scope in [docs/pornhub.md](docs/pornhub.md)).
- **Security & Verification**: Windows builds bundle FFmpeg and are unsigned; see [WINDOWS_SECURITY.md](WINDOWS_SECURITY.md) for SHA-256 and GitHub attestation verification—stop and report it if the fallback is also detected.

---

## 💬 Feedback & Contributions (Issues Welcome!)

We warmly welcome bug reports, site-adapter updates, and feature requests via **[GitHub Issues](https://github.com/NotMort1s/Velour/issues)**:

- **🐛 Bug Reports**: Share your Velour version, steps to reproduce, and any error message or connection diagnostic.
- **✨ Feature Requests**: Ideas for Hanime1 tracking, new sites, card layouts, or desktop UX improvements are always welcome.
- **🤝 Pull Requests**: Feel free to fork and submit PRs!

---

## 🛠️ Build from Source

Requires **Python 3.12**, **Node.js 20+**, **Rust (MSVC)**, and **FFmpeg**:

```powershell
python -m pip install -e ".[dev]"
pytest
cd desktop && npm ci && npm run tauri -- dev
```

Release version bumping & automated GitHub Release publishing:

```powershell
python scripts/bump_version.py 1.1.1 --commit --tag --push
```

---

## 📄 Credits & License

- Derived from [Alos21750/UAV-Downloader](https://github.com/Alos21750/UAV-Downloader) under the [Apache License 2.0](LICENSE).
- Third-party component licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Companion recommendation: [VideoCull](https://videocull.app/) for fast post-download video preview and duplicate cleanup.
