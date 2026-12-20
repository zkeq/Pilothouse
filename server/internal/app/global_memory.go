package app

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

const defaultGlobalMemory = "排查问题先看已有监控、告警和发布记录。禁止扫盘、递归统计目录、压测或执行可能拖垮服务器的命令。遇到高负载、超时或我叫停时，立即停止主动探测，不要换命令重试。证据不够就说明还不能确定。"

func setGlobalMemory(s *Settings, text string) error {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > 4000 {
		return badRequest("全局记忆最多 4000 字，请精简后再保存")
	}
	s.GlobalMemory = text
	return nil
}

func (m *AgentManager) globalMemoryTool(ls *liveSession, args map[string]any) (string, error) {
	if aStr(args, "project_id") != "" || aStr(args, "path") != "" || aStr(args, "server_id") != "" {
		return "", errors.New("全局记忆不能指定项目、服务器或文件")
	}
	op := aStr(args, "op")
	var memory string
	st := m.app.Store
	if op == "get" {
		st.Read(func(s *State) { memory = s.Settings.GlobalMemory })
		return orDefault(memory, "（全局记忆为空）"), nil
	}
	if ls.externalTool != "" {
		return "", errors.New("请在面板设置或内置 Agent 对话中修改全局记忆")
	}
	if op != "append" && op != "set" {
		return "", errors.New("全局记忆仅支持 get、append 和 set")
	}
	text, ok := args["content"].(string)
	if !ok || strings.TrimSpace(text) == "" {
		return "", errors.New("请提供记忆内容。清空全局记忆请在设置中操作")
	}
	text = m.redact(strings.TrimSpace(text))
	err := st.Write(func(s *State) error {
		if op == "append" && s.Settings.GlobalMemory != "" {
			text = s.Settings.GlobalMemory + "\n\n" + text
		}
		if err := setGlobalMemory(&s.Settings, text); err != nil {
			return err
		}
		memory = s.Settings.GlobalMemory
		return nil
	})
	if err != nil {
		return "", err
	}
	st.Changed("settings", "")
	st.Log("", "memory", "全局记忆已更新")
	return fmt.Sprintf("全局记忆已保存（%d 字），所有项目和全局会话从下一轮起生效。", utf8.RuneCountInString(memory)), nil
}
