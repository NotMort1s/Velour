# Contributing to Velour

Read [AGENTS.md](AGENTS.md) before starting work. It is the shared project policy for maintainers and agents across sessions.

## Development setup

Use Python 3.12 (CI uses 3.12.10), Node.js 22 and npm. Windows PowerShell setup:

```powershell
git clone --branch dev https://github.com/NotMort1s/Velour.git
Set-Location Velour
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
npm --prefix desktop ci --no-audit --no-fund
npm --prefix desktop run build
npm --prefix desktop run test:downloads
.\.venv\Scripts\python.exe -m pytest tests/ -q --timeout=30
```

The download UI test uses Edge with a simulated queue. Native Windows testing also needs the Rust toolchain, Microsoft C++ build tools, a Windows SDK and the Python sidecar. See [CI](.github/workflows/ci.yml) for the automated checks.

## Changes and acceptance

- Keep development on `dev`. Target `dev` for contributions. Reserve `main` for accepted changes. Preserve shared history and other contributors' work.
- Keep site parsers in `src/velour/sites`, shared logic in `src/velour/core`, React UI in `desktop/src` and the Tauri shell in `desktop/src-tauri`.
- Include reproduction steps, regression tests, actual results and remaining limitations. Preserve CLI compatibility, migrations and recoverable user data. When working on a [tracked issue](docs/known-issues/README.md), update its record and index.
- Keep credentials, cookies, private logs, media, model packs and local notes out of Git.
- Record the candidate commit and obtain user acceptance before promoting `dev` to `main`. Follow [the release rules](AGENTS.md) for authorization and version checks. GitHub Actions builds official Windows artifacts. Pushing a release tag can publish immediately.
