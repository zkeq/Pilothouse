import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const config = JSON.parse(readFileSync("desktop/mygo.json"));
const env = { ...process.env, VITE_CLIENT_VERSION: config.version };
const run = (...args) => execFileSync(process.execPath, args, { cwd: "../web", env, stdio: "inherit" });
run("node_modules/typescript/bin/tsc", "--noEmit");
run("node_modules/vite/bin/vite.js", "build", "--outDir", "../clients/desktop/dist", "--emptyOutDir");
// The native bundles never include the server installer or a staged update feed.
for (const name of ["install.sh", "install-agent.sh", "upgrade.sh"]) {
  rmSync("desktop/dist/" + name, { force: true });
}

const helm = readFileSync("helm.svg", "utf8");
function icon(path, size, viewBox, background = "") {
  const svg = helm.replace("0 0 48 48", viewBox).replace("<!-- background -->", background);
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(path, png);
}
const square = '<rect x="1" y="1" width="46" height="46" rx="12" fill="#18181b"/>';
icon("desktop/icon.png", 1024, "0 0 48 48", square);
for (const [density, scale] of Object.entries({mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4})) {
  const dir = "android/app/src/main/res/mipmap-" + density;
  mkdirSync(dir, { recursive: true });
  icon(dir + "/ic_launcher.png", 48 * scale, "0 0 48 48", square);
  icon(dir + "/ic_launcher_round.png", 48 * scale, "0 0 48 48", '<circle cx="24" cy="24" r="24" fill="#18181b"/>');
  icon(dir + "/ic_launcher_foreground.png", 108 * scale, "-5 -5 58 58");
}
