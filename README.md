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

## 定制组件与 Agent 维护

在「设置 → 看板组件」选择首页或任意项目。项目卡片菜单也能直接编辑。桌面使用 12 列，手机使用 2 列。预览后保存到服务端，同一实例的客户端共享配置。可以组合内置 React / SVG 图表，或编写自己的 JSX。首页的项目流量柱表示时段增量，蓝线按右轴显示原始采样合计。默认只展开前三个项目，点击柱子可按时段查看排名。

数据源在项目「采集器 → 自定义数据源」添加。脚本以服务进程的权限运行，确认后立即执行并按周期采集，适合返回数值指标和表格。展示代码在隔离的浏览器 iframe 中运行，通过 ctx 接收已解析的数据。不要把密钥放在任何代码、采样或输出里。

内置和外置 Agent 通过 `ph_get_widget` 读取源码，`ph_preview_widget` 解析样本，`ph_update_widget_view` 局部更新布局、数据绑定和代码。传入 `expected_updated_at` 可以检测并发编辑。创建组件或更换原始配置使用 `ph_upsert_widget`。操作示例见 [Agent 手册](server/internal/app/external-guide.md)，部署后可在 `/api/v1/external-agent/SKILL.md` 和 `/api/protocol.md` 阅读。

## 主要能力

