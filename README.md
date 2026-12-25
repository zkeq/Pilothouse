<h1 align="center">
  <img src="./docs/pilothouse.svg" width="100%" alt="Pilothouse" />
</h1>

<p align="center">
  <strong>简体中文</strong> · <a href="./README.en.md">English</a>
</p>

<p align="center">
  <strong>自托管的 AI 运维看板，按项目查看服务状态、流量和告警。</strong><br />
  把前端、CDN、后端和数据库画在一张图上。出了问题，直接问 Agent。
</p>

<p align="center">
  <a href="./server/go.mod"><img alt="Go 1.26" src="https://img.shields.io/badge/Go-1.26-007d9c?logo=go&amp;logoColor=white" /></a>
  <a href="./web/package.json"><img alt="React 18" src="https://img.shields.io/badge/React-18-16759b?logo=react&amp;logoColor=white" /></a>
  <a href="./web/src"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&amp;logoColor=white" /></a>
  <a href="./web/public/install.sh"><img alt="Linux · 15 builds" src="https://img.shields.io/badge/Linux-15%20builds-3c4553?logo=linux&amp;logoColor=white" /></a>
  <a href="https://github.com/zkeq/Pilothouse"><img alt="GitHub · zkeq/Pilothouse" src="https://img.shields.io/badge/GitHub-zkeq%2FPilothouse-b46c29?logo=github" /></a>
  <a href="https://cnb.cool/onmicrosoft/Pilothouse"><img alt="CNB · onmicrosoft/Pilothouse" src="https://img.shields.io/badge/CNB-onmicrosoft%2FPilothouse-2766bd" /></a>
  <a href="./LICENSE"><img alt="许可证 · AGPL-3.0-only" src="https://img.shields.io/badge/License-AGPL--3.0--only-397657" /></a>
  <a href="https://awesomemygo.dev/apps/pilothouse"><img src="https://awesomemygo.dev/badge.svg" width="143" height="20" alt="Listed on Awesome MyGo" /></a>
</p>

<p align="center">
  <a href="https://server.dev-tool.cool/?demo=1"><strong>在线体验</strong></a>　·　
  <a href="https://server.dev-tool.cool/clients/">下载客户端</a>　·　
  <a href="./docs/guide.md">使用指南</a>　·　
  <a href="./server/internal/app/external-guide.md">Agent 手册</a>
</p>

<p align="center">
  <strong>📥 直接下载</strong>　<a href="https://server.dev-tool.cool/clients/pilothouse-windows-x64.exe">Windows x64 · EXE</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-macos-universal.dmg">macOS 通用版 · DMG</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-android.apk">Android · APK</a>　·　
  <a href="https://testflight.apple.com/join/T81B5MzK">iOS · TestFlight</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/overview-dark.png" />
  <img alt="Pilothouse 总控台 · 各项目的流量、健康状态和告警" src="./docs/screenshots/overview.png" width="100%" />
</picture>

<details>
<summary><strong>查看全部 9 张截图</strong> · 2560 × 1440 · 演示数据</summary>

<table>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/overview.png"><img src="./docs/screenshots/overview.png" alt="首页 · 亮色" width="100%" /></a><br /><strong>首页 · 亮色</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/overview-dark.png"><img src="./docs/screenshots/overview-dark.png" alt="首页 · 暗色" width="100%" /></a><br /><strong>首页 · 暗色</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/project.png"><img src="./docs/screenshots/project.png" alt="项目架构" width="100%" /></a><br /><strong>项目架构</strong></td>
  </tr>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/resource.png"><img src="./docs/screenshots/resource.png" alt="前端资源详情" width="100%" /></a><br /><strong>前端资源详情</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/cdn.png"><img src="./docs/screenshots/cdn.png" alt="CDN 用量详情" width="100%" /></a><br /><strong>CDN 用量详情</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/servers.png"><img src="./docs/screenshots/servers.png" alt="服务器列表" width="100%" /></a><br /><strong>服务器列表</strong></td>
  </tr>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/host.png"><img src="./docs/screenshots/host.png" alt="服务器资源监控" width="100%" /></a><br /><strong>服务器资源监控</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/status.png"><img src="./docs/screenshots/status.png" alt="运维分享看板" width="100%" /></a><br /><strong>运维分享看板</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/ticket.png"><img src="./docs/screenshots/ticket.png" alt="故障工单" width="100%" /></a><br /><strong>故障工单</strong></td>
  </tr>
</table>

</details>

## 🧭 一个面板，管理所有项目

🗺️ **全局监控**　从主机定位受影响的项目，沿[架构图](./docs/screenshots/project.png)查到具体容器。

📱 **手机排障**　让 Agent 核对日志和部署版本，生成 [Codex 工单](./docs/screenshots/ticket.png)。

