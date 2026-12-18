"""Package signed app updates. Run after the native builds and macOS signing."""
import base64
import gzip
import hashlib
import io
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import tarfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

root = Path(__file__).resolve().parent
build = root / "desktop/build"
out = root / "out"
out.mkdir(exist_ok=True)
config = json.loads((root / "desktop/mygo.json").read_text(encoding="utf-8"))
version = config["version"]
if not re.fullmatch(r"\d{1,3}\.\d{1,3}\.\d{1,3}", version):
    raise ValueError("Invalid version")
updates = config["updates"]
date = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
secret = os.environ.pop("PH_CLIENT_SIGNING", "")
credentials = json.loads(base64.b64decode(secret, validate=True)) if secret else None
key_path = Path(os.getenv("PH_UPDATE_KEY", Path.home() / ".pilothouse-signing/mygo-update.key"))
key = base64.b64decode(credentials["update"] if credentials else key_path.read_bytes().strip(), validate=True)
public = base64.b64decode(updates["publicKey"], validate=True)
if len(key) != 64 or key[32:] != public:
    raise ValueError("Wrong updater signing key")
signer = Ed25519PrivateKey.from_private_bytes(key[:32])
verifier = Ed25519PublicKey.from_public_bytes(public)


def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()


def manifest(target, data):
    (out / f"update-{target}.json").write_text(json.dumps(
        dict(version=version, **data), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def bundle(target, paths):
    archive = out / f"pilothouse-{version}-{target}.tar.gz"
    # Set Unix permissions explicitly when cross-building on Windows.
    with archive.open("wb") as stream, gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as gz, \
            tarfile.open(fileobj=gz, mode="w") as tar:
        for file, name, mode in paths:
            data = file.read_bytes()
            entry = tarfile.TarInfo(name)
            entry.mode = mode
            entry.size = len(data)
            tar.addfile(entry, io.BytesIO(data))
    sha = digest(archive)
    signature = signer.sign(sha)
    verifier.verify(signature, sha)
    manifest(target, dict(date=date, url=updates["url"] + "/" + archive.name,
                          notes=os.getenv("PH_RELEASE_NOTES", ""),
                          size=archive.stat().st_size, signature=base64.b64encode(signature).decode()))


win = build / "windows-amd64"
mac = build / "darwin-universal"
app = mac / "Pilothouse.app"
exe = win / "Pilothouse.exe"
installer = f"pilothouse-setup-{version}-amd64.exe"
mac_zip = f"pilothouse-{version}-darwin-universal.zip"
apk = f"pilothouse-{version}.apk"
android = root / "android/app/build/outputs/apk/release"
meta = json.loads((android / "output-metadata.json").read_text(encoding="utf-8"))
package, = meta["elements"]
expected_apk = "app-release-unsigned.apk" if credentials else "app-release.apk"
if (meta["applicationId"] != config["identifier"] or package["versionName"] != version
        or package["outputFile"] != expected_apk or meta["variantName"] != "release"):
    raise ValueError("Rebuild the Android release")
with (app / "Contents/Info.plist").open("rb") as info:
    if plistlib.load(info)["CFBundleShortVersionString"] != version:
        raise ValueError("Rebuild the macOS app")
if not (app / "Contents/_CodeSignature/CodeResources").is_file():
    raise ValueError("Sign the macOS app before packaging")
for binary, target in [(exe, "windows-amd64"), (app / "Contents/MacOS/Pilothouse", "darwin-universal")]:
    data = binary.read_bytes()
    for marker in (updates["url"], updates["publicKey"], f"update-{target}.json", version):
        if marker.encode() not in data:
            raise ValueError(f"Missing update configuration for {target}")
if credentials:
    # The signing job only sees artifacts from this build. Never pass passwords as arguments.
    tool = os.getenv("PH_APKSIGNER", "apksigner")
    with tempfile.TemporaryDirectory() as tmp:
        store = Path(tmp) / "android.p12"
        store.write_bytes(base64.b64decode(credentials["keystore"], validate=True))
        subprocess.run([tool, "sign", "--ks", str(store), "--ks-type", "PKCS12",
                        "--ks-key-alias", "pilothouse", "--ks-pass", "env:PH_KEY_PASSWORD",
                        "--v4-signing-enabled", "false", "--out", str(out / apk), str(android / expected_apk)],
                       env={**os.environ, "PH_KEY_PASSWORD": credentials["password"]}, check=True)
    subprocess.run([tool, "verify", str(out / apk)], check=True)
else:
    shutil.copyfile(android / expected_apk, out / apk)
manifest("android", dict(versionCode=package["versionCode"], sha256=digest(out / apk).hex(),
                         size=(out / apk).stat().st_size, notes=os.getenv("PH_RELEASE_NOTES", "")))
shutil.copyfile(win / installer, out / installer)
bundle("windows-amd64", [(exe, exe.name, 0o755), (win / ".mygo-files", ".mygo-files", 0o644)])
mac_files = []
with zipfile.ZipFile(out / mac_zip, "w") as z:
    for file in sorted(app.rglob("*")):
        if file.is_symlink():
            raise ValueError("Unexpected symbolic link")
        if not file.is_file():
            continue
        name = file.relative_to(mac).as_posix()
        mode = 0o755 if name.endswith("/MacOS/Pilothouse") else 0o644
        mac_files.append((file, name, mode))
        entry = zipfile.ZipInfo(name)
        entry.create_system = 3
        entry.external_attr = (0o100000 | mode) << 16
        z.writestr(entry, file.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
bundle("darwin-universal", mac_files)

# Keep ZIP for older clients and Linux builders. A Mac can build the disk
# image directly, or another host can import the matching versioned DMG.
mac_download = mac_zip
mac_dmg = f"pilothouse-{version}-darwin-universal.dmg"
if sys.platform == "darwin":
    with tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / mac_dmg
        subprocess.run(["bash", root / "macos-dmg.sh", app, image], check=True)
        shutil.copyfile(image, out / mac_dmg)
    mac_download = mac_dmg
elif source := os.environ.get("PH_MAC_DMG"):
    image = Path(source).resolve()
    if image.name != mac_dmg:
        raise ValueError(f"Expected {mac_dmg}")
    with image.open("rb") as stream:
        stream.seek(-512, os.SEEK_END)
        if stream.read(4) != b"koly":
            raise ValueError("Invalid UDIF disk image")
    if image != (out / mac_dmg).resolve():
        shutil.copyfile(image, out / mac_dmg)
    mac_download = mac_dmg
if mac_download == mac_dmg:
    shutil.copyfile(out / mac_dmg, out / "pilothouse-macos-universal.dmg")

# Keep direct links stable without exposing a partially uploaded new version.
for filename, alias in [(installer, "pilothouse-windows-x64.exe"),
                        (mac_zip, "pilothouse-macos-universal.zip"),
                        (apk, "pilothouse-android.apk")]:
    shutil.copyfile(out / filename, out / alias)

html = (root / "downloads.html").read_text(encoding="utf-8")
for field, value in {"version": version, "android": apk, "windows": installer,
                     "mac": mac_download, "mac_format": Path(mac_download).suffix[1:].upper()}.items():
    html = html.replace("{{" + field + "}}", value)
(out / "index.html").write_text(html, encoding="utf-8")
files = [p for p in sorted(out.iterdir()) if p.is_file() and p.name != "SHA256SUMS"]
(out / "SHA256SUMS").write_text("".join(f"{digest(p).hex()}  {p.name}\n" for p in files),
                              encoding="ascii", newline="\n")
print("Prepared", version, "with", len(files), "files")
