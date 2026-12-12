<div align="center">

<img src="docs/assets/hero-banner.svg" alt="UAV Downloader · SpaceUI Desktop Workbench" width="100%" />

<p>
  <a href="https://github.com/1of3ibuprofen/UAV-Downloader/releases"><img src="https://img.shields.io/badge/Release-v1.0.0-7c3aed?style=for-the-badge&logo=github" alt="Release v1.0.0" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Docker-2563eb?style=for-the-badge&logo=windows11" alt="Windows x64 & Docker" />
  <img src="https://img.shields.io/badge/UI-Tauri%20v2%20%2B%20SpaceUI-0ea5e9?style=for-the-badge&logo=tauri" alt="Tauri v2 + SpaceUI" />
  <img src="https://img.shields.io/badge/Core-Python%203.12-10b981?style=for-the-badge&logo=python" alt="Python 3.12" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge" alt="Apache 2.0" /></a>
</p>

<p>
  <strong>面向 Windows 与 Docker 的新一代多站点视频下载、创作者追踪与本机 AI 字幕桌面工作台</strong><br/>
  基于 <a href="https://github.com/Alos21750/UAV-Downloader">Alos21750/UAV-Downloader</a> 深度定制重构 · 从 <code>v1.0.0</code> 起独立演进
</p>

<p>
  <a href="https://github.com/1of3ibuprofen/UAV-Downloader/releases"><strong>下载 Windows 正式版</strong></a> ·
  <a href="#-流畅交互演示">交互演示</a> ·
  <a href="#-核心能力一览">核心能力</a> ·
  <a href="#-安装与无痛升级">安装与升级</a> ·
  <a href="#-从源码运行与构建">从源码构建</a> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a>
</p>

</div>

---

## ✨ 流畅交互演示

全新 **SpaceUI 桌面工作台**（Tauri v2 + React + `@spacedrive/primitives`）取代传统窗体，实现 **下载队列 → 多站点发现 → 创作者追踪 → 统一设置 → 深浅主题切换** 的一体化高速交互，同时完整保留原有下载核心、本地数据库与历史记录兼容。

<div align="center">
  <img src="docs/assets/spaceui-walkthrough.gif" alt="UAV Browser SpaceUI 完整交互演示" width="96%" />
  <br/>
  <sub>实机前端录制：实时多任务下载进度 → 多站点发现与筛选多选 → Hanime1 创作者追踪 → 统一设置与深/浅主题瞬切</sub>
</div>

<br/>

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/spaceui-downloads-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/spaceui-downloads-light.png" />
    <img src="docs/assets/spaceui-downloads-dark.png" alt="UAV Browser 下载工作台（随 GitHub 主题自动切换深浅外观）" width="96%" />
  </picture>
  <br/>
  <sub>支持深色 / 浅色 / 跟随系统主题（上方预览图会自动适配你当前的 GitHub 深浅主题）</sub>
</div>

---

## 🖼️ 功能视图画廊

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/spaceui-discovery.png" alt="多站点发现页与筛选" width="100%" /><br/>
      <strong>多站点发现 · 跨页全选 · 状态角标</strong><br/>
      <sub>实时标出「下载中 / 下载过 / 白名单 / 黑名单」，支持在线标签搜索与跨页扫描（最高 50 页 / 4000 项）</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/spaceui-tracking.png" alt="Hanime1 创作者追踪" width="100%" /><br/>
      <strong>Hanime1 创作者追踪 · 白黑名单管理</strong><br/>
      <sub>作品级创作者识别、别名归并、历史作品回补、本地目录扫描与未确认作品独立审核</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/spaceui-settings.png" alt="统一设置工作台" width="100%" /><br/>
      <strong>统一设置工作台 · 连接诊断 · 策略分组</strong><br/>
      <sub>集中配置下载并发、磁盘空间保护、代理与站点会话、字幕模型及各入口独立黑名单拦截策略</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/spaceui-downloads-light.png" alt="浅色主题下载工作台" width="100%" /><br/>
      <strong>浅色工作台 · 虚拟化万级历史队列</strong><br/>
      <sub>虚拟滚动轻松承接数千条历史任务，支持状态筛选、拖放文件导入、全局暂停/取消与任务定位</sub>
    </td>
  </tr>
