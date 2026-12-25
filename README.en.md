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
  <a href="https://cnb.cool/onmicrosoft/Pilothouse"><img alt="CNB · onmicrosoft/Pilothouse" src="https://img.shields.io/badge/CNB-onmicrosoft%2FPilothouse-2766bd" /></a>
  <a href="./LICENSE"><img alt="License · AGPL-3.0-only" src="https://img.shields.io/badge/License-AGPL--3.0--only-397657" /></a>
  <a href="https://awesomemygo.dev/apps/pilothouse"><img src="https://awesomemygo.dev/badge.svg" width="143" height="20" alt="Listed on Awesome MyGo" /></a>
</p>

<p align="center">
  <a href="https://server.dev-tool.cool/?demo=1"><strong>Try the demo</strong></a>　·　
  <a href="https://server.dev-tool.cool/clients/">Download apps</a>　·　
  <a href="./docs/guide.md">User guide (中文)</a>　·　
  <a href="./server/internal/app/external-guide.md">Agent guide (中文)</a>
</p>

<p align="center">
  <strong>📥 Direct downloads</strong>　<a href="https://server.dev-tool.cool/clients/pilothouse-windows-x64.exe">Windows x64 · EXE</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-macos-universal.dmg">macOS Universal · DMG</a>　·　
  <a href="https://server.dev-tool.cool/clients/pilothouse-android.apk">Android · APK</a>　·　
  <a href="https://testflight.apple.com/join/T81B5MzK">iOS · TestFlight</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/overview-dark.png" />
  <img alt="Pilothouse overview with project traffic, service health and alerts" src="./docs/screenshots/overview.png" width="100%" />
</picture>

<details>
<summary><strong>View all 9 screenshots</strong> · 2560 × 1440 · Sample data · Simplified Chinese UI</summary>

<table>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/overview.png"><img src="./docs/screenshots/overview.png" alt="Home · Light" width="100%" /></a><br /><strong>Home · Light</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/overview-dark.png"><img src="./docs/screenshots/overview-dark.png" alt="Home · Dark" width="100%" /></a><br /><strong>Home · Dark</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/project.png"><img src="./docs/screenshots/project.png" alt="Project topology" width="100%" /></a><br /><strong>Project topology</strong></td>
  </tr>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/resource.png"><img src="./docs/screenshots/resource.png" alt="Frontend resource" width="100%" /></a><br /><strong>Frontend resource</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/cdn.png"><img src="./docs/screenshots/cdn.png" alt="CDN usage" width="100%" /></a><br /><strong>CDN usage</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/servers.png"><img src="./docs/screenshots/servers.png" alt="Server list" width="100%" /></a><br /><strong>Server list</strong></td>
  </tr>
  <tr>
    <td width="33%" align="center"><a href="./docs/screenshots/host.png"><img src="./docs/screenshots/host.png" alt="Host metrics" width="100%" /></a><br /><strong>Host metrics</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/status.png"><img src="./docs/screenshots/status.png" alt="Shared dashboard" width="100%" /></a><br /><strong>Shared dashboard</strong></td>
    <td width="33%" align="center"><a href="./docs/screenshots/ticket.png"><img src="./docs/screenshots/ticket.png" alt="Incident ticket" width="100%" /></a><br /><strong>Incident ticket</strong></td>
  </tr>
</table>

</details>

## 🧭 All your projects in one dashboard

🗺️ **See what's affected** — Select a host on the [project map](./docs/screenshots/project.png) to trace its containers, APIs and CDN dependencies.

📱 **Investigate from your phone** — Ask the agent to check job logs against the deployed version and draft a [ticket for Codex](./docs/screenshots/ticket.png).

