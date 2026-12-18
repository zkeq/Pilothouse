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

## 🖥️ Screenshots

Open any screenshot at 2560 × 1440 or [explore the demo](https://server.dev-tool.cool/?demo=1). All screenshots use sample data. The interface is in Simplified Chinese.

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

## 🧭 Monitoring and troubleshooting

| Feature | What you can do |
| --- | --- |
| 🗺️ System health | See dependencies grouped by host, cloud provider and resource type alongside server load and per-project traffic. The view refreshes every 15 seconds. Hover to highlight a project or click to open it. |
| 🔗 Project topology | Pan and zoom across domains, CDNs, containers and databases. Click a node for resource details or its Git icon to open the repository. |
| 📊 Traffic and usage | Select a project in the stacked bars, trend lines or rankings to highlight it across all three. The default window is 24 hours, with options from 1 hour to 30 days. Switch from cumulative values to increments over 5, 15, 30 or 60 minutes. |
| ☁️ Infrastructure | Inspect host and Docker metrics including CPU, memory, disk and network activity. CDN details query the provider on demand. Home charts use stored samples. Metrics and time ranges depend on the source. |
| 🧩 Custom widgets | Combine stats, charts, rankings and Markdown or draw your own views with React JSX and SVG. Set desktop and mobile layouts separately and save them on the server. |
| 📡 Data sources | Collect over HTTP or SSH, inspect Docker, run commands or push metrics from your application. Use scripts to query other providers and third-party APIs. |
| 📋 Background jobs | Filter job cards by status and inspect progress, duration, logs and errors. Connect failures to alerts. |
| 🔔 Notifications | Configure thresholds, project scope and severity. Send alerts to Feishu, WeCom, DingTalk, Telegram, Bark or webhooks. Write JavaScript for custom SMS gateways. |
| 🤖 Built-in and external agents | Use full-screen chat with streamed replies, command output and approval prompts. Agents can maintain collectors, dashboards, rules, notifications and project notes. Give each external agent a scoped, revocable key. |
| 📱 Apps and themes | Switch between light and dark on the web, Windows, macOS and Android. Native apps offer interface zoom, release notes, download progress and cancellation. |

### 📺 Share a dashboard with your operations team

Open **看板 → 新建看板** to select one project or combine widgets across projects. Include a topology map, host metrics, 90 days of service availability and job logs. Shared pages refresh every 30 seconds. Copy a link, embed an iframe or use a custom domain. An agent can customize individual widgets or write the entire layout.

> **Check what you share.** Anyone with the link can view the page without signing in. Server IPs are masked. Enabling job logs exposes job names, IDs, messages and errors to link holders. Rotate the link or disable the dashboard at any time. [Open a sample dashboard](https://server.dev-tool.cool/status#demo_sample)

### 🧑‍💻 Hand an incident to a developer

Link a Git repository and its source directory on the server under **仓库与工单**. The agent can inspect commits, source and diffs in read-only mode, then create a ticket with evidence from the logs. Click **复制给 Codex** to copy the handoff prompt.

> Which version was running when the last job failed? Review the alert and source, then create a ticket with likely causes, a suggested fix and verification steps. Leave production unchanged.

Optional tracking checks Git HEAD every five minutes. No manual registration is required. CI can [report deployment results](./server/internal/app/external-guide.md#仓库与故障交接). Only confirmed successful releases appear as the last known deployment.

## 🚀 Quick start

**Already running a server?** [Download the apps](https://server.dev-tool.cool/clients/) or check for updates under Settings → Client updates (设置 → 客户端更新). On Android, use the signed APK from the official site for in-place upgrades.

Run the [installer](./web/public/install.sh) on a Linux server with **systemd**. The installer detects the CPU and selects one of [15 Linux builds](./docs/guide.md#安装服务端). It fetches the latest release from [CNB](https://cnb.cool/onmicrosoft/Pilothouse/-/releases) in mainland China or [GitHub](https://github.com/zkeq/Pilothouse/releases/latest) elsewhere. It falls back to the official mirror if the repository is private or unreachable.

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

Choose one uninstall command and enter `y` to confirm.

| Command | Effect |
| --- | --- |
| `sudo pilothouse uninstall` | Stop and remove the systemd service and binaries. Keep settings, keys and history. |
| `sudo pilothouse uninstall --purge` | Also permanently delete Pilothouse settings, keys, monitoring history, managed certificates and agent workspaces. |

The default data directory is `/var/lib/pilothouse`. For a user installation, omit `sudo` and stop the foreground process first. User data defaults to `~/.pilothouse`. Use `--data DIR` for a custom location. Shared oh-my-pi installations and application containers are left intact.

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
