package main

import "slices"

const dataHelp = "  --data DIR   指定数据目录，默认读取 PILOTHOUSE_DATA，或使用 /var/lib/pilothouse（root）和 ~/.pilothouse（普通用户）\n"
const serveHelp = dataHelp +
	"  --listen ADDR   监听地址，例如 127.0.0.1:7175\n" +
	"  --sslip         使用公网 IP 自动申请 sslip.io 证书\n" +
	"  --domain NAME   使用自己的域名申请证书\n" +
	"  --tls-cert FILE --tls-key FILE   使用指定证书和私钥\n"

var helpTopics = map[string]string{
	"setup": "setup [选项]\n初始化并启动服务端。\n" + serveHelp +
		"  --mirror       使用国内镜像安装依赖\n  --no-agent     跳过 oh-my-pi 安装\n  --no-service   不注册 systemd 服务\n",
	"serve":         "serve [选项]\n在前台运行服务端。\n" + serveHelp,
	"info":          "info [--data DIR]\n显示连接信息并生成一次性登录链接，请勿分享输出。\n" + dataHelp,
	"token":         "token [--data DIR] rotate\n轮换连接密钥。正在运行的服务需要重启。\n" + dataHelp,
	"install-agent": "install-agent [--mirror]\n安装或更新 oh-my-pi。--mirror 使用国内镜像。\n",
	"upgrade":       "upgrade [版本号]\n下载并校验最新服务端，保留配置与数据。指定版本号时，必须与发布源最新版本一致。\n",
	"uninstall": "uninstall [--purge] [--data DIR] [--yes]\n停用并移除 Linux 服务和程序。默认保留数据，不卸载 oh-my-pi 或其他共用工具。\n" +
		"  --purge      同时永久删除 Pilothouse 配置、密钥、监控历史、证书和 Agent 工作区\n" +
		"  --yes        跳过交互确认，单独使用不会删除数据\n" + dataHelp,
	"version": "version\n显示服务端版本号。\n",
}

// Resolve help before dispatch so commands cannot have side effects.
func commandHelp(args []string) (string, bool) {
	if len(args) == 0 {
		return "", false
	}
	topic := args[0]
	switch topic {
	case "help", "--help", "-h":
		if len(args) == 1 {
			return usage, true
		}
		topic = args[1]
	default:
		if !slices.Contains(args[1:], "--help") && !slices.Contains(args[1:], "-h") {
			return "", false
		}
	}
	if detail, ok := helpTopics[topic]; ok {
		return "用法: pilothouse " + detail, true
	}
	return usage, true
}