</table>

---

## 🚀 核心能力一览

### 1. Hanime1 创作者追踪
- **精准识别与名单保护**：从作品卡片右键菜单、作品链接或本地已下载视频批量识别创作者；已归入白名单或黑名单的作者受到归属保护，防止批量操作意外覆盖。
- **白/黑名单与别名合并**：支持白名单、黑名单与已有作者别名混合处理；发现页与作品卡可直接右键移出名单，已扫描的本地成品自动去重跳过。
- **基线建立与新作品同步**：支持单作者检查、全量并发检查、失败项单独重试与历史作品回补；结果清晰区分新作品、已有任务与已忽略项，并支持一键定位到关联下载任务。
- **灵活下载与拦截策略**：可独立开关启动时检查，按需选择「确认后下载 / 静默下载 / 停用订阅下载」，并为浏览、订阅、链接粘贴、剪贴板监听、文件导入分别配置黑名单拦截规则。

### 2. 多站点发现、批量选择与拖放导入
- **多站点统一入口**：支持 **JableTV、MissAV、SupJav、Hanime1、Huangguo、Pornhub**（站点顺序可自定义保存，Pornhub 范围见 [站点说明](docs/pornhub.md)）。
- **跨页全选与草稿恢复**：发现页支持跨页扫描筛选结果（最多 50 页、单批上限 4000 项）、去重与随时中止；上次未提交的选择会安全保留，支持一键恢复或丢弃，暂时失效的地址也不会被静默清空。
- **动态筛选与连接诊断**：Hanime1 筛选支持后台刷新在线标签、标签搜索与离线选项兜底；遇到加载异常时提供详尽的 **连接诊断**，准确区分 Cloudflare 验证、限流、超时、代理、DNS 与 TLS 故障。
- **原生拖放与后台导入**：直接拖入链接文本、TXT/CSV/JSON 列表文件或本地视频即可触发混合预览；列表文件走可中止的后台分批导入，失败链接支持单独重试且保留未处理项。

### 3. 高可靠下载引擎与本机 AI 字幕
- **稳健传输控制**：多线程分片与直连断点续传、磁盘剩余空间不足自动保护、低速重排、任务移除二次确认、全局暂停/恢复调度与退出前安全落盘确认。
- **本机日语识别与字幕翻译**：内置离线语音识别与多服务翻译流水线（本地模型 / OpenAI / Anthropic / Gemini / 兼容接口），详见 [AI 字幕文档](docs/ai-subtitles.md)。
- **无人值守与无头运行**：保留独立的 **UAV Watcher** 定时追新客户端与 **Docker / CLI**（含可选 Web 队列），详见 [Docker / CLI 文档](docs/docker-cli.md)。

