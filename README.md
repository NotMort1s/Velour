<div align="center">

<img src="docs/assets/hero-banner.svg" alt="Velour · Desktop Media Workbench" width="100%" />

<p>
  <a href="https://github.com/1of3ibuprofen/Velour/releases"><img src="https://img.shields.io/badge/Release-v1.0.0-7c3aed?style=for-the-badge&logo=github" alt="Release v1.0.0" /></a>
  <a href="https://github.com/1of3ibuprofen/Velour/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/1of3ibuprofen/Velour/ci.yml?branch=main&style=for-the-badge&logo=githubactions&label=CI" alt="Velour CI" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Docker-2563eb?style=for-the-badge&logo=windows11" alt="Windows x64 & Docker" />
  <img src="https://img.shields.io/badge/UI-Tauri%20v2%20%2B%20SpaceUI-0ea5e9?style=for-the-badge&logo=tauri" alt="Tauri v2 + SpaceUI" />
  <img src="https://img.shields.io/badge/Core-Python%203.12-10b981?style=for-the-badge&logo=python" alt="Python 3.12" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge" alt="Apache 2.0" /></a>
</p>

<p>
  <strong>面向 Windows 与 Docker 的现代化多站点视频下载、创作者追踪与本机 AI 字幕桌面工作台</strong><br/>
  衍生自 <a href="https://github.com/Alos21750/UAV-Downloader">Alos21750/UAV-Downloader</a> 深度重构 · 现以 <strong>Velour</strong> <code>v1.0.0</code> 全新演进并平滑兼容旧版数据
</p>

<p>
  <a href="https://github.com/1of3ibuprofen/Velour/releases"><strong>下载 Windows 正式版</strong></a> ·
  <a href="#-流畅交互演示">交互演示</a> ·
  <a href="#-核心能力一览">核心能力</a> ·
  <a href="#-安装与无痛升级">安装与迁移</a> ·
  <a href="#-从源码运行与构建">从源码构建</a> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a>
</p>

</div>

---

## ✨ 流畅交互演示

**Velour** 采用全新 **Tauri v2 + React SpaceUI** 桌面工作台，实现 **下载队列 → 可定制发现画廊 → 创作者追踪 → 统一设置 → 深浅主题瞬切** 的一体化高速交互，同时完整保留多线程下载内核与本地数据平滑迁移能力。

<div align="center">
  <img src="docs/assets/velour-walkthrough.gif" alt="Velour 桌面工作台完整交互演示" width="96%" />
  <br/>
  <sub>实机前端录制：实时多任务下载进度 → 多站点发现与悬浮操作卡 → Hanime1 创作者追踪与批量管理 → 设置与深/浅主题切换</sub>
</div>

<br/>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/velour-downloads-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/velour-downloads-light.png" />
    <img src="docs/assets/velour-downloads-dark.png" alt="Velour 下载工作台（随 GitHub 主题自动切换深浅外观）" width="96%" />
  </picture>
  <br/>
  <sub>原生支持深色 / 浅色 / 跟随系统主题（上方预览图会自动适配你当前的 GitHub 深浅主题）</sub>
</div>

---

## 🖼️ 功能视图画廊

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/velour-discovery.png" alt="Velour 可定制发现页与卡片样式" width="100%" /><br/>
      <strong>发现画廊 · 索引加速 · 可定制卡片样式</strong><br/>
      <sub>优先拉取封面与标题，渐进流式补全角标；内置「卡片样式」实时预览与拖拽滑块，支持悬浮标题/按钮与全图海报风</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-tracking.png" alt="Hanime1 创作者追踪" width="100%" /><br/>
      <strong>Hanime1 创作者追踪 · 全选与批量名单管理</strong><br/>
      <sub>作品级创作者识别、别名归并、历史作品回补、全选批量移库/暂停/移除，以及本地目录扫描审核</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/velour-settings.png" alt="Velour 统一设置工作台" width="100%" /><br/>
      <strong>统一设置工作台 · 连接诊断 · 策略分组</strong><br/>
      <sub>集中管理并发线程、磁盘剩余空间保护、系统代理检测、站点会话、本机字幕模型与分入口黑名单策略</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-downloads-light.png" alt="Velour 浅色主题下载工作台" width="100%" /><br/>
      <strong>浅色工作台 · 虚拟化万级历史队列</strong><br/>
      <sub>虚拟滚动流畅承接数千条历史任务，支持状态筛选、原生拖放文件导入、全局暂停/取消与快速任务定位</sub>
    </td>
  </tr>
