<div align="center">

<img src="docs/assets/hero-banner.svg" alt="Velour · Desktop Media Workbench" width="100%" />

<p>
  <a href="https://github.com/NotMort1s/Velour/releases"><img src="https://img.shields.io/badge/Release-v1.2.2-7c3aed?style=for-the-badge&logo=github" alt="Release v1.2.2" /></a>
  <a href="https://github.com/NotMort1s/Velour/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/NotMort1s/Velour/ci.yml?branch=main&style=for-the-badge&logo=githubactions&label=CI" alt="Velour CI" /></a>
  <a href="https://github.com/NotMort1s/Velour/issues"><img src="https://img.shields.io/badge/Issues-欢迎反馈与建议-ec4899?style=for-the-badge&logo=github" alt="GitHub Issues" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Docker-2563eb?style=for-the-badge&logo=windows11" alt="Windows x64 & Docker" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-f59e0b?style=for-the-badge" alt="Apache 2.0" /></a>
</p>

<p>
  <strong>一站式多站点视频下载与 Hanime1 创作者自动追更桌面客户端</strong><br/>
  支持 <strong>Hanime1 · JableTV · MissAV · SupJav · Huangguo · Pornhub</strong> · 多线程断点续传 · 本机离线 AI 字幕识别与翻译 · 系统托盘后台追更
</p>

<p>
  <a href="https://github.com/NotMort1s/Velour/releases"><strong>⬇️ 下载 Windows 正式版</strong></a> ·
  <a href="#-velour-能做什么">核心亮点</a> ·
  <a href="#-hanime1-创作者追踪深度支持">Hanime1 追更</a> ·
  <a href="#-流畅交互演示">界面演示</a> ·
  <a href="#-安装与无痛升级">安装与迁移</a> ·
  <a href="https://github.com/NotMort1s/Velour/issues"><strong>💬 提交 Issue / 建议</strong></a> ·
  <a href="README.en.md">English</a> ·
  <a href="README.ja.md">日本語</a>
</p>

</div>

---

## 🎯 Velour 能做什么？

**Velour** 是一款专为 Windows 桌面端（及 Docker / NAS）打造的**多站点视频发现、高速下载、Hanime1 创作者追踪与本机 AI 字幕工作台**。相比传统命令行工具或笨重的旧版下载器，它把**浏览挑片 → 创作者追更 → 并发下载 → 字幕生成**整合成一套极速、私密、开箱即用的现代桌面应用：

| 核心场景 | Velour 提供的能力 |
| :--- | :--- |
| **🔥 Hanime1 深度追更与防雷** | 独创**创作者白名单 / 黑名单追踪系统**：支持定时自动查新（30 分钟 – 24 小时）、发现新作品桌面通知、从本地已有视频目录自动反查作者、别名归并、历史作品回补、黑名单自动拦截。 |
| **🎬 6 大站点统一发现与批量下载** | 内置 **Hanime1、JableTV、MissAV、SupJav、Huangguo、Pornhub** 画廊浏览（站点顺序可自定义）；支持自由定制作品卡片大小与悬浮按钮、**跨页全选（最高 50 页 / 4000 项）**、剪贴板自动收集与文件拖放导入。 |
| **⚡ 高可靠多线程断点续传** | 支持 HLS 分片与直连视频多线程并发下载、断点续传、低速自动重排、磁盘剩余空间不足自动暂停保护、安全退出落盘防损坏。 |
| **🗣️ 本机离线 AI 语音识别与字幕翻译** | 下载后可自动调用本机离线日语 ASR 生成 `.ja.srt`，并支持本地模型或 OpenAI / Anthropic / Gemini / 兼容接口翻译中英字幕（详见 [AI 字幕文档](docs/ai-subtitles.md)）。 |
| **🖥️ 现代桌面常驻体验** | 基于 Tauri v2 + React SpaceUI：支持**系统托盘最小化常驻**、防双开单实例唤醒、深/浅/跟随系统主题、5 语界面、配置与名单一键导出/导入备份，以及**应用内 Minisign 验签一键升级**。 |

---

## 🔥 Hanime1 创作者追踪（深度支持）

针对 **Hanime1** 用户日常追更与整理痛点，Velour 做了专项深度增强：

