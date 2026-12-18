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
</p>

<p align="center">
  <a href="https://server.dev-tool.cool/?demo=1"><strong>在线体验</strong></a>　·　
  <a href="https://server.dev-tool.cool/clients/">下载客户端</a>　·　
  <a href="./docs/guide.md">使用指南</a>　·　
  <a href="./server/internal/app/external-guide.md">Agent 手册</a>
</p>

<p align="center">
  <strong>📥 直接下载</strong>　<a href="https://server.dev-tool.cool/clients/pilothouse-windows-x64.exe">Windows x64 · EXE</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-macos-universal.zip">macOS 通用版 · ZIP</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-android.apk">Android · APK</a>
</p>

## 🧭 一个项目，一张图

从系统健康总览到单个容器，都能按项目查看。接入新服务时，直接告诉 Agent 你想监控什么。

> 给「小店」加上前端域名和订单 API，标出 API 依赖的 PostgreSQL。对比前后端的流量和请求数，接口连续两次检查失败就通知我。

| 功能 | 你可以做什么 |
| --- | --- |
| 🗺️ 系统健康总览 | 按服务器和服务商归组，每 15 秒刷新。悬停高亮整个项目，点击进入详情。 |
| 📈 自定义看板 | 用内置图表、排行和 Markdown 组合面板，或自己写 JSX 和 SVG。布局随服务端保存。 |
| 🤖 Agent 运维 | 让 Agent 查日志、接入采集器、更新项目记忆。内置 Agent 默认在执行命令和写入配置前确认。 |
| 🔑 外置 Agent | 给每个 Agent 单独发放密钥，分别授予面板编辑或服务器运维权限，随时撤销。 |
| 🔔 告警与任务 | 跟踪业务任务进度，设置指标阈值，通过飞书、Telegram、Bark 或 Webhook 接收通知。 |

## 🚀 快速开始

只想先看看？[打开演示看板](https://server.dev-tool.cool/?demo=1)，示例数据在浏览器中运行，无需安装或配置模型。

在使用 **systemd** 的 Linux 服务器上运行[安装脚本](./web/public/install.sh)，自动识别 [15 种 Linux 构建目标](./docs/guide.md#安装服务端)。中国大陆优先下载 [CNB 最新 Release](https://cnb.cool/onmicrosoft/Pilothouse/-/releases)，其他地区优先下载 [GitHub 最新 Release](https://github.com/zkeq/Pilothouse/releases/latest)。私有仓库或下载不可用时使用官网镜像。

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
```

1. **连接服务端**　点击终端输出的**一次性链接**，直接进入内置看板。链接 10 分钟内有效。运行 `sudo pilothouse info` 可生成新链接。[桌面和 Android 客户端](https://server.dev-tool.cool/clients/)可继续使用 `ph1:` 连接码。
2. **配置模型**　在「设置」中填写接口地址和 API Key，获取可用模型。支持 OpenAI Chat Completions、Responses、Anthropic Messages 和 Gemini。
3. **接入项目**　打开 Agent，描述你的域名和服务。需要监控主机时，通过「服务器」表单填写 SSH 凭据。

> [!IMPORTANT]
> 默认 HTTP 仅适合可信内网或 VPN。公网部署请[启用 HTTPS](./docs/guide.md#安装服务端)。直达链接和连接码都能授予管理员权限，请勿分享。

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
