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

## 🖥️ 界面预览

点击截图查看 2560 × 1440 原图，或[打开演示](https://server.dev-tool.cool/?demo=1)亲自试用。图中仅含演示数据。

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

## 🧭 从监控到排障

| 功能 | 可以做什么 |
| --- | --- |
| 🗺️ 系统健康总览 | 按服务器、云服务商和资源类型查看依赖，旁边同步显示主机负载和各项目流量。每 15 秒刷新，悬停高亮整个项目，点击进入详情。 |
| 🔗 项目架构 | 拖动、缩放架构图，查看域名、CDN、容器和数据库的关系。点节点查资源详情，点 Git 图标直达仓库。 |
| 📊 流量与用量 | 联动查看分项目堆叠柱、折线和排行。面板默认近 24 小时，可选 1 小时至 30 天。累计曲线可切换为分时增量，支持 5、15、30、60 分钟合并。 |
| ☁️ 资源监控 | 查看服务器和 Docker 容器的 CPU、内存、磁盘及网络指标。CDN 详情按需查询服务商，首页用本地历史采样。可用指标和时间范围取决于数据源。 |
| 🧩 自定义组件 | 组合数值卡、趋势图、排行和 Markdown，或用 React JSX、SVG 自绘。可分别调整桌面与手机布局，配置保存在服务端。 |
| 📡 数据接入 | 使用 HTTP、SSH、Docker 和命令采集器，或由业务系统主动上报指标。自定义脚本可接入其他服务商和第三方 API。 |
| 📋 业务任务 | 按任务卡片查看进度、耗时、状态、日志与错误。可按状态筛选，失败时关联告警。 |
| 🔔 告警与通知 | 按项目、阈值和级别配置告警。支持飞书、企业微信、钉钉、Telegram、Bark、Webhook 等，也可以写 JavaScript 对接短信接口。 |
| 🤖 内置与外置 Agent | 全屏对话支持流式回复、命令日志和操作确认。Agent 可维护采集器、看板、规则、通知和项目记忆。外置 Agent 使用独立密钥，可按权限授权和撤销。 |
| 📱 多端使用 | 网页、Windows、macOS 和 Android 支持明暗切换。客户端可调界面缩放，发现新版后可查看说明、下载进度，或取消下载。 |

### 📺 给运维团队分享看板

在「看板 → 新建看板」中，选择单个项目或跨项目组合组件。可加入架构图、服务器状态、近 90 天的服务可用性和业务任务日志。页面每 30 秒刷新，可复制链接或 iframe 嵌入后台，也可以通过自定义域名访问。Agent 能调整单个组件或编写整页布局。

> **分享前请核对内容。** 持有链接的人无需登录。服务器 IP 会打码，开启业务日志后，任务名称、编号、消息和错误对持链接者可见。可以随时更换链接或停用看板。[试用分享页](https://server.dev-tool.cool/status#demo_sample)

### 🧑‍💻 从告警交给开发者处理

在「仓库与工单」关联 Git 仓库和服务器上的源码目录。Agent 可只读检查提交、源码和差异，结合日志生成工单，点击 **复制给 Codex** 即可交给开发者。

> 最近一次任务失败时，线上跑的是哪个版本？请对照告警和源码，列出可能原因、修复建议和验证步骤，生成工单。不要修改生产环境。

开启跟踪后每 5 分钟自动检查 Git 提交变化，无需手动登记。CI 可[上报实际发布结果](./server/internal/app/external-guide.md#仓库与故障交接)，只有确认发布成功的版本才会标记为「最近确认上线」。

## 🚀 快速开始

**已有服务端？** [下载客户端](https://server.dev-tool.cool/clients/)或在「设置 → 客户端更新」检查新版。Android 请使用官网签名 APK，便于在原版本上直接升级。

在使用 **systemd** 的 Linux 服务器上运行[安装脚本](./web/public/install.sh)，自动识别 [15 种 Linux 构建目标](./docs/guide.md#安装服务端)。中国大陆优先下载 [CNB 最新 Release](https://cnb.cool/onmicrosoft/Pilothouse/-/releases)，其他地区优先下载 [GitHub 最新 Release](https://github.com/zkeq/Pilothouse/releases/latest)。私有仓库或下载不可用时使用官网镜像。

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

卸载时选择一种方式，按提示输入 `y` 确认。

| 命令 | 效果 |
| --- | --- |
| `sudo pilothouse uninstall` | 停止并移除 systemd 服务和程序，保留配置、密钥与历史数据 |
| `sudo pilothouse uninstall --purge` | 同时永久删除 Pilothouse 配置、密钥、监控历史、托管证书及 Agent 工作区 |

默认数据目录为 `/var/lib/pilothouse`。普通用户安装请省略 `sudo`，先停止前台进程，默认数据位于 `~/.pilothouse`。自定义数据目录可用 `--data DIR` 指定。卸载不会删除共享的 oh-my-pi 或业务容器。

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
