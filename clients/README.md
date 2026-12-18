# Pilothouse 客户端

[下载 Android、Windows 和 macOS 客户端](https://server.dev-tool.cool/clients/) · [iOS 通过 TestFlight 加入测试](https://testflight.apple.com/join/T81B5MzK)

客户端内置本地网页资源，首次打开时用已有连接码或地址与密钥登录。建议通过 HTTPS 连接。登录凭据不会打包进客户端。

直接下载 [Windows x64](https://server.dev-tool.cool/clients/pilothouse-windows-x64.exe)、[macOS 通用版](https://server.dev-tool.cool/clients/pilothouse-macos-universal.zip) 或 [Android APK](https://server.dev-tool.cool/clients/pilothouse-android.apk)。`release.py` 会在生成每个版本时更新这三个固定地址，同时保留带版本号的文件供校验和回退。

「总控台 → 系统健康总览」展示各项目的资源依赖、服务器用量和流量趋势。总览可见时每 15 秒刷新服务器和容器读数，离开页面后停止。若不支持实时采样，显示最近采集的数值和时间。

「设置 → 界面缩放」将比例保存在当前设备。Android 支持 80% 至 120%，桌面端支持 80% 至 150%。「设置 → 客户端更新」可手动检查版本。客户端也会在启动后和日常使用中自动检查。Android 下载后会核对 SHA-256、包名、版本和签名，安装时需要系统确认。桌面端由 MyGo 校验 Ed25519 签名并执行更新。

### 客户端更新

启动后自动检查版本，也可以在「设置 → 客户端更新」手动检查。发现新版会显示更新说明，点击「下载更新」才会下载安装包。弹窗显示已下载大小和进度，下载过程中可取消。校验通过后，桌面端可立即重启或下次启动生效，Android 点击「立即安装」再由系统确认。首次从旧版升级时仍使用旧版更新界面。

客户端按设备时区选择下载顺序。UTC+8 先尝试 CNB，其余时区先尝试 GitHub。仓库未提供新版时继续检查另一仓库和官网。下载中断后仅切换至同一版本的其他来源，使用对应的清单重新校验。签名不匹配时停止安装。

## 自动签名

发布稳定版本标签时，GitHub 和 CNB 各自构建并签署本次生成的 APK 和桌面更新包。仅签名步骤读取 `PH_CLIENT_SIGNING`。缺少配置时发布停止。

- GitHub 在仓库的 Actions Secrets 中配置同名密钥。
- CNB 在私有密钥仓库中配置同名字段，使用 `allow_slugs` 限定发布仓库。自行部署时修改 `.cnb.yml` 中的 `imports` 地址。
- 值为 UTF-8 JSON 的单行 Base64，字段为 `keystore`（PKCS12 文件的 Base64）、`password`（密钥库密码）和 `update`（MyGo 更新私钥的 Base64）。请仅在可信设备生成和导入，限制可创建发布标签及修改工作流的人员。

## 构建

版本号、桌面更新公钥和更新地址在 `desktop/mygo.json`。每次发布前递增版本号，使用三段数字，每段小于 1000。Android 版本号采用 major × 1000000 + minor × 1000 + patch。

1. 安装 Node.js 22 或更新版本。分别在 `web/` 和 `clients/` 运行 `npm ci`。
2. Android 需要 JDK 21、Android SDK 36 和 Gradle 8.14.3（可用自带 wrapper）。设置 `JAVA_HOME`、`ANDROID_HOME`，如使用本机 Gradle，请设置 `GRADLE_HOME` 并将 bin 加入 PATH。设置 `PH_KEYSTORE` 为发布密钥库的绝对路径，别名为 pilothouse，库和密钥使用同一密码，由 `PH_KEY_PASSWORD` 提供。在 `clients/` 运行 `npm run android`。用 Android SDK 的 `apksigner verify --verbose --print-certs` 验证 `android/app/build/outputs/apk/release/app-release.apk` 并与上一版核对证书。
3. 桌面端需要 Go 1.27.3 工具链。在 Linux 上交叉构建 Windows 安装器时，先安装 NSIS 并确认 `makensis -VERSION` 能输出版本。在 `clients/` 运行 `npm run desktop`，生成 Windows x64 安装包和 macOS 通用应用。发布前签署 macOS 应用。Windows 交叉构建可用 `rcodesign sign desktop/build/darwin-universal/Pilothouse.app` 临时签名。正式分发建议使用 Apple Developer ID 和公证，以及 Windows 代码签名证书。桌面更新包有独立的签名，与操作系统代码签名分开。
4. 用 Python 3.11 及以上并安装 cryptography。设置 `PH_UPDATE_KEY` 指向 MyGo 私钥文件，默认位置为用户目录的 `.pilothouse-signing/mygo-update.key`。可用 `PH_RELEASE_NOTES` 指定更新说明。运行 `python release.py`，将已签名的客户端、下载页、更新包、清单和校验值写入 `out/`。不要将密钥、密码或产物提交到仓库。

本机的 Android 发布库保存在用户目录的 `.pilothouse-signing/android.p12`，`android.dpapi` 的解密依赖原 Windows 账户。换机前另行安全备份密钥库、密码和桌面更新私钥。不要重新生成密钥覆盖现有身份。

## 发布到现有静态站

从仓库根目录使用 PowerShell 7，确保已通过 Netlify CLI 登录并链接到正确的站点。

```powershell
$names = (Get-ChildItem -LiteralPath clients/out -File).Name
./clients/publish.ps1 -Names $names
# Inspect the draft, then supply the verified deployment ID.
./clients/publish.ps1 -Names $names -Promote <draft-id>
node scripts/retain-clients.mjs --verify
```

发布脚本仅更新 `/clients/` 下允许的文件，同时校验原有站点内容。此后正式站点构建会在完成 Linux 二进制打包后从线上取回已发布客户端并核对校验值，避免将客户端打进服务端或在部署网页时丢失下载。若需回滚，请还原上一个经过验证的完整静态部署。客户端拒绝安装比当前版本更低的更新。
