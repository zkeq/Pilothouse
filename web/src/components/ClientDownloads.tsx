import { Download } from "lucide-react";
import { PUBLIC_SITE } from "../lib/conn";

const downloadsBase = import.meta.env.VITE_CLIENT_DOWNLOAD_BASE || PUBLIC_SITE + "/clients";
const platforms = [
  { id: "windows", name: "Windows", detail: "x64 · EXE", file: "pilothouse-windows-x64.exe" },
  { id: "macos", name: "macOS", detail: "通用版 · DMG", file: "pilothouse-macos-universal.dmg" },
  { id: "android", name: "Android", detail: "安卓 · APK", file: "pilothouse-android.apk" },
  { id: "ios", name: "iOS", detail: "TestFlight", url: "https://testflight.apple.com/join/T81B5MzK" },
];

export function ClientDownloads({ showTitle = true }: { showTitle?: boolean }) {
  return <nav className="client-downloads" aria-label="下载客户端">
    {showTitle && <h2><Download size={16} aria-hidden="true" />下载客户端</h2>}
    {platforms.map(({id, name, detail, file, url}) => (
      <a key={id} href={url ?? downloadsBase + "/" + file} download={file ? true : undefined}
         target={url ? "_blank" : undefined} rel={url ? "noopener noreferrer" : undefined}>
        <svg width="26" height="26" aria-hidden="true"><use href={"/platforms.svg#" + id} /></svg>
        <span>{name}</span><small>{detail}</small>
      </a>
    ))}
  </nav>;
}
