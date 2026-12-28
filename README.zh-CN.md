# Pomori

[English](README.md) | 简体中文

**Pomori** 是用 [MyGo](https://github.com/egoist/mygo) 制作的离线番茄钟，支持桌面端与移动端。应用内置字体与预渲染 3D 小番茄画面，无需账号或网络连接。

## 安装

前往 [Releases](https://github.com/futuretea/Pomori/releases) 下载对应平台安装包（所有产物校验值见 `SHA256SUMS.txt`）：

- **macOS（Apple Silicon / Intel 通用）**：下载 `.dmg` 后将 `Pomori.app` 拖入「应用程序」。发布包未做 Apple 公证，如系统提示无法验证开发者，请在「系统设置 → 隐私与安全性」中点击「仍要打开」，或在终端执行：
  ```sh
  xattr -dr com.apple.quarantine /Applications/Pomori.app
  ```
- **Windows（x64）**：解压 `*-windows-amd64.zip` 后运行 `Pomori.exe`（需系统自带或已安装 WebView2 Runtime）。
- **Linux（x64）**：按发行版选用 `.deb`、`.rpm` 或 `.tar.gz`（需系统安装 WebKitGTK）。
- **Android**：下载安装 `pomori-<version>.apk`（CI 配置正式 Keystore Secrets 后会同时发布上架 Google Play 用的 `.aab`）。
- **iOS**：始终提供 Xcode 模拟器包 `pomori-<version>-ios-simulator.zip`，配置 Apple 签名 Secrets 后同步提供真机 `pomori-<version>.ipa`。

> 注：Windows 与 Linux 安装包由 macOS 交叉编译生成，未在对应系统做实机运行验证。

## 功能与使用

- **计时节奏**：点击「开始专注」或按空格键开始，再按一次暂停。默认专注 25 分钟、短休息 5 分钟，每完成 4 个番茄安排 15 分钟长休息；到点后自动切换模式，等待准备好再开始下一段。正在计时或已暂停时，重置、跳过或切换模式会弹出确认，且不计入统计。
- **工具栏与设置**：右上角可开关到点提示音、查看今日及最近 7 天专注统计、调整各模式时长（1–90 分钟，不影响当前正在计时或已暂停的时段）、切换应用语言，以及开关「窗口置顶」（桌面端）、「计时保持亮屏」（移动端及支持 Wake Lock 的浏览器）与「减少动态效果」。界面自动跟随系统浅色 / 深色外观。
- **移动端支持（iOS / Android）**：适配竖屏与横屏双栏布局、刘海屏与底部手势条安全区、44px+ 触控热区、自适应系统状态栏样式、提示音加震动反馈，以及计时期间保持屏幕常亮。移动端切到后台被系统挂起期间不会发通知，切回前台会按原截止时间自动结算。
- **多语言支持**：内置 **English**、**简体中文**、**繁體中文**、**日本語**、**한국어**、**Français**、**Deutsch**。默认跟随系统语言，也可在「设置」中随时切换，应用界面与桌面通知同步生效（MyGo 原生框架菜单内置中/繁/英/日，其余语种回退英文）。
- **菜单栏 / 系统托盘与后台收起（桌面端）**：点击窗口关闭按钮会将 Pomori 收起到后台继续计时，不会退出进程；顶部菜单栏 / 系统托盘会显示自适应浅/深色的小番茄图标，计时或暂停时同步展示倒计时（macOS / Linux 直接在状态栏显示 `MM:SS`，全桌面端悬停提示同步显示）。点击托盘图标或 macOS Dock 图标可随时展开/收起窗口，右键菜单可切换显示或退出，也可通过 `⌘Q` 完全退出。
- **后台提醒与可靠性**：计时期间由 Go 侧原生定时器与保活机制兜底，窗口最小化、隐藏或被遮挡节流时仍可按时发送桌面通知、提示音和 macOS Dock 弹跳提醒（点击通知可恢复并聚焦窗口；macOS 首次发送通知时会请求授权）。兼容系统休眠唤醒与系统时钟调整；退出应用期间不发通知，重新打开会按截止时间恢复或结算。
- **本机存储与互动**：进度和统计仅保存在本机。移动鼠标时小番茄会随指针转头并产生分层视差，点击它可以打招呼；窗口隐藏或开启「减少动态效果」（应用内或系统级）时会暂停动效并释放离屏转头图像以降低资源占用。

## 开发与构建

需要 Go 1.27.3+、Node.js 22.12+ 与 npm。仓库中的 `.tool-versions` 使用本机已有的 Go 1.26.10 引导，Go 默认会按 `go.mod` 自动获取所需工具链。

```sh
npm ci
npm start       # 启动 MyGo 桌面开发窗口
npm run build   # 为当前平台构建离线应用（跳过 DMG）
```

在 Apple Silicon Mac 上，本地构建输出为 `build/darwin-arm64/Pomori.app`（`open build/darwin-arm64/Pomori.app`），未做 Apple 公证。`npm run dev` 仅在浏览器预览前端页面（`http://127.0.0.1:5173`），不包含原生通知、提示音、后台提醒和窗口置顶。

如需生成安装包、交叉编译桌面多平台或构建移动端，可直接使用 `go tool mygo build` / `go tool mygo dev`：

```sh
go tool mygo build -platform darwin/universal,linux/amd64,windows/amd64
go tool mygo dev -platform ios        # 需在 macOS 安装完整 Xcode 与 iOS 模拟器
go tool mygo dev -platform android    # 需安装 Android SDK / NDK
```

### 测试与检查

```sh
npm test                 # 前端计时器、场景、多语言与应用单测
go test ./...            # Go 原生后台提醒、语言服务与休眠/并发单测
go vet ./...
go tool mygo i18n check  # 校验多语言词条一致性
go tool mygo vet
```

修改 `locales/` 下的词条文件后，运行 `go tool mygo generate` 以更新 `locales/catalog_gen.go`。

### CI 与自动发版

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：在推送 `main` 与 PR 时运行全量测试、静态检查、`tea-guard`、Android `arm64` APK 构建与 iOS 模拟器构建。
- [`.github/workflows/release.yml`](.github/workflows/release.yml)：在推送 `v*` tag（或手动触发 `workflow_dispatch`）时自动构建 macOS、Windows、Linux、Android（`.apk`，正式签名时附带 `.aab`）与 iOS 模拟器（配置 Apple 签名时附带真机 `.ipa`）安装包，并生成 `SHA256SUMS.txt` 发布到 GitHub Release。
  - 可选 Android 正式签名 Secrets：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`（可选 `ANDROID_KEY_PASSWORD`）；未配置时仅发布 debug 签名 `.apk` 供侧载测试，配置不全时快速失败。
  - 可选 iOS 真机 `.ipa` 签名 Secrets：`APPLE_CERTIFICATE_P12_BASE64`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_PROVISIONING_PROFILE_BASE64`、`APPLE_TEAM_ID`（及可选仓库变量 `APPLE_DISTRIBUTION`，默认 `ad-hoc`）；配置不全时快速失败。

## 项目结构与资源

- `main.go` 与 `tray.go`：MyGo 窗口配置、桌面菜单栏/托盘倒计时（`Tray`）、关闭收起到后台生命周期、电源休眠监听、Go 侧后台提醒（`Bell`）与语言服务（`Locale`）。
- `locales/`：前后端共享多语言词条（`en`、`zh-Hans`、`zh-Hant`、`ja`、`ko`、`fr`、`de`）及 `mygo generate` 生成的 Go 访问器（`catalog_gen.go`）。
- `src/`：前端计时器（`timer.js`）、应用状态与统计（`app.js`）、多语言控制（`i18n.js`）、后台提醒桥接（`alarm.js`）、交互场景与按需图像解码（`scene.js`）及样式。
- `artwork/Pomori.blend`：角色原始 3D 模型（Blender 4.5）；应用运行时使用 `public/art/` 中的多角度 WebP 预渲染图与分层视差，不依赖 Blender。
- 内置字体为 `@fontsource-variable/nunito`，许可见 [public/Nunito-LICENSE.txt](public/Nunito-LICENSE.txt)。
