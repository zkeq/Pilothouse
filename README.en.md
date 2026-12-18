<h1 align="center">
  <img src="./docs/pilothouse.svg" width="100%" alt="Pilothouse" />
</h1>

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <strong>A self-hosted monitoring dashboard with an AI operations agent.</strong><br />
  Map your frontend, CDN, API and database. Ask the agent to investigate when something breaks.
</p>

<p align="center">
  <a href="./server/go.mod"><img alt="Go 1.26" src="https://img.shields.io/badge/Go-1.26-007d9c?logo=go&amp;logoColor=white" /></a>
  <a href="./web/package.json"><img alt="React 18" src="https://img.shields.io/badge/React-18-16759b?logo=react&amp;logoColor=white" /></a>
  <a href="./web/src"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&amp;logoColor=white" /></a>
  <a href="./web/public/install.sh"><img alt="Linux · 15 builds" src="https://img.shields.io/badge/Linux-15%20builds-3c4553?logo=linux&amp;logoColor=white" /></a>
  <a href="https://github.com/zkeq/Pilothouse"><img alt="GitHub · zkeq/Pilothouse" src="https://img.shields.io/badge/GitHub-zkeq%2FPilothouse-b46c29?logo=github" /></a>
</p>

<p align="center">
  <a href="https://server.dev-tool.cool/?demo=1"><strong>Try the demo</strong></a>　·　
  <a href="https://server.dev-tool.cool/clients/">Download apps</a>　·　
  <a href="./docs/guide.md">User guide (中文)</a>　·　
  <a href="./server/internal/app/external-guide.md">Agent guide (中文)</a>
</p>

<p align="center">
  <strong>📥 Direct downloads</strong>　<a href="https://server.dev-tool.cool/clients/pilothouse-windows-x64.exe">Windows x64 · EXE</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-macos-universal.zip">macOS Universal · ZIP</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-android.apk">Android · APK</a>
</p>

## 🧭 One project, one map

Start with system health and drill down to a single container. To add a service, tell the agent what you want to monitor.

> Add the storefront domain and Orders API to my Shop project. Show the API’s PostgreSQL dependency. Compare frontend and backend traffic and requests. Alert me if the API fails two checks in a row.

| Feature | What you can do |
| --- | --- |
| 🗺️ System health | See resources grouped by server and provider. The overview refreshes every 15 seconds. Hover to highlight a project or click to open it. |
| 📈 Custom dashboards | Combine charts, rankings and Markdown, or write your own JSX and SVG. The server stores layouts across devices. |
| 🤖 AI operations | Ask the agent to inspect logs, set up collectors and update project notes. By default, the built-in agent asks before running commands or changing configuration. |
| 🔑 External agents | Give each agent its own key for dashboard editing or server operations. Revoke individual keys at any time. |
| 🔔 Alerts and jobs | Track job progress, set thresholds and receive notifications through Feishu, Telegram, Bark or webhooks. |

## 🚀 Quick start

[Try the live demo](https://server.dev-tool.cool/?demo=1) with sample data in your browser. No server or model key required. The app interface is currently in Simplified Chinese.

Run the [installer](./web/public/install.sh) on a Linux server with **systemd**. The installer detects the CPU and selects one of [15 Linux builds](./docs/guide.md#安装服务端). It fetches the latest release from [CNB](https://cnb.cool/onmicrosoft/Pilothouse/-/releases) in mainland China or [GitHub](https://github.com/zkeq/Pilothouse/releases/latest) elsewhere. It falls back to the official mirror if the repository is private or unreachable.

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
```

1. **Connect.** Open the **single-use link** in the terminal within 10 minutes to sign in to the embedded dashboard. Run `sudo pilothouse info` for a fresh link. The [desktop and Android apps](https://server.dev-tool.cool/clients/) accept the `ph1:` connection code.
2. **Choose a model.** In Settings (设置), enter your endpoint and API key, then fetch available models. Pilothouse supports OpenAI Chat Completions, Responses, Anthropic Messages and Gemini.
3. **Add a project.** Tell the agent about your domains and services. To monitor a host, enter SSH credentials through the Servers (服务器) form.

> [!IMPORTANT]
> Use the default HTTP setup only on a trusted network or VPN. For public deployments, [configure HTTPS](./docs/guide.md#安装服务端). Keep both the login link and connection code private. They grant administrator access.

## 🛠️ Local development

Start the web app with Node.js 22, then [open the local demo](http://localhost:5173/?demo=1) to explore it without a backend.

```bash
git clone https://github.com/zkeq/Pilothouse.git
cd Pilothouse/web
npm ci
npm run dev
```

To use a real backend, open another terminal at the repository root and start the server with Go 1.26.2 or later.

```bash
cd server
go run ./cmd/pilothouse serve --listen 127.0.0.1:8848
```

Run `go run ./cmd/pilothouse info` in a separate terminal from the same directory to get the connection code. See the [client build guide (中文)](./clients/README.md) and [release script](./scripts/build-release.sh).

Found a bug? [Open an issue](https://github.com/zkeq/Pilothouse/issues). Contributions to collectors, dashboard widgets and documentation are welcome.
