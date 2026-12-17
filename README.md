# Pilothouse · AI 运维驾驶舱

开源、可自部署的 AI 运维与项目监控面板。把一个产品分散在不同厂商的 **前端、后端、服务器、容器、CDN 和业务任务** 关联成「项目」，由 **Agent 对话接入**（安装 CLI、发授权链接、SSH 探查容器），持续采集状态、生成面板、异常第一时间推送到手机，并在项目上下文里排障、按规则重启。

```
┌──────────── 网页端 / 手机客户端 (React, 静态) ────────────┐
│  总控台 · 项目行 · 面板 · Agent 对话 · 告警 · 设置          │
└───────────────▲───────────────────────────────────────────┘
                │ HTTPS + Bearer 密钥（REST + SSE）
┌───────────────┴──────────── pilothouse (Go 单二进制) ──────┐
│ 状态存储 · 指标时序 · 采集调度 · 告警/推送 · SSH 连接池      │
│ Agent 管理 ──► oh-my-pi (omp --mode rpc) + Pilothouse 宿主工具 │
│              └► 内置引擎（omp 未安装时的兜底）               │
└────────────────────────────────────────────────────────────┘
```

## 主要能力

- **Agent 辅助导入**：全局 / 项目 Agent 基于 [oh-my-pi](https://github.com/can1357/oh-my-pi)（`omp --mode rpc`），Pilothouse 通过 RPC 注册 20 个宿主工具（`ph_*`），Agent 可以：创建项目、关联资源、弹出服务器凭据表单、SSH 执行与探查、给出单选/多选框、展示 CLI 授权链接（含 localhost 回调转发）、配置采集器 / 面板组件 / 告警规则 / 运维动作、导入项目文档为记忆、推送通知。
- **执行审批**：默认在执行命令和写入配置前确认。已有的审批模式会保留，可在「设置」中调整。上报密钥从项目「业务任务」页复制，不要粘贴到对话中。
- **自带模型**：填写任意 OpenAI 兼容 Base URL 与 Key，自动获取 `/models` 并选择；Key 只保存在服务端，通过环境变量传给 omp。
- **项目多资源关联**：资源有角色（前端/后端/CDN/服务器/容器/数据库…）、厂商与 `upstream` 下一跳，界面画出请求链路；一个资源可属于多个项目（共享服务器）。
- **采集器**：`http`、`server`（CPU/内存/磁盘/网络/容器数，按趋势估算磁盘写满天数）、`docker`、`command`（调用已登录 CLI 输出 JSON）、`ssh_command`、`push`。周期可设，默认 5 分钟。
- **可扩展面板**：stat / chart / gauge / status / progress / tasks / table / alerts / resources / markdown / **custom（Agent 编写的 React 组件，隔离的 iframe 内使用 sucrase 编译）**；`pinned` 组件出现在首页项目行。
- **业务任务**：业务系统调用 ingest 接口上报任务状态，失败立即告警推送；运维动作可设 `no_running_tasks` 守卫，“等没有任务时再重启”。
- **推送渠道**：Bark、飞书、钉钉、企业微信、Server 酱、PushPlus、Telegram、ntfy、通用 Webhook。
- **演示模式**：网页端无需服务端即可浏览完整演示数据。

## 部署服务端（一行命令）

在一台 Linux 服务器（root）上：

```bash
curl -fsSL https://server-management-cli.netlify.app/install.sh | sudo bash -s -- --mirror
```

- `--sslip`：用 `<公网IP>.sslip.io` 自动申请 Let's Encrypt 证书（需放行 80/443）。HTTPS 网页端只能连接 HTTPS 服务端（浏览器混合内容限制）。
- `--domain ops.example.com`：使用自己的域名申请证书；`--tls-cert/--tls-key` 使用已有证书。
- `--mirror`：使用 npmmirror 安装 bun / oh-my-pi。
- 默认随机选择 6000–7999 内可用且浏览器允许的 TCP 端口，重启优先复用，冲突时重新选择。需要固定时指定 `--listen :7241`。使用现有证书也支持随机端口。
- 默认 HTTP 只适合可信内网或 VPN。在手机上打开服务端输出的地址，使用内置网页端。连接页会尝试直连，浏览器拦截时会打开服务端的连接页，请重新粘贴连接码。公网请配置已有证书或 HTTPS 反向代理，限制防火墙来源。HTTPS 网页端无法直连 HTTP 服务端。
- 连接码包含地址、实际端口和密钥。端口变化后可用 `pilothouse info` 读取新码。如在设置中手动指定反向代理的外部地址，连接码会优先使用该地址。

安装脚本会：下载二进制 → 生成连接密钥 → 安装 bun 与 oh-my-pi → 注册 `pilothouse` systemd 服务 → 打印 `ph1:` 连接码。把连接码粘贴到网页端「连接服务端」即可。

如果旧版安装程序提示 `bun: command not found`，可以在同一台服务器上使用原安装账户单独修复 Agent。下方命令用于默认的 root 服务，无需停止 Pilothouse。脚本会检查 Bun 和 omp 的可执行文件及版本。

```bash
curl -fsSL https://server-management-cli.netlify.app/install-agent.sh | sudo -H bash -s -- --mirror
```

常用命令：

```bash
pilothouse info              # 再次查看地址、密钥、连接码
pilothouse token rotate      # 重新生成密钥
pilothouse install-agent --mirror   # 安装 / 更新 oh-my-pi
systemctl status pilothouse
journalctl -u pilothouse -f
```

数据目录：root 为 `/var/lib/pilothouse`，否则 `~/.pilothouse`（`state.json` 状态、`metrics.json.gz` 指标、`agent/` omp 会话与工作区）。

## 服务端升级

默认安装的 Linux systemd 服务可在「设置 → 服务端升级」检查并安装新版本。升级会短暂中断 Agent 任务，保留数据目录、密钥和原来的服务参数。升级程序使用 HTTPS 下载对应架构的发布包，核对 SHA-256 和版本，再替换程序。新程序启动失败时会尝试退回原程序。

旧版本首次升级，在服务器终端运行一次以下命令。

```bash
curl -fsSL https://server-management-cli.netlify.app/upgrade.sh | sudo bash
```

升级后刷新内置网页。之后也可以在终端运行 `sudo pilothouse upgrade`。

Agent 的聊天正文按原文保存并发送给配置的模型。SSH 密码和私钥建议使用服务器接入表单填写。扫描时默认汇报发现，需要接入时明确指定项目。

## 业务任务上报

```bash
curl -X POST https://<server>/api/ingest/<projectId>/tasks \
  -H "Authorization: Bearer <项目 ingest token>" \
  -H "Content-Type: application/json" \
  -d '{"externalId":"run-001","name":"日报生成","group":"skill","status":"running","progress":40}'
```

`status`: `queued | running | success | failed | cancelled`。也支持数组或 `{"tasks":[...]}`。指标：`POST /api/ingest/<projectId>/metrics`，body `{"metrics":{"name":1.23}}`。项目页「业务任务」中可复制带 token 的完整示例。

## 本地开发

```bash
# 服务端（Go 1.26+）
cd server
go run ./cmd/pilothouse serve --data /tmp/ph --listen :8848
go run ./cmd/pilothouse info --data /tmp/ph

# 网页端（Node 22）
cd web
npm install
npm run dev        # http://localhost:5173，选择「先看看演示数据」或连接 http://localhost:8848
```

完整发布构建：`bash scripts/build-release.sh`（构建网页端 → 嵌入 Go 二进制 → 交叉编译到 `web/dist/releases/`）。Netlify 部署时执行同一脚本，因此站点同时提供网页端、`/install.sh` 与 `/releases/pilothouse-linux-{amd64,arm64}`。

## 打包为客户端

`web/` 是纯静态 SPA（`base: "/"`，无服务端依赖），可直接用 Capacitor 等工具包装为 iOS / Android / macOS 客户端：把 `web/dist` 作为 `webDir`。客户端与网页端使用同一套连接方式（连接码或地址 + 密钥）。

## 技术栈

- 服务端：Go（标准库 HTTP 路由、`golang.org/x/crypto/ssh`、`acme/autocert`），JSON 文件持久化 + 内存时序（30 天保留）。
- Agent：oh-my-pi RPC 协议（宿主工具、扩展 UI 请求、增量事件流）；内置 OpenAI 兼容工具调用循环作为兜底。
- 网页端：React 18、Vite、TanStack Query、React Router、自绘 SVG 图表、sucrase（自定义组件）。
