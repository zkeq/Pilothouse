# Pilothouse 使用指南

[返回首页](../README.md) · [Agent 操作手册](../server/internal/app/external-guide.md) · [客户端构建与发布](../clients/README.md)

Pilothouse 的 Go 服务负责采集、存储、告警和 Agent 工具调用。网页端和客户端通过 REST 与 SSE 连接到同一台服务端，共享项目与看板配置。

## 安装服务端

在使用 systemd 的 Linux 服务器上运行以下命令。安装脚本和升级程序按公网出口选择最新稳定版。中国大陆优先使用 CNB，其他地区优先使用 GitHub。仓库私有、网络不可达或发布附件缺失时回退到 `server.dev-tool.cool/releases`。安装前会检查 SHA-256 和程序版本，校验不符时停止。

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
```

安装脚本只向 Cloudflare 的 `/cdn-cgi/trace` 查询一次出口地区，代理可能影响结果。中国大陆优先使用 CNB 和 npmmirror，其他地区优先使用 GitHub 和默认依赖源。3 秒内无法判断时按中国大陆处理。服务端安装包回退到官网时，Agent 依赖仍按原判断选源。

指定 `PILOTHOUSE_RELEASE_SOURCE=cnb`、`github` 或 `mirror` 可跳过地区探测，此时 Agent 使用默认依赖源，除非手动传入 `--mirror`。例如要直接使用官网镜像并指定 ARMv7 架构，可执行

```bash
curl -fsSL https://server.dev-tool.cool/install.sh | sudo env PILOTHOUSE_RELEASE_SOURCE=mirror PILOTHOUSE_ARCH=armv7 bash
```

默认按 CPU 自动选择。以下每个目标都有独立的 Linux 二进制文件，均内嵌网页端。

| CPU | `PILOTHOUSE_ARCH` |
| --- | --- |
| x86 | `386`、`amd64` |
| ARM | `arm`（v5）、`armv6`、`armv7`、`arm64` |
| LoongArch、RISC-V | `loong64`、`riscv64` |
| MIPS | `mips`、`mipsle`、`mips64`、`mips64le` |
| PowerPC、IBM Z | `ppc64`、`ppc64le`、`s390x` |

部分平台可能没有 Bun 或 oh-my-pi 构建，可以加 `--no-agent` 并使用内置引擎。

- 加上 `--sslip` 可用 `<公网IP>.sslip.io` 自动申请 Let's Encrypt 证书。自动申请证书需要放行 80 和 443 端口。
- 使用自己的域名申请证书时加上 `--domain ops.example.com`，将示例替换为指向本机的域名。已有证书可通过 `--tls-cert` 和 `--tls-key` 指定。
- 在安装命令末尾加 `-s -- --mirror` 强制使用 npmmirror 安装 Agent 依赖，或加 `-s -- --mirror=false` 使用默认源。两者都不改变服务端下载地址。
- 默认随机选择 6000–7999 内可用且浏览器允许的 TCP 端口，重启优先复用，冲突时重新选择。需要固定时指定 `--listen :7241`。使用现有证书也支持随机端口。
- 默认 HTTP 只适合可信内网或 VPN。公网请启用 HTTPS 并限制防火墙来源。

### 点击链接进入看板

安装后点击终端中「一键进入看板」下面的链接，浏览器会打开服务端实际端口上的内置网页并自动登录。手动指定了外部地址时，终端优先打印该地址。链接包含一次性票据，有效期 10 分钟，登录后会话有效期 7 天。运行 `sudo pilothouse info` 可生成新链接。轮换密钥并重启服务后，旧会话和未使用的链接会失效。

请勿公开链接、密钥或 `ph1:` 连接码。客户端或其他设备仍可使用连接码。

如果安装时提示 `bun: command not found` 或 `Failed to load pi_natives native addon`，可用原安装账户单独修复 Agent。下方命令用于默认的 root 服务，无需停止 Pilothouse。脚本会根据 Bun 的运行平台和架构补装匹配版本的原生依赖。使用 `--mirror` 时，镜像补装失败会重试 npm 官方源。

```bash
curl -fsSL https://server.dev-tool.cool/install-agent.sh | sudo -H bash -s -- --mirror
```

### 常用命令

```bash
sudo pilothouse info              # 生成新链接，查看地址、密钥、连接码
sudo pilothouse token rotate      # 重新生成密钥
sudo pilothouse install-agent --mirror   # 安装 / 更新 oh-my-pi
systemctl status pilothouse
journalctl -u pilothouse -f
```

默认数据目录为 `/var/lib/pilothouse`（root）或 `~/.pilothouse`（普通用户）。其中 `state.json` 保存状态，`metrics.json.gz` 保存指标，`agent/` 保存 omp 会话与工作区。

## 服务端升级

默认安装的 Linux systemd 服务可在「设置 → 服务端升级」检查并安装新版本。升级会短暂中断 Agent 任务，保留数据目录、密钥和原来的服务参数。升级程序使用 HTTPS 下载对应架构的发布包，核对 SHA-256 和版本，再替换程序。新程序启动失败时会尝试退回原程序。

旧版本首次升级，在服务器终端运行一次以下命令。

```bash
curl -fsSL https://server.dev-tool.cool/upgrade.sh | sudo bash
```

升级后刷新内置网页。之后也可以在终端运行 `sudo pilothouse upgrade`。

## 配置内置 Agent

在「设置」中选择协议，填写接口地址与 API Key。点击「获取可用模型」或手动输入模型 ID。OpenAI Chat Completions 和 Responses 的地址一般以 `/v1` 结尾，Anthropic Messages 可省略 `/v1`，Gemini 原生接口默认使用 `/v1beta`。更换接口地址时需重新填写密钥。

Pilothouse 通过 RPC 向 [oh-my-pi](https://github.com/can1357/oh-my-pi) 注册 `ph_*` 工具，也提供内置备用引擎。默认在执行命令和写入配置前请求确认。聊天正文会保存在服务端并发给所选模型。SSH 密码和私钥请通过服务器接入表单填写。

请先告诉 Agent 目标项目和接入范围。只需要了解机器现状时，可以要求它先列出服务和建议监控的指标，确认后再创建资源。

## 外置 Agent

打开「外置 Agent → 新建密钥」，为每个 Agent 取名并选择权限。选择 Agent 后点击「复制提示词」会带上这台 Pilothouse 的 API 地址、所选密钥、到期时间、工具示例和可选任务。密钥有效期为 30 天，可在有效期内反复查看，也可单独撤销。重置主连接密钥会同时撤销所有外置密钥。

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

系统健康总览可见时每 15 秒刷新，实时采样仅覆盖主机和容器，右下角按项目绘制已记录的流量。将指针停在架构节点或流量图例上，或用 Tab 键聚焦，即可高亮同一项目的所有分支。点击直接进入项目详情。多个项目共用同一资源时，可从列表中选择要打开的项目。

项目和服务器详情页可见时，每 5 秒请求一次实时采集。LIVE 更新当前读数和状态，历史曲线按采集器周期记录，切换页面不会改变下次定时采集的时间。手动运行采集器和主动上报仍可写入历史。多个窗口和页面共享同一采集器的采样。右上角的 LIVE 表示近期已完成采样，健康状态单独显示。

服务器详情页只加速该主机已启用的健康采集器和 Docker 采集器。项目详情页会加速该项目已启用的主动采集器，包括命令和 HTTP 检测，可能增加第三方接口调用量。推送型指标仍由业务系统上报。

项目页右上角「更多 → 添加排行列表」支持用项目指标或采集器明细展示访问量、排名和占比。按主机比较时，每台服务器选择一个同单位的请求指标。页面访问明细可以直接读取采集器返回的 `data` 数组。内置和外置 Agent 均可用 `ph_upsert_widget` 的 `ranking` 类型创建或编辑，配置示例见 `/api/protocol.md`。

项目面板右上角可选最近 1、6、12、24 小时，或 3、7、30 天，默认最近 24 小时。选择会保存在页面网址中，适用于监控趋势、峰值、统计卡和指标排行。历史不足时只显示已有采样，每个指标最多保留 30 天、20,000 个点。当前状态、今日累计和标明 24h 的任务概况保留各自口径。日累计曲线按北京时间零点重置。

### CDN 用量与看板曲线

在项目架构中打开资源详情，可查看已配置的用量指标。EdgeOne 支持前端、域名和 CDN 资源，服务端需能运行已授权的 `tccli`。设置资源的 `endpoint` 和 `meta.zone_id` 后，可按域名查询今天、昨天、过去 24 小时或近七天的流量、带宽与请求量。其他平台可用 `detail.metrics` 绑定项目已有指标，详见 [Agent 操作手册](../server/internal/app/external-guide.md)。

在项目架构里点击多吉云 CDN 节点，详情会通过 `GET /api/projects/{id}/resources/{resource}/cdn-usage` 按域名查询流量、峰值带宽、请求数及流量命中率。默认显示今日。今日、昨日和过去 24 小时按 5 分钟展示，7 天和 30 天按小时展示，含北京时间今天。过去 24 小时从最近一个完整的 5 分钟时段结束时向前计算。加上 `?range=30d` 可直接查询近 30 天。点指标可切换曲线。查询不落入本地指标库。域名取自资源的 `endpoint`，资源需为 `kind=cdn`、`provider=dogecloud`，默认境内，境外用 `meta.area=oversea`。

在 Pilothouse 服务端环境中配置 `DOGECLOUD_ACCESS_KEY` 和 `DOGECLOUD_SECRET_KEY`。已有采集脚本的安装也可复用服务端的 `~/.pilothouse-scripts/doge.py`。两项环境变量均未设置时通过 python3 调用该脚本，参数为 `--get /cdn/stat/traffic.json domains=example.com start_date=YYYY-MM-DD end_date=YYYY-MM-DD area=china granularity=5min`，另三项使用 bandwidth、request、flux_hitrate，标准输出为多吉云 API 原始 JSON。参考[多吉云统计分析](https://docs.dogecloud.com/cdn/manual-stat-data)。

总控台、项目看板的流量和请求数使用本地采样。「设置 → 通用 → 流量与请求数曲线」可选累计（默认）或分时。分时模式下「合并周期」可选 5 分钟（默认）、15 分钟、30 分钟或 1 小时。按整点对齐，把每次采样发现的增量相加，例如 10:00 至 10:05 之间的增量合成一点，10:05 整进入下一段。当前时段会随采样更新，无样本的时段不会补零。合并只影响展示，后台采集和 LIVE 刷新保持原频率。首个累计读数只作为基线，日累计不跨北京时间零点做差。切换不改变统计卡片的合计、原始历史或厂商查询。图表可在 config 或 series 内明确指定 `counter` 为 daily、total 或 gauge，分别代表每日累计、持续计数和普通读数。

## 定制组件与 Agent 维护

在「设置 → 看板组件」选择首页或任意项目。项目卡片菜单也能直接编辑。桌面使用 12 列，手机使用 2 列。预览后保存到服务端，同一实例的客户端共享配置。可以组合内置 React / SVG 图表，或编写自己的 JSX。首页流量图支持项目分组、堆叠柱和叠加趋势线。`usageLayout` 设为 `projectOverlay` 时，各项目的折线与堆叠柱使用相同的颜色。

数据源在项目「采集器 → 自定义数据源」添加。脚本以服务进程的权限运行，确认后立即执行并按周期采集，适合返回数值指标和表格。展示代码在隔离的浏览器 iframe 中运行，通过 ctx 接收已解析的数据。不要把密钥放在任何代码、采样或输出里。

内置和外置 Agent 通过 `ph_get_widget` 读取源码，`ph_preview_widget` 解析样本，`ph_update_widget_view` 局部更新布局、数据绑定和代码。传入 `expected_updated_at` 可以检测并发编辑。创建组件或更换原始配置使用 `ph_upsert_widget`。操作示例见 [Agent 手册](../server/internal/app/external-guide.md)，部署后可在 `/api/v1/external-agent/SKILL.md` 和 `/api/protocol.md` 阅读。

## 业务任务上报

```bash
curl -X POST "${PILOTHOUSE_URL}/api/ingest/${PROJECT_ID}/tasks" \
  -H "Authorization: Bearer ${INGEST_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"externalId":"run-001","name":"日报生成","group":"skill","status":"running","progress":40}'
