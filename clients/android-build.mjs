import { execFileSync } from "node:child_process";

if (!process.env.PH_KEYSTORE || !process.env.PH_KEY_PASSWORD) {
  throw new Error("PH_KEYSTORE and PH_KEY_PASSWORD are required for a signed APK");
}
const win = process.platform === "win32";
const local = !!process.env.GRADLE_HOME;
const command = win ? (local ? "gradle.bat" : "gradlew.bat") : (local ? "gradle" : "sh");
const args = !win && !local ? ["gradlew"] : [];
execFileSync(command, [...args, "--no-daemon", ":app:assembleRelease"], {
  cwd: "android", shell: win, stdio: "inherit"
});
