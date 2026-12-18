// Static deploys replace the entire tree. Keep signed downloads separate
// from the SPA embedded in server binaries. CI caches by verified content.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const {updates} = JSON.parse(readFileSync(new URL("../clients/desktop/mygo.json", import.meta.url)));
const verify = process.argv.includes("--verify");
const cache = process.env.PH_DOWNLOAD_CACHE;
if (cache) mkdirSync(cache, {recursive:true});
const curl = promisify(execFile);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function retain(folder, allowed, required) {
  const dest = new URL("../web/dist/" + folder + "/", import.meta.url);
  const base = new URL("/" + folder + "/", updates.url);
  const download = async name => {
    const url = new URL(name === "index.html" ? "" : name, base);
    const {stdout} = await curl(process.platform === "win32" ? "curl.exe" : "curl",
      ["--fail", "--silent", "--show-error", "--retry", "3", "--max-time", "180", "--proto", "=https", url.href],
      {maxBuffer: 128 * 1024 * 1024, encoding: "buffer"});
    return stdout;
  };
  const list = await download("SHA256SUMS");
  const entries = new Map();
  for (const line of list.toString("utf8").trimEnd().split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  ([0-9a-z.-]+)$/.exec(line);
    if (!match || !allowed.test(match[2]) || entries.has(match[2])) throw new Error("Invalid " + folder + " release index");
    entries.set(match[2],match[1]);
  }
  for (const name of required) {
    if (!entries.has(name)) throw new Error("Missing release file: " + name);
  }
  if (!verify) mkdirSync(dest, {recursive:true});
  const queue = entries.entries();
  async function worker() {
    for (const [name, sha] of queue) {
      let bytes;
      if (cache) {
        try { bytes = readFileSync(join(cache, sha)); }
        catch (err) { if (err.code !== "ENOENT") throw err; }
      }
      if (!bytes || digest(bytes) !== sha) {
        bytes = await download(name);
        if (digest(bytes) !== sha) throw new Error("Digest mismatch: " + name);
        if (cache) writeFileSync(join(cache, sha), bytes);
      }
      if (verify) {
        if (!bytes.equals(readFileSync(new URL("../clients/out/" + name, import.meta.url)))) throw new Error("Local mismatch: " + name);
      } else writeFileSync(new URL(name,dest), bytes);
      console.log("Verified", name);
    }
  }
  await Promise.all(Array.from({length:4}, worker));
  if (folder === "releases") {
    const version = await download("VERSION");
    if (!/^\d+\.\d+\.\d+-\d{12}$/.test(version.toString().trim())) throw new Error("Invalid server version");
    writeFileSync(new URL("VERSION",dest), version);
  }
  if (!list.equals(await download("SHA256SUMS"))) throw new Error(folder + " release changed during build");
  if (!verify) writeFileSync(new URL("SHA256SUMS",dest), list);
}

const servers = process.argv.includes("--include-servers");
if (servers && verify) throw new Error("Use --verify for client verification only");
const required = ["index.html","update-android.json","update-darwin-universal.json","update-windows-amd64.json"];
if (servers) required.push("pilothouse-android.apk","pilothouse-windows-x64.exe","pilothouse-macos-universal.dmg");
await retain("clients", /^(pilothouse-[0-9a-z.-]+\.(?:apk|zip|dmg|exe|tar\.gz)|update-(?:android|darwin-universal|windows-amd64)\.json|index\.html)$/, required);
if (servers) {
  const arches = "386 amd64 arm armv6 armv7 arm64 loong64 mips mipsle mips64 mips64le ppc64 ppc64le riscv64 s390x";
  await retain("releases", /^pilothouse-linux-[a-z0-9]+$/, arches.split(" ").map(arch => "pilothouse-linux-" + arch));
}
