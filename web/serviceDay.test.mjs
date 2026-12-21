import assert from "node:assert/strict";
import test from "node:test";
import { serviceDayState } from "./src/lib/serviceDay.ts";

const sample = (warn, down) => ({ day: 1, ok: 285, warn, down });

test("one to three non-OK samples only show yellow on inspection", () => {
  for (let issues = 1; issues <= 3; issues++) {
    for (let warn = 0; warn <= issues; warn++) {
      const day = Object.freeze(sample(warn, issues - warn));
      assert.equal(serviceDayState(day), "ok");
      assert.equal(serviceDayState(day, true), "warn");
    }
  }
});

test("from the fourth issue the day's severity stays visible", () => {
  for (const inspecting of [false, true]) {
    assert.equal(serviceDayState(sample(4, 0), inspecting), "warn");
    assert.equal(serviceDayState(sample(0, 4), inspecting), "down");
    assert.equal(serviceDayState(sample(2, 2), inspecting), "down");
    assert.equal(serviceDayState(sample(0, 0), inspecting), "ok");
    assert.equal(serviceDayState(undefined, inspecting), "unknown");
  }
});
