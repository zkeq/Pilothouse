package app

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
)

// Match common high-load operations even inside compound commands. This is a
// denylist, not a shell sandbox. Never use a non-match to skip normal approval.
// Keep the syntax compatible with both Go and the OMP JavaScript hook.
const loadPattern = `(?:^|[\s/;|&()'"\x60])(?:du|ncdu|gdu|dust|duc|find|updatedb|fio|iozone|stress|stress-ng|sysbench|badblocks|bonnie\+\+|memtester|diskus|tree|dd|docker\s+system\s+df|docker\s+(?:container\s+)?(?:ls|ps|inspect)\b[^;|&\n]*\s(?:--size|-[a-zA-Z]*s[a-zA-Z]*)|(?:ls|grep|egrep|fgrep)\s+(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)|(?:grep|egrep|fgrep)\s+-[a-zA-Z]*r[a-zA-Z]*|rg\s+--files|hdparm\s+-[a-zA-Z]*[tT][a-zA-Z]*)(?:$|[\s;|&()<>'"\x60])|(?:os\.walk|filepath\.Walk(?:Dir)?|\.rglob)\s*\(|/\*\*`
const loadWarning = "已拦截可能导致服务器过载的目录扫描、空间统计或压力测试，整条命令未执行。请使用已有监控和发布记录，不要拆分或改写重试。"

var heavyOperation = regexp.MustCompile(loadPattern)

func checkAgentCommand(command string) error {
	if heavyOperation.MatchString(strings.ReplaceAll(command, "\\\n", "")) {
		return errors.New(loadWarning)
	}
	return nil
}

func checkAgentCollector(c Collector) error {
	if c.Type == "command" || c.Type == "ssh_command" {
		return checkAgentCommand(c.Config["command"])
	}
	return nil
}

// OMP runs its native tools outside the host RPC dispatcher.
func ompGuardSource() string {
	return `const heavy = new RegExp(` + strconv.Quote(loadPattern) + `);
export default function (pi) {
  pi.on("tool_call", async ({toolName, input}) => {
    const shell = toolName === "bash" || toolName === "python";
    const search = ["grep", "glob", "find"].includes(toolName);
    const path = input?.path || input?.cwd || "";
    if ((shell && heavy.test(String(input?.command || input?.code || "").replaceAll("\\\n", ""))) ||
        (search && (/^\/(?:var(?:\/lib(?:\/docker)?)?|root|home|usr|opt|mnt|data)?\/?$/.test(path) ||
                    String(input?.pattern || "").startsWith("/**")))) {
      return {block: true, reason: ` + strconv.Quote(loadWarning) + `};
    }
  });
}
`
}
