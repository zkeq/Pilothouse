import assert from "node:assert/strict";
import { test } from "node:test";
import { boardTasks, durationText, elapsed, taskProgress } from "./src/lib/taskBoard.ts";
import { taskPreview } from "./src/lib/taskPreview.ts";

const now = Date.parse("2026-12-18T03:00:00Z");
const tasks = taskPreview(now);

test("only running jobs use local time, and durations do not wrap at midnight", () => {
  const [active,,queued,failed,completed] = tasks;
  assert.equal(durationText(elapsed(active, now)), "06:18");
  assert.equal(durationText(elapsed(active, now + 1000)), "06:19");
  assert.equal(durationText(elapsed(active, now + 90000000)), "25:06:18");
  assert.equal(elapsed(queued, now), null);
  assert.equal(elapsed(failed, now + 3600000), 73000);
  assert.equal(elapsed(completed, now), elapsed(completed, now + 5000));
  assert.equal(elapsed({...completed,startedAt:completed.finishedAt}, now), null);
  assert.equal(elapsed({...active,startedAt:"broken"}, now), null);
  assert.equal(elapsed({...active,startedAt:undefined}, now), null);
});

test("task progress respects the reported status and measurement", () => {
  assert.equal(taskProgress(tasks[2]), 0);
  assert.equal(taskProgress(tasks[3]), 46);
  assert.equal(taskProgress({...tasks[4],progress:55}), 100);
  assert.equal(taskProgress({...tasks[1],progress:101}), 100);
  assert.equal(taskProgress({...tasks[1],progress:undefined}), null);
});

test("summary counts and task order track the same filtered data", () => {
  const all=boardTasks(tasks,now,0,"","","active");
  assert.deepEqual(all.counts,{all:10,running:2,queued:1,success:5,failed:1,cancelled:1});
  assert.deepEqual(all.rows.slice(0,3).map(t=>t.status),["running","running","queued"]);
  assert.equal(boardTasks(tasks,now,0,"ocr","OCR-10247","recent").rows[0],tasks[1]);
  assert.equal(boardTasks(tasks,now,0,"","采样时间","recent").counts.failed,1);
  assert.equal(boardTasks(tasks,now+86400000,1,"","","recent").counts.all,0);
  assert.equal(boardTasks(tasks,now,0,"","","duration").rows[0],tasks[4]);
  assert.equal(tasks[0].status,"running");
});