- **Agent 辅助导入**：全局 / 项目 Agent 基于 [oh-my-pi](https://github.com/can1357/oh-my-pi)（`omp --mode rpc`），Pilothouse 通过 RPC 注册宿主工具（`ph_*`），Agent 可以：创建项目、关联资源、弹出服务器凭据表单、SSH 执行与探查、给出单选/多选框、展示 CLI 授权链接（含 localhost 回调转发）、配置采集器 / 面板组件 / 告警规则 / 运维动作、导入项目文档为记忆、推送通知。
- **执行审批**：默认在执行命令和写入配置前确认。已有的审批模式会保留，可在「设置」中调整。上报密钥从项目「业务任务」页复制，不要粘贴到对话中。
- **自带模型**　在设置中选择协议，填写接口地址与 API Key。点击「获取可用模型」选择模型，也可手动输入模型 ID。OpenAI Chat Completions 和 Responses 的地址一般以 `/v1` 结尾，Anthropic Messages 可省略 `/v1`，Gemini 原生接口默认使用 `/v1beta`。更换接口地址时重新填写对应密钥。密钥只保存在服务端，通过环境变量传给 omp。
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

## 外置 Agent

打开「外置 Agent → 新建密钥」，为每个 Agent 取名并选择权限。选择 Agent 后点击「复制提示词」会带上这台 Pilothouse 的 API 地址、所选密钥、到期时间、工具示例和可选任务。密钥可在 30 天内反复查看，也可单独撤销。重置主连接密钥会同时撤销所有外置密钥。

- **面板编辑**可查看所有项目、读取指标、编辑项目、关联资源、维护图表和项目架构。
- **服务器运维**还可管理采集器、告警、记忆和运维动作，以及在本机和已连接的主机执行命令，无需内置 Agent 对话审批。只将该权限授予可信的 Agent。命令拥有对应系统账号的文件访问权限。
- 在新建窗口勾选的项目上报、通知渠道或模型服务凭据可由外置 Agent 单独读取明文。更换凭据后旧授权失效。SSH 通过 `server_id` 在服务端复用，无需传递登录私钥。

所有外置请求以 `/api/v1/external-agent` 为根路径，使用请求头 `Authorization: Bearer <外置密钥>`。先读取 `GET /schema` 获取此密钥可用的工具名、JSON 参数和示例。请使用可信连接，避免把提示词写入代码或日志。

| 路径 | 用途 |
| --- | --- |
| `GET /SKILL.md`、`GET /docs.md` | 技能指引与逐项接口文档。完整运维协议位于实例的 `/api/protocol.md`。公开文档无密钥和实例数据 |
| `GET /servers/{id}` | 获取单台服务器及本机项目、容器和依赖 |
| `POST /servers` | 仅运维权限可用，建议用户在服务器表单直接录入 SSH 凭据 |
| `GET /overview` | 列出项目和服务器，可用 `?project_id=` 查询单个项目 |
| `GET /boards/{project_id}` | 读取完整图表配置和当前数据，总控台用 `overview` |
| `POST /tools/{name}` | 请求体直接传工具参数，返回 `result` 或非 2xx 的 `error` |
| `GET /credentials`、`GET /credentials/{id}` | 列出授权项、按 ID 读取单个凭据 |

## 会话和服务器

历史会话右侧的「⋯」可编辑标题或删除对话。会话内容默认按六轮问答分页，向上滚动加载更早的轮次，工具输出跟随对应的问题。侧栏每页仍列出 12 个会话。

点击服务器列表的名称或「详情」查看本机资源图、关联项目、历史曲线和采集日志。只展示这台主机上的资源和本地依赖，共享资源按 ID 合并。项目架构图中点击服务器仍打开监控弹窗。Agent 查询当前健康使用 activeHealth，整机存储按容量加权，单盘占用与过往日志单独呈现。

## 项目实时监控

项目和服务器详情页可见时，每 5 秒请求一次实时采集。LIVE 更新当前读数和状态，历史曲线按采集器周期记录，切换页面不会改变下次定时采集的时间。手动运行采集器和主动上报仍可写入历史。多个窗口和页面共享同一采集器的采样。右上角的 LIVE 表示近期已完成采样，健康状态单独显示。

服务器详情页只加速该主机已启用的健康采集器和 Docker 采集器。项目详情页会加速该项目已启用的主动采集器，包括命令和 HTTP 检测，可能增加第三方接口调用量。推送型指标仍由业务系统上报。

项目页右上角「更多 → 添加排行列表」支持用项目指标或采集器明细展示访问量、排名和占比。按主机比较时，每台服务器选择一个同单位的请求指标。页面访问明细可以直接读取采集器返回的 `data` 数组。内置和外置 Agent 均可用 `ph_upsert_widget` 的 `ranking` 类型创建或编辑，配置示例见 `/api/protocol.md`。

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
- Agent 使用 oh-my-pi RPC 协议（宿主工具、扩展 UI 请求、增量事件流）。内置引擎支持上述四种协议的流式对话和工具调用。
- 网页端：React 18、Vite、TanStack Query、React Router、自绘 SVG 图表、sucrase（自定义组件）。

项目面板右上角可选最近 1、6、12、24 小时，或 3、7、30 天，默认最近 24 小时。选择会保存在页面网址中，适用于监控趋势、峰值、统计卡和指标排行。历史不足时只显示已有采样，每个指标最多保留 30 天、20,000 个点。当前状态、今日累计和标明 24h 的任务概况保留各自口径。日累计曲线按北京时间零点重置。

### CDN 今日用量与看板曲线

在项目架构里点击多吉云 CDN 节点，详情会通过 `GET /api/projects/{id}/resources/{resource}/cdn-usage` 按域名查询当天的流量、峰值带宽、请求数及流量命中率。时间按北京时间计算，5 分钟一段。点指标可切换曲线。查询不落入本地指标库。域名取自资源的 `endpoint`，资源需为 `kind=cdn`、`provider=dogecloud`，默认境内，境外用 `meta.area=oversea`。

在 Pilothouse 服务端环境中配置 `DOGECLOUD_ACCESS_KEY` 和 `DOGECLOUD_SECRET_KEY`。已有采集脚本的安装也可复用服务端的 `~/.pilothouse-scripts/doge.py`。两项环境变量均未设置时通过 python3 调用该脚本，参数为 `--get /cdn/stat/traffic.json domains=example.com start_date=YYYY-MM-DD end_date=YYYY-MM-DD area=china granularity=5min`，另三项使用 bandwidth、request、flux_hitrate，标准输出为多吉云 API 原始 JSON。参考[多吉云统计分析](https://docs.dogecloud.com/cdn/manual-stat-data)。

总控台、项目看板的流量和请求数使用本地采样。「设置 → 通用 → 流量与请求数曲线」可选累计（默认）或分时。分时模式下「合并周期」可选 5 分钟（默认）或 15 分钟。按整点对齐，把每次采样发现的增量相加，例如 10:00 至 10:05 之间的增量合成一点，10:05 整进入下一段。当前时段会随采样更新，无样本的时段不会补零。合并只影响展示，后台采集和 LIVE 刷新保持原频率。首个累计读数只作为基线，日累计不跨北京时间零点做差。切换不改变统计卡片的合计、原始历史或厂商查询。图表可在 config 或 series 内明确指定 `counter` 为 daily、total 或 gauge，分别代表每日累计、持续计数和普通读数。
