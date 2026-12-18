import type { Task } from "./types";

// Only used by the local empty-state preview. These never enter the query cache.
export function taskPreview(now: number): Task[] {
  const examples: [string, string, Task["status"], number, string, number, number][] = [
    ["环境影响报告书审核", "review", "running", 68, "正在核对污染物排放清单，已检查 17 / 25 个章节", 378, 4],
    ["附件文字识别", "ocr", "running", 35, "识别第 28 / 80 页，正在提取表格与图注", 92, 12],
    ["建设项目报告表复核", "review", "queued", 0, "材料已就绪，等待分配审核容器", 0, 32],
    ["监测数据解析", "document", "failed", 46, "第 3 个工作表缺少采样时间，无法生成监测记录", 73, 81],
    ["报告书一致性校验", "review", "success", 100, "已核对 12 处引用，发现 2 处需要复核", 413, 257],
    ["扫描件文字识别", "ocr", "success", 100, "已识别 36 页，提取 7 张表格", 98, 645],
    ["工程分析章节审核", "review", "cancelled", 24, "上传了新版本，已取消本次审核", 117, 925],
    ["文档目录提取", "document", "success", 100, "共提取 8 个章节、42 个小节", 13, 1245],
    ["固体废物清单检查", "review", "success", 100, "已完成 16 项检查，审核结果已生成", 285, 2273],
    ["表格与附图归档", "document", "success", 100, "已整理 18 份附件，归档完成", 54, 3617],
  ];
  const stamp = (ago: number) => new Date(now - ago * 1000).toISOString();
  return examples.map(([name,group,status,progress,message,seconds,ago],i) => ({
    projectId: "preview", id: "sample-" + i, externalId: group + "-" + (10248-i),
    name, group, status, progress, message, updatedAt: stamp(ago),
    startedAt: status === "queued" ? undefined : stamp(seconds + (status === "running" ? 0 : ago)),
    finishedAt: status === "queued" || status === "running" ? undefined : stamp(ago),
  }));
}