```

将 `PILOTHOUSE_URL` 设为服务端地址，`PROJECT_ID` 设为项目 ID，`INGEST_TOKEN` 使用项目「业务任务」中的上报密钥。任务状态支持 `queued | running | success | failed | cancelled`，批量上报可传数组或 `{"tasks":[...]}`。上报指标时向 `POST /api/ingest/<projectId>/metrics` 发送 `{"metrics":{"name":1.23}}`。

## 从源码构建

### 容器名随部署变化

把资源的 `container` 和 Docker 采集器的 `config.container` 都设为 `api-bg-*`，每次采样会重新查找运行中的容器。`*` 可以出现在名称中间或末尾，也可以放在开头，但需要保留能区分服务的固定片段。

新旧版本并存时优先选择最新创建且健康的容器，未配置健康检查的运行实例也视为可用。所有匹配实例都未就绪时，显示最新运行实例的状态。没有匹配时沿用采集失败重试机制。每次只采一个实例，需要逐副本监控时请分别配置。

### 发版

[GitHub Actions](../.github/workflows/release.yml) 和 [CNB 云原生构建](../.cnb.yml) 在各自仓库收到 `v主版本.次版本.修订号` 标签时运行[同一套构建脚本](../scripts/release.sh)。GitHub 还支持发布正式 Release 或手动选择标签运行。普通分支推送不会发版。

每个稳定版本只有一条 Release。服务端和客户端共用版本标签，各有更新日志和下载区。旧版仅更新服务端时，页面标明实际可用的客户端版本。

1. 在 [release-notes.json](../scripts/release-notes.json) 中以新标签为键，填写标题 `title`、服务端变化 `server` 和客户端变化 `client`。客户端更新弹窗也会显示这段客户端日志。缺少手写条目时，流水线从 Git 提交摘要生成说明。
2. 验证提交后，将同一个新标签推送到 `github` 和 `cnb` 两个远端。不要移动已发布的标签。构建时从标签读取版本号，服务端另附构建日期标识。
3. 每条流水线分别构建内置网页的 15 个 Linux 目标、Windows x64 安装程序、macOS 通用 ZIP 和 Android APK。按[客户端发布指南](../clients/README.md)配置签名。缺少签名、安装包不全或版本不一致时，构建会在发布前停止。
4. 核对两个平台的下载链接和 `SHA256SUMS`。iOS 和 iPadOS 通过 TestFlight 独立分发。

仓库私有时，匿名安装依赖官网镜像。另行同步官网的服务端和客户端安装包、版本清单及校验文件，确保回退下载可用。

从仓库根目录执行 `bash scripts/build-release.sh`。脚本会构建网页端，嵌入 Go 程序，并将 15 个 Linux 目标的二进制、版本号及校验文件写入 `web/dist/releases/`。发布前请检查 [构建脚本](../scripts/build-release.sh) 和 [站点配置](../netlify.toml)。如需更换下载源，可在运行安装脚本时指定 `PILOTHOUSE_BASE_URL`。