🧩 **Build a dashboard with an agent** — Describe a metric. The agent can write the collector, draw the chart and add it to a [shared page](https://server.dev-tool.cool/status#demo_sample).

<details>
<summary><strong>Explore all 21 features</strong> · Monitoring · Widgets · Alerts · Agents · Apps</summary>

### 📊 Overview and system topology

- 📊 **Dashboard** — Check project health, job success rates and open alerts. Sort projects with issues first.
- 📈 **Traffic trends** — Linked bars, lines and rankings show totals or increments over 5, 15, 30 or 60 minutes.
- 🌐 **System health** — See every project, server and cloud resource on one map that refreshes every 15 seconds.
- 🔗 **Project highlighting** — Hover over a domain to highlight the project's dependencies. Click to open the project.

### 🗺️ Projects, servers and cloud resources

- 🗺️ **Project topology** — Pan and zoom, click a node for metrics or follow its Git icon to the repository.
- 🖥️ **Server dashboard** — See which projects run on each host and track CPU, memory, disk and network usage.
- 🐳 **Docker monitoring** — Match containers with patterns like `api-*` to keep tracking them across deployments.
- ☁️ **CDN usage** — Check traffic, bandwidth and request counts by domain for EdgeOne and DogeCloud.
- 📋 **Jobs and logs** — Filter jobs by status and inspect progress, duration, logs and errors on each card.

### 🧩 Data sources, widgets and sharing

- 📡 **Collectors** — Use HTTP, SSH, Docker and scripts, push metrics from your app or query third-party APIs.
- 🧩 **Custom widgets** — Write cards in React JSX, SVG or Markdown and set separate mobile and desktop layouts.
- 📺 **Shared dashboards** — Combine widgets across projects in a status page anyone with the link can view or embed.
- 🔐 **Sharing controls** — Server IPs are masked. Choose whether to show job logs and rotate or disable links anytime.

### 🔔 Alerts, notifications and safeguards

- 🚨 **Alert rules** — Set thresholds and severity per project. Failed scheduled checks retry first. Job failures alert immediately.
- 📲 **Notifications** — Use Feishu, WeCom, DingTalk, Telegram, Bark or webhooks, or connect an SMS provider with JavaScript.
- 🛡️ **Project memory and safeguards** — Save deployment notes and require jobs to finish before a restart action can run.

### 🤖 Agents, Git and incident tickets

- 🤖 **Built-in agent** — Troubleshoot with models like DeepSeek. View streamed replies, command output and approvals in full screen.
- 🔌 **External agents** — Give tools like Codex revocable keys with separate permissions for dashboard editing and server operations.
- 🌿 **Git tracking** — Compare branch commits with deployment reports from CI to check which version is live.
- 🎫 **Incident tickets** — Collect logs, code changes and suggested fixes in a ticket, then copy it to Codex in one click.
- 📱 **Platforms** — Switch between light and dark themes on the web, Windows, macOS, Android, iPhone and iPad.

</details>

## 🚀 Quick start

Run the [installer](./web/public/install.sh) on Linux with **systemd**. It detects the [CPU architecture and network region](./docs/guide.md#安装服务端). In mainland China it prefers [CNB](https://cnb.cool/onmicrosoft/Pilothouse/-/releases) and npmmirror. Elsewhere it prefers [GitHub](https://github.com/zkeq/Pilothouse/releases/latest) and the default package registry. If the server download is unavailable, it tries the official mirror.

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
```

1. **Connect.** Open the **single-use link** in the terminal within 10 minutes to sign in to the embedded dashboard. Run `sudo pilothouse info` for a fresh link. The [desktop and Android apps](https://server.dev-tool.cool/clients/) accept the `ph1:` connection code.
2. **Choose a model.** In Settings (设置), enter your endpoint and API key, then fetch available models. Pilothouse supports OpenAI Chat Completions, Responses, Anthropic Messages and Gemini.
3. **Add a project.** Tell the agent about your domains and services. To monitor a host, enter SSH credentials through the Servers (服务器) form.

> [!IMPORTANT]
> Use the default HTTP setup only on a trusted network or VPN. For public deployments, [configure HTTPS](./docs/guide.md#安装服务端). Keep both the login link and connection code private. They grant administrator access.
> On fresh installations, oh-my-pi runs commands automatically and can modify the host and connected servers. To review each command, change the approval mode under Settings → Agent engine → Command approval.

### Server commands

```bash
pilothouse --help                # List all commands
pilothouse help setup            # Show setup options
pilothouse uninstall --help      # Show options without uninstalling
sudo pilothouse upgrade          # Upgrade the server and keep data
```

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

## ⚖️ License

Pilothouse is licensed under the [GNU Affero General Public License, version 3 only](./LICENSE) (`AGPL-3.0-only`). Commercial use is permitted.

If you distribute a modified version, license it under the same terms and provide recipients with the corresponding source as the license requires. If you run a modified version as a network service, prominently offer all users who interact with it remotely a way to obtain that version’s corresponding source free of charge.

For separate commercial terms for proprietary derivatives, contact [Zkeq](https://github.com/zkeq). Third-party components retain their own licenses.