> 💡 **整理推荐**：建议搭配 [VideoCull](https://videocull.app/) 使用，在下载完成后快速预览与筛选本地视频，高效找出重复或画面相似文件。

---

## 🧩 架构概览

```mermaid
flowchart LR
  subgraph Desktop["UAV Browser · SpaceUI 桌面端"]
    UI["React + SpaceUI 前端\n(虚拟队列 · 发现 · 追踪 · 设置)"]
    Tauri["Tauri v2 Rust 壳\n(原生文件对话 · 拖放 · 安全退出)"]
    UI <--> Tauri
  end

  subgraph Core["uav-workbench-core (Python 3.12)"]
    RPC["JSON-RPC 管道服务"]
    Queue["任务调度 & 断点续传引擎"]
    Sub["SQLite WAL 创作者追踪库"]
    ASR["本机 ASR & 字幕翻译管线"]
    Sites["多站点适配器 & 连接诊断"]
    RPC --> Queue
    RPC --> Sub
    RPC --> Sites
    Queue --> ASR
  end

  subgraph Companion["配套运行形态"]
    Watcher["UAV_Watcher.exe\n定时分类追新"]
    Docker["Docker / CLI\n无头批量 & Web 队列"]
  end

  Tauri <-->|"stdin / stdout"| RPC
  Queue --> Data["%APPDATA%\\UAV Downloader\n(队列 · 设置 · 凭据 · 订阅库)"]
  Sub --> Data
  Watcher -.->|"共用核心引擎"| Sites
  Docker -.->|"共用核心引擎"| Queue
```

---

## 📦 安装与无痛升级

前往 **[GitHub Releases](https://github.com/1of3ibuprofen/UAV-Downloader/releases)** 获取最新 Windows x64 构建：

| 发布文件 | 形态 | 说明 |
| :--- | :--- | :--- |
| `UAV-Browser-1.0.0-win-x64-portable.zip` | 便携免安装版 | 解压后包含 `UAV_Browser.exe`、`uav-workbench-core.exe` 与 `_internal/`（需保持在同一目录），直接运行即可。 |
| `UAV-Browser-1.0.0-win-x64-setup.exe` | Windows 安装版 | 标准 NSIS 安装向导，支持开始菜单快捷方式与常规升级。 |
| `UAV_Watcher.exe` / `UAV_Watcher_portable.zip` | 定时追新工具 | 独立运行的定时分类监控下载器，支持间隔或每日定时检查。 |
| `UAV_SHA256SUMS.txt` | 完整性校验 | 核验同一 Release 下所有 Windows 发布文件的 SHA-256 摘要。 |

### 🔄 从旧版 Qt `UAV_Browser.exe` 无缝接替

- **数据目录 100% 沿用**：正式版 SpaceUI 默认直接读写系统标准数据目录 `%APPDATA%\UAV Downloader` 与本地字幕目录 `%LOCALAPPDATA%\UAV Downloader\subtitle_tools`，自动承接原有 `download_queue.csv`、设置项、站点凭据、订阅库 `subscriber.sqlite3` 及旧版发现草稿（`download_queue.csv.selection.csv`），且全部历史记录保持可操作状态。
- **建议升级步骤**：
  1. 关闭正在运行的旧版程序，备份原 `UAV_Browser.exe` 以及 `%APPDATA%\UAV Downloader`。
  2. 解压便携版 ZIP，将 `UAV_Browser.exe`、`uav-workbench-core.exe` 与 `_internal/` 一起放入原程序目录（或直接运行安装版）。
  3. 启动后即可在「设置 → 数据目录」确认当前已直接接管原有正式数据目录。
- **隔离试跑模式**：如需在不触碰正式数据的情况下测试新功能，可通过命令行传入 `--preview-profile <独立目录>` 启动隔离环境。
- **安全与校验**：Windows 发布文件内含 FFmpeg，下载后可参照 [Windows 安全与校验说明](WINDOWS_SECURITY.md) 核对 SHA-256 校验与 SmartScreen 提示。如果备用包也被检测，请停止运行并报告。版本标签采用 `v1.0.0` 格式，更新器读取本仓库最新正式 Release 并兼容旧版 `fork-vX.Y.Z` 标签。

---

## 🛠️ 从源码运行与构建

需要 **Python 3.12**、**Node.js 20+**、**Rust（MSVC 工具链）** 以及 **FFmpeg**（用于音视频封装与字幕处理）：

```powershell
# 1. 安装 Python 核心与开发依赖
python -m pip install -e ".[dev]"

# 2. 运行自动化回归测试
pytest

# 3. 启动 SpaceUI 桌面端开发预览（或运行独立工具）
cd desktop
npm ci
npm run tauri -- dev
# 也可直接运行旧版入口或 Watcher：
# uav-browser
# uav-watcher
```

如需构建 Windows 发布包（`UAV_Browser.exe` + `uav-workbench-core.exe` + NSIS 安装程序），可运行 [desktop/build-preview.ps1](desktop/build-preview.ps1) 或参考 [Windows 构建工作流](.github/workflows/windows-build.yml)。Docker / NAS 部署请参阅 [Docker / CLI 文档](docs/docker-cli.md)。

---

## 📄 来源与许可

- 本项目衍生自 [Alos21750/UAV-Downloader](https://github.com/Alos21750/UAV-Downloader)，基于 [Apache License 2.0](LICENSE) 开源发布。
- 第三方组件与开源许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- [English](README.en.md) 与 [日本語](README.ja.md) 保留上游参考文档；本 fork 的最新特性、SpaceUI 说明与发布信息以本页为准。