🧩 **定制看板**　说出你想看的指标，让 Agent 写采集器、画图、生成[分享页](https://server.dev-tool.cool/status#demo_sample)。

<details>
<summary><strong>查看全部 21 项功能</strong> · 监控 · 采集 · 看板 · 告警 · Agent</summary>

### 📊 总控台与全局架构

- 📊 **首页总控台**　集中查看项目健康度、任务成功率和未处理告警，可优先显示异常项目。
- 📈 **流量趋势**　堆叠柱、折线和排行联动，分时增量可按 5、15、30 或 60 分钟查看。
- 🌐 **系统健康总览**　把所有项目、服务器和云资源画在一张图上，每 15 秒刷新。
- 🔗 **项目联动**　悬停域名即可高亮整个项目的依赖，点击进入项目详情。

### 🗺️ 项目、服务器与云资源

- 🗺️ **项目架构图**　拖动、缩放查看资源关系，点节点看监控，点 Git 图标进仓库。
- 🖥️ **服务器看板**　查看每台机器承载的项目，追踪 CPU、内存、磁盘和网络用量。
- 🐳 **Docker 监控**　用 `api-*` 匹配容器，发版后容器名换了后缀也能持续跟踪。
- ☁️ **CDN 用量**　按域名查看 EdgeOne、多吉云的流量、带宽和请求数。
- 📋 **业务任务与日志**　按状态筛选任务，在卡片中查看进度、耗时、日志和错误。

### 🧩 数据采集、自定义组件与分享

- 📡 **数据采集**　支持 HTTP、SSH、Docker、命令脚本和业务主动上报，可用脚本接入第三方 API。
- 🧩 **自定义组件**　用 React JSX、SVG 或 Markdown 写卡片，手机和电脑分别排版。
- 📺 **分享看板**　跨项目挑选组件，生成免登录状态页，也能嵌入管理后台。
- 🔐 **分享范围**　服务器 IP 自动打码，业务日志按需展示，分享链接可更换或停用。

### 🔔 告警、通知与运维保护

- 🚨 **告警规则**　按项目设置阈值和级别，定时采集失败先重试，业务任务失败即时告警。
- 📲 **可编程通知**　支持飞书、企微、钉钉、Telegram、Bark 和 Webhook，也能写 JavaScript 接入短信。
- 🛡️ **项目记忆与运维保护**　保存部署方式和排查经验，任务运行时可禁止重启。

### 🤖 Agent、Git 与故障工单

- 🤖 **内置 Agent**　用 DeepSeek 等模型排障，在手机上全屏查看流式回复、命令输出和审批请求。
- 🔌 **外置 Agent**　为 Codex 等工具签发可撤销的独立密钥，分别授权看板编辑和服务器运维。
- 🌿 **Git 版本追踪**　跟踪分支提交，结合 CI 上报记录核对线上实际版本。
- 🎫 **故障工单**　将日志、代码差异和修复建议整理成工单，一键复制给 Codex。
- 📱 **多端使用**　支持 Web、Windows、macOS、Android、iPhone 和 iPad，可切换明暗主题。

</details>

## 🚀 快速开始

在使用 **systemd** 的 Linux 服务器上运行[安装脚本](./web/public/install.sh)，自动识别[架构和出口地区](./docs/guide.md#安装服务端)。中国大陆优先使用 [CNB](https://cnb.cool/onmicrosoft/Pilothouse/-/releases) 和 npmmirror，其他地区优先使用 [GitHub](https://github.com/zkeq/Pilothouse/releases/latest) 和默认依赖源。服务端安装包下载不可用时回退到官网镜像。

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
```

1. **连接服务端**　点击终端输出的**一次性链接**，直接进入内置看板。链接 10 分钟内有效。运行 `sudo pilothouse info` 可生成新链接。[桌面和 Android 客户端](https://server.dev-tool.cool/clients/)可继续使用 `ph1:` 连接码。
2. **配置模型**　在「设置」中填写接口地址和 API Key，获取可用模型。支持 OpenAI Chat Completions、Responses、Anthropic Messages 和 Gemini。
3. **接入项目**　打开 Agent，描述你的域名和服务。需要监控主机时，通过「服务器」表单填写 SSH 凭据。

> [!IMPORTANT]
> 默认 HTTP 仅适合可信内网或 VPN。公网部署请[启用 HTTPS](./docs/guide.md#安装服务端)。直达链接和连接码都能授予管理员权限，请勿分享。
> 新安装使用 oh-my-pi 时默认自动执行命令，可修改本机及已连接服务器的配置。如需逐条确认，请在「设置 → Agent 引擎 → 命令审批」中切换。

### 服务端命令

```bash
pilothouse --help                # 列出全部命令
pilothouse help setup            # 查看安装选项
pilothouse uninstall --help      # 查看卸载选项，不会执行卸载
sudo pilothouse upgrade          # 升级服务端，保留数据
```

## 🛠️ 本地开发

使用 Node.js 22 启动网页端。打开 [本地网页](http://localhost:5173/?demo=1) 即可体验演示数据。

```bash
git clone https://github.com/zkeq/Pilothouse.git
cd Pilothouse/web
npm ci
npm run dev
```

要连接真实服务，在仓库根目录另开终端，使用 Go 1.26.2 或更高版本运行服务端。

```bash
cd server
go run ./cmd/pilothouse serve --listen 127.0.0.1:8848
```

在同一目录另开终端执行 `go run ./cmd/pilothouse info` 获取连接码。详见[客户端构建](./clients/README.md)和[发布脚本](./scripts/build-release.sh)。

欢迎通过 [Issues](https://github.com/zkeq/Pilothouse/issues) 反馈问题，也欢迎提交采集器、看板组件和文档改进。

## ⚖️ 许可证

Pilothouse 采用 [GNU Affero 通用公共许可证第 3 版](./LICENSE)（`AGPL-3.0-only`），允许商业使用。

分发修改版时，须按同一许可证授权，并按条款向接收者提供对应源码。如果修改后通过网络提供服务，须在显著位置向所有与该版本远程交互的用户提供免费获取对应源码的入口。

如需在其他授权条款下进行闭源二次开发，请联系 [Zkeq](https://github.com/zkeq) 洽谈商业授权。第三方组件遵循各自的许可证。
