import { test } from "node:test";
import assert from "node:assert/strict";
import { activeConnection, openLoginLink } from "./src/lib/conn.ts";

test("embedded login scrubs the fragment before one same-origin exchange", async () => {
  const storage = new Map();
  const origin = "http://127.0.0.1:7711";
  const ticket = "a".repeat(48);
  const page = { origin, pathname: "/connect", hash: "#login=" + ticket };
  const changes = [];
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value)
  } });
  globalThis.location = page;
  globalThis.history = { replaceState: (_, __, path) => {
    changes.push(path);
    Object.assign(page, { pathname: path.split("?")[0], hash: "" });
  } };
  let calls = 0;
  globalThis.fetch = async (path, options) => {
    calls++;
    assert.equal(page.hash, "");
    assert.equal(path, "/api/login/exchange");
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).ticket, ticket);
    return { ok: true, json: async () => ({
      token: "ph_web_test", expiresAt: Math.floor(Date.now()/1000)+60, name: "Local"
    }) };
  };
  await Promise.all([openLoginLink(), openLoginLink()]);
  assert.equal(calls, 1);
  assert.deepEqual(changes, ["/connect", "/"]);
  assert.equal(activeConnection().url, origin);
  assert.ok(!JSON.stringify([...storage.values()]).includes(ticket));
  Object.assign(page, { pathname: "/connect", hash: "#login=bad" });
  await openLoginLink();
  assert.equal(calls, 1);
  assert.equal(changes.at(-1), "/connect?login=failed");
});