- **自动定时查新 & 后台托盘通知**：可开启「打开应用时自动检查」以及「定时自动检查订阅」（每 30 分钟 / 1h / 3h / 6h / 12h / 24h 可选）；最小化到系统托盘后后台静默巡检，一旦白名单作者发布新作品即弹出右下角通知，点击直达追踪列表。
- **从本地硬盘反向建库**：已有大量旧藏视频？直接指定本地目录扫描，Velour 会自动匹配作品并识别对应创作者，支持「已识别 / 待确认」分栏审核与批量加入白名单或黑名单。
- **精准筛选与全量回补**：支持 Hanime1 在线动态标签刷新与搜索、创作者别名关联归并、历史作品一键回补、新作品/白名单/黑名单全选批量操作（移库、暂停/恢复、移除、单独重试失败检查）。
- **细粒度黑名单拦截策略**：已归入名单的作者受保护防误覆盖；可分别为**发现页单下 / 发现页批量 / 订阅下载 / 手动粘贴 / 文件导入 / 剪贴板 / 重试 / 继续任务**独立设置黑名单拦截，彻底告别误下雷作。

---

## ✨ 流畅交互演示

<div align="center">
  <img src="docs/assets/velour-walkthrough.gif" alt="Velour 桌面工作台完整交互演示" width="96%" />
  <br/>
  <sub>实机录制：实时多任务下载队列 → 多站点发现画廊与可定制悬浮卡片 → Hanime1 创作者追踪与批量管理 → 统一设置与深/浅主题瞬切</sub>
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
      <sub>优先拉取封面与标题，渐进流式补全角标；内置「卡片样式」实时预览与拖拽滑块（160–380 px），支持悬浮标题/按钮与全图海报风</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-tracking.png" alt="Hanime1 创作者追踪" width="100%" /><br/>
      <strong>Hanime1 创作者追踪 · 定时查新与批量名单</strong><br/>
      <sub>作品级创作者识别、别名归并、历史作品回补、全选批量移库/暂停/移除，以及本地目录扫描审核</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/velour-settings.png" alt="Velour 统一设置工作台" width="100%" /><br/>
      <strong>统一设置工作台 · 连接诊断 · 一键备份</strong><br/>
      <sub>集中管理并发线程、磁盘空间保护、系统代理检测、站点会话、本机字幕模型、分入口黑名单与配置导出/导入</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/velour-downloads-light.png" alt="Velour 浅色主题下载工作台" width="100%" /><br/>
      <strong>浅色工作台 · 虚拟化万级历史队列</strong><br/>
      <sub>虚拟滚动流畅承接数千条历史任务，支持状态筛选、原生拖放文件导入、全局暂停/取消与快速任务定位</sub>
    </td>
  </tr>
</table>

---

## 🚀 更多核心细节

- **极速发现画廊与连接诊断**：SQLite 全索引批处理查询，首屏封面优先加载、角标后台渐进补全；内置详尽的 **连接诊断**，精准区分 Cloudflare 验证、站点限流、超时、代理、DNS 与 TLS 异常（Pornhub 范围说明见 [docs/pornhub.md](docs/pornhub.md)）。
- **Docker / CLI 无头部署**：除 Windows 桌面端外，同时提供多架构 Docker 镜像与命令行批量下载（含可选 Web 队列），详见 [Docker / CLI 文档](docs/docker-cli.md)。

