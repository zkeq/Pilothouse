import { readFileSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { PNG } from "pngjs";

const assets = "ios/App/App/Assets.xcassets";
const helm = readFileSync("helm.svg", "utf8");
function render(file, size, viewBox) {
  const svg = helm.replace("0 0 48 48", viewBox);
  const bitmap = new Resvg(svg, { background: "#18181b", fitTo: { mode: "width", value: size } }).render();
  // Store true RGB. App Store icons must have no alpha channel, even if opaque.
  const image = { width: size, height: size, data: bitmap.pixels };
  writeFileSync(assets + "/" + file, PNG.sync.write(image, { colorType: 2 }));
}
render("AppIcon.appiconset/AppIcon-512@2x.png", 1024, "0 0 48 48");
for (const [suffix, size] of [["-2", 768], ["-1", 1536], ["", 2304]]) {
  render("Splash.imageset/splash-2732x2732" + suffix + ".png", size, "-168 -168 384 384");
}

const project = "ios/App/App.xcodeproj/project.pbxproj";
const { version } = JSON.parse(readFileSync("desktop/mygo.json"));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid iOS version");
const settings = readFileSync(project, "utf8");
const updated = settings.replace(/MARKETING_VERSION = [\d.]+;/g, "MARKETING_VERSION = " + version + ";");
if (updated !== settings) writeFileSync(project, updated);