</table>

---

## 🚀 核心能力一览

### 1. 极速发现画廊与可定制作品卡片
- **先出图文，渐进补角标**：SQLite 查询全面走索引批处理（`works` / `local_matches_url` / `authors_list`），列表秒出封面与标题，首屏封面高优加载，创作者角标后台流式逐卡补全并实时显示进度。
- **自由定制卡片样式与实时预览**：点击「卡片样式」即可拖拽滑块调整卡片尺寸（`160 px – 380 px`）、一键切换 `沉浸悬浮 / 经典工作台 / 紧凑多列` 预设，自由配置作品名称与下载/浏览器按钮「图片下方 / 悬浮在图片上」，默认精简底部创作者按钮（右键作品卡或点击作者角标即可管理名单）。
- **多站点统一入口与跨页全选**：支持 **JableTV、MissAV、SupJav、Hanime1、Huangguo、Pornhub**（站点顺序可自定义保存，Pornhub 范围见 [站点说明](docs/pornhub.md)）；支持跨页扫描筛选结果（最高 50 页 / 4000 项）、上次选择显式恢复、在线标签刷新搜索与详尽的 **连接诊断**（精准区分 Cloudflare 验证、限流、超时、代理、DNS 与 TLS 异常）。

### 2. Hanime1 创作者追踪
- **精准识别与名单保护**：从作品卡右键菜单、作者角标、作品链接或本地视频目录批量识别创作者；已归入名单的作者受归属保护，防止批量操作意外覆盖。
- **全选与批量作者操作**：新作品页支持「全选本页 / 全选全部可下载」；白名单与黑名单均支持「全选 / 取消全选」后批量切换暂停/恢复、批量移库或批量移除；支持作者别名归并、历史作品回补与失败检查单独重试。
- **精细下载与黑名单策略**：独立控制启动检查与「确认后下载 / 静默下载 / 停用订阅」，并可为发现、订阅、手动粘贴、剪贴板监听、文件导入分别配置黑名单拦截规则。

### 3. 高可靠传输、本机 AI 字幕与无人值守
- **稳健下载内核**：多线程 HLS / 直连断点续传、磁盘剩余空间自动暂停保护、低速重排、原生拖放文本/列表/视频、后台可中止分批导入、安全退出落盘确认。
- **本机日语识别与字幕翻译**：内置离线语音识别与多引擎翻译（本地模型 / OpenAI / Anthropic / Gemini / 兼容接口），详见 [AI 字幕文档](docs/ai-subtitles.md)。
- **Watcher 定时追新 & Docker / CLI**：保留独立的 **Velour Watcher** 定时监控工具与 **Docker / CLI**（含可选 Web 队列），详见 [Docker / CLI 文档](docs/docker-cli.md)。

