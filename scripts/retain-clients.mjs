// Netlify deploys replace the entire file tree. Carry the current public
// release forward after embedding the SPA, never into the Linux executables.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const {updates} = JSON.parse(readFileSync(new URL("../clients/desktop/mygo.json", import.meta.url)));
const verify = process.argv.includes("--verify");
const dest = new URL("../web/dist/clients/", import.meta.url);
const local = new URL("../clients/out/", import.meta.url);
const download = name => {
  const url = updates.url + "/" + (name === "index.html" ? "" : name);
  const bytes = execFileSync(process.platform === "win32" ? "curl.exe" : "curl",
    ["--fail", "--silent", "--show-error", "--retry", "2", "--max-time", "100", "--proto", "=https", url],
    {maxBuffer: 128 * 1024 * 1024});
  if (verify && !bytes.equals(readFileSync(new URL(name,local)))) throw new Error("Local mismatch: " + name);
  return bytes;
};
const list = download("SHA256SUMS");
const entries = new Map();
for (const line of list.toString("utf8").trimEnd().split(/\r?\n/)) {
  const match = /^([0-9a-f]{64})  (pilothouse-[0-9a-z.-]+\.(?:apk|zip|dmg|exe|tar\.gz)|update-(?:android|darwin-universal|windows-amd64)\.json|index\.html)$/.exec(line);
  if (!match || entries.has(match[2])) throw new Error("Invalid client release index");
  entries.set(match[2],match[1]);
}
for (const name of ["index.html","update-android.json","update-darwin-universal.json","update-windows-amd64.json"]) {
  if (!entries.has(name)) throw new Error("Missing client release file: " + name);
}
if (!verify) mkdirSync(dest, {recursive:true});
for (const [name, sha] of entries) {
  const bytes = download(name);
  if (createHash("sha256").update(bytes).digest("hex") !== sha) throw new Error("Digest mismatch: " + name);
  console.log("Verified", name);
  if (!verify) writeFileSync(new URL(name,dest), bytes);
}
if (!verify) writeFileSync(new URL("SHA256SUMS",dest), list);
if (!list.equals(download("SHA256SUMS"))) throw new Error("Client release changed during build");