> 💡 **整理推荐**：建议搭配 [VideoCull](https://videocull.app/) 使用，在下载完成后快速预览与整理本地视频，找出重复或画面相似文件。

---

## 📦 安装与无痛升级

前往 **[GitHub Releases](https://github.com/NotMort1s/Velour/releases)** 获取最新 Windows x64 构建：

| 发布文件 | 形态 | 说明 |
| :--- | :--- | :--- |
| `Velour-1.2.2-win-x64-setup.exe` | **Windows 安装版（推荐）** | 定制品牌多语言 NSIS 安装向导（支持简/繁/英/日），后续支持**应用内自动检测、Minisign 验签与零点击极速升级**。 |
| `Velour-1.2.2-win-x64-portable.zip` | 便携免安装版 | 解压后包含 `Velour.exe`、`velour-core.exe` 与 `_internal/`（需保持在同一目录），直接运行即可。 |
| `Velour_SHA256SUMS.txt` | 完整性校验 | 核验同一 Release 下所有 Windows 发布文件的 SHA-256 摘要。 |

### 🔄 从旧版 `UAV Downloader` / `UAV_Browser.exe` 平滑迁移

- **全自动只复制迁移（不删原文件）**：首次启动 **Velour** 时，会自动将 `%APPDATA%\UAV Downloader` 中的 `download_queue.csv`、`ui_prefs.json`、站点与翻译凭据、发现页草稿（兼容 `UAV selection draft v1`）以及 SQLite 订阅库 `subscriber.sqlite3`（含 WAL 事务安全备份并自动映射至新路径作用域）平滑迁移至 `%APPDATA%\Velour`，本地字幕模型目录也会自动承接至 `%LOCALAPPDATA%\Velour\subtitle_tools`，历史任务保持完整可操作状态。
- **隔离试跑模式**：如需在不触碰正式数据的情况下测试新功能，可通过命令行传入 `--preview-profile <独立目录>` 启动隔离环境。
- **安全与校验**：Windows 发布文件内含 FFmpeg，下载后可参照 [Windows 安全与校验说明](WINDOWS_SECURITY.md) 核对 SHA-256 校验与 SmartScreen 提示。如果备用包也被检测，请停止运行并报告。版本标签采用 `velour-v1.2.2` 格式，更新器读取本仓库最新正式 Release 并兼容旧版 `spaceui-vX.Y.Z` 标签。

---

## 💬 反馈建议与参与改进

非常欢迎通过 **[GitHub Issues](https://github.com/NotMort1s/Velour/issues)** 提出任何问题或想法，帮助 Velour 越做越好：

- **🐛 Bug 反馈**：遇到界面异常、下载失败、站点改版或代理/Cloudflare 兼容问题，欢迎附上版本号与错误提示提交 Issue。
- **✨ 功能建议**：无论是 Hanime1 追踪体验优化、新站点适配、卡片样式定制还是交互细节改进，都非常欢迎留言讨论。
- **🤝 欢迎 PR**：如果你想直接参与开发，随时 Fork 并提交 Pull Request。

---

## 🧩 架构概览

```mermaid
flowchart LR
  subgraph Desktop["Velour · Tauri v2 + SpaceUI 桌面端"]
    UI["React + SpaceUI 前端\n(虚拟队列 · 可定制发现 · Hanime1 追踪 · 设置)"]
    Tauri["Tauri v2 Rust 壳\n(单实例 · 系统托盘 · 桌面通知 · 验签更新)"]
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
    Docker["Docker / CLI\n无头批量 & Web 队列"]
  end

  Tauri <-->|"stdin / stdout"| RPC
  Queue --> Data["%APPDATA%\\Velour\n(自动平滑承接旧版 UAV Downloader 数据)"]
  Sub --> Data
  Docker -.->|"共用核心引擎"| Queue
```

---

## 🛠️ 从源码运行与构建

需要 **Python 3.12**、**Node.js 20+**、**Rust（MSVC 工具链）** 以及 **FFmpeg**：

```powershell
# 1. 安装 Python 核心与开发依赖
python -m pip install -e ".[dev]"

# 2. 运行自动化回归测试
pytest

# 3. 启动 Velour 桌面端开发模式（或使用无头 CLI）
cd desktop
npm ci
npm run tauri -- dev
# 无头命令行下载：
# velour-cli --help

# 4. 一键同步全仓版本号并触发自动发版（可选 --dry-run / --check）
python scripts/bump_version.py 1.2.2 --commit --tag --push
```

如需构建 Windows 发布包（`Velour.exe` + `velour-core.exe` + NSIS 安装程序），可运行 [desktop/build-preview.ps1](desktop/build-preview.ps1)，或直接使用自动化流水线 [Velour CI](.github/workflows/ci.yml) 与 [Velour Release](.github/workflows/release.yml)（推送 `velour-v*` 标签即可自动编译便携版、安装版、校验和并发布 GitHub Release）。Docker / NAS 部署请参阅 [Docker / CLI 文档](docs/docker-cli.md)。

---

## 📄 来源与许可

- 本项目衍生自 [Alos21750/UAV-Downloader](https://github.com/Alos21750/UAV-Downloader)，基于 [Apache License 2.0](LICENSE) 开源发布。
- 第三方组件与开源许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 同步提供 [English README](README.en.md)；[日本語](README.ja.md) 保留上游参考文档。