> 💡 **整理推荐**：建议搭配 [VideoCull](https://videocull.app/) 使用，在下载完成后快速预览与整理本地视频，找出重复或画面相似文件。

---

## 🧩 架构概览

```mermaid
flowchart LR
  subgraph Desktop["Velour · Tauri v2 + SpaceUI 桌面端"]
    UI["React + SpaceUI 前端\n(虚拟队列 · 可定制发现 · 追踪 · 设置)"]
    Tauri["Tauri v2 Rust 壳\n(原生文件对话 · 拖放 · 安全退出)"]
    UI <--> Tauri
  end

  subgraph Core["velour-core (Python 3.12)"]
    RPC["JSON-RPC 管道服务"]
    Queue["任务调度 & 断点续传引擎"]
    Sub["SQLite WAL 索引创作者追踪库"]
    ASR["本机 ASR & 字幕翻译管线"]
    Sites["多站点适配器 & 连接诊断"]
    RPC --> Queue
    RPC --> Sub
    RPC --> Sites
    Queue --> ASR
  end

  subgraph Companion["配套运行形态"]
    Watcher["Velour_Watcher.exe\n定时分类追新"]
    Docker["Docker / CLI\n无头批量 & Web 队列"]
  end

  Tauri <-->|"stdin / stdout"| RPC
  Queue --> Data["%APPDATA%\\Velour\n(自动平滑承接旧版 UAV Downloader 数据)"]
  Sub --> Data
  Watcher -.->|"共用核心引擎"| Sites
  Docker -.->|"共用核心引擎"| Queue
```

---

## 📦 安装与无痛升级

前往 **[GitHub Releases](https://github.com/1of3ibuprofen/Velour/releases)** 获取最新 Windows x64 构建：

| 发布文件 | 形态 | 说明 |
| :--- | :--- | :--- |
| `Velour-1.0.0-win-x64-portable.zip` | 便携免安装版 | 解压后包含 `Velour.exe`、`velour-core.exe` 与 `_internal/`（需保持在同一目录），直接运行即可。 |
| `Velour-1.0.0-win-x64-setup.exe` | Windows 安装版 | 标准 NSIS 安装向导，支持开始菜单快捷方式与常规升级。 |
| `Velour_Watcher.exe` / `Velour_Watcher_portable.zip` | 定时追新工具 | 独立运行的定时分类监控下载器，支持间隔或每日定时检查。 |
| `Velour_SHA256SUMS.txt` | 完整性校验 | 核验同一 Release 下所有 Windows 发布文件的 SHA-256 摘要。 |

### 🔄 从旧版 `UAV Downloader` / `UAV_Browser.exe` 平滑迁移

- **全自动只复制迁移（不删原文件）**：首次启动 **Velour** 时，会自动将 `%APPDATA%\UAV Downloader` 中的 `download_queue.csv`、`ui_prefs.json`、站点与翻译凭据、发现页草稿（兼容 `UAV selection draft v1`）以及 SQLite 订阅库 `subscriber.sqlite3`（含 WAL 事务安全备份并自动映射至新路径作用域）平滑迁移至 `%APPDATA%\Velour`，本地字幕模型目录也会自动承接至 `%LOCALAPPDATA%\Velour\subtitle_tools`，历史任务保持完整可操作状态。
- **隔离试跑模式**：如需在不触碰正式数据的情况下测试新功能，可通过命令行传入 `--preview-profile <独立目录>` 启动隔离环境。
- **安全与校验**：Windows 发布文件内含 FFmpeg，下载后可参照 [Windows 安全与校验说明](WINDOWS_SECURITY.md) 核对 SHA-256 校验与 SmartScreen 提示。如果备用包也被检测，请停止运行并报告。版本标签采用 `v1.0.0` 格式，更新器读取本仓库最新正式 Release 并兼容旧版 `fork-vX.Y.Z` 标签。

---

## 🛠️ 从源码运行与构建

需要 **Python 3.12**、**Node.js 20+**、**Rust（MSVC 工具链）** 以及 **FFmpeg**：

```powershell
# 1. 安装 Python 核心与开发依赖
python -m pip install -e ".[dev]"

# 2. 运行自动化回归测试
pytest

# 3. 启动 Velour 桌面端开发模式（或运行独立入口）
cd desktop
npm ci
npm run tauri -- dev
# 也可直接运行 CLI 或 Watcher：
# velour-browser
# velour-watcher
```

如需构建 Windows 发布包（`Velour.exe` + `velour-core.exe` + NSIS 安装程序），可运行 [desktop/build-preview.ps1](desktop/build-preview.ps1)，或直接使用自动化流水线 [Velour CI](.github/workflows/ci.yml) 与 [Velour Release](.github/workflows/release.yml)（推送 `v*` 标签即可自动编译便携版、安装版、Watcher、校验和并发布 GitHub Release；传统构建见 [windows-build](.github/workflows/windows-build.yml)）。Docker / NAS 部署请参阅 [Docker / CLI 文档](docs/docker-cli.md)。

---

## 📄 来源与许可

- 本项目衍生自 [Alos21750/UAV-Downloader](https://github.com/Alos21750/UAV-Downloader)，基于 [Apache License 2.0](LICENSE) 开源发布。
- 第三方组件与开源许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- [English](README.en.md) 与 [日本語](README.ja.md) 保留上游参考文档；Velour 的最新特性、桌面工作台说明与发布信息以本页为准。
