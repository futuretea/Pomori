# Pomori

[English](README.md) | 简体中文

**Pomori** 是用 [MyGo](https://github.com/egoist/mygo) 制作的离线番茄钟，支持桌面端与移动端。应用内置字体与预渲染 3D 小番茄画面，无需账号或网络连接；普通用户直接下载安装包即可使用，无需安装任何开发工具。

## 安装

请仅从本仓库官方 [Releases](https://github.com/futuretea/Pomori/releases) 页面下载对应平台安装包（文件名中的 `<version>` 为实际版本号，例如 `0.3.0`）：

- **macOS（macOS 13.0 Ventura 及以上，可在屏幕左上角「 → 关于本机」查看；Apple Silicon M1–M4 / Intel 通用）**：直接下载唯一的通用安装包 `pomori-<version>.dmg`，双击打开后将 `Pomori.app` 拖入「应用程序」即可。
  - **为什么会出现「无法验证开发者」与首次打开方式（普通用户无需终端）**：公开发布版本由 CI 自动构建，仅含本地临时签名（ad-hoc），未购置 Apple Developer ID 开发者签名与付费公证（Apple 公证是独立于代码签名的官方安全审核流程），因此 macOS 首次打开可能弹出「无法验证开发者」拦截提示——这表示软件未经 Apple 官方审核，并不等同于检测到恶意程序。只要确认安装包直接下载自本仓库官方 Releases 页面（普通用户**无需**执行终端校验；若你执行了下方的可选校验，还须确认输出中明确出现你所下载文件对应的 `pomori-<version>.dmg: OK`），优先通过图形界面在「系统设置 → 隐私与安全性」中点击「仍要打开」即可。
  - **可选：文件完整性校验与终端备选方式（普通用户可跳过）**：如需在安装前额外核验下载文件未被传输篡改，可将同版本的 `SHA256SUMS.txt` 下载到与 `.dmg` 相同的文件夹，在该目录运行：
    ```sh
    shasum -a 256 -c SHA256SUMS.txt --ignore-missing
    ```
    校验通过须在输出中明确看到与所下载文件完全对应的 `pomori-<version>.dmg: OK`（校验通过仅证明与本次官方 Release 产物一致，不等同于 Apple 安全审核）；**若未出现该行（例如文件名被浏览器改名或目标文件未被校验）、输出 `FAILED` 或文件来源存疑，请立即停止安装并删除文件，切勿继续打开或解除隔离。** 仅作为熟悉终端用户的备选，在确认来自官方 Releases（若做了校验须已看到对应的 `pomori-<version>.dmg: OK`）后，也可执行以下命令移除 `/Applications/Pomori.app` 这份副本的下载隔离标记，替代系统设置中的「仍要打开」（执行后不会自动恢复原隔离标记，系统将不再对该副本触发首次隔离拦截）：
    ```sh
    xattr -dr com.apple.quarantine /Applications/Pomori.app
    ```
- **Windows（x64）**：解压 `pomori-<version>-windows-amd64.zip` 后运行 `Pomori.exe`（需系统自带或已安装 WebView2 Runtime）。
- **Linux（x64）**：按发行版选用 `.deb`、`.rpm` 或 `.tar.gz`（需系统安装 WebKitGTK）。
- **Android**：下载安装 `pomori-<version>.apk`（CI 配置正式 Keystore Secrets 后会同时发布上架 Google Play 用的 `.aab`）。
- **iOS**：本仓库 Releases 默认仅提供 Xcode 模拟器包 `pomori-<version>-ios-simulator.zip`；仅当仓库配置 Apple 签名 Secrets 时才会同步附带真机 `pomori-<version>.ipa`（默认 `ad-hoc` 分发），因此通过本仓库 Releases 暂不默认提供普通 iPhone 可直接安装的真机包。

> 注：Windows 与 Linux 安装包由 macOS 交叉编译生成，未在对应系统做实机运行验证。

## 功能与使用

- **计时节奏**：点击「开始专注」或按空格键开始，再按一次暂停。默认专注 25 分钟、短休息 5 分钟，每完成 4 个番茄安排 15 分钟长休息；到点后自动切换模式，等待准备好再开始下一段。中途暂停后再继续并完整结束的专注会正常计入统计；正在计时或已暂停时，重置、跳过或切换模式会弹出确认，确认后进度清零且无法恢复、不计入今日统计。
- **工具栏与设置**：右上角喇叭图标可即时开关到点提示音（仅控制提示音，不影响系统通知设置）；柱状图图标与底部「今日专注」按钮均可查看今日专注时长、今日完成番茄数及近七天每日分钟数；齿轮图标可打开「设置」，调整各模式时长（1–90 分钟，不影响当前正在计时或已暂停的时段）、切换应用语言，以及开关「窗口置顶」（桌面端）、「计时保持亮屏」（移动端及支持 Wake Lock 的浏览器）与「减少动态效果」。修改设置项后需点击「保存设置」生效，直接关闭弹窗会放弃未保存修改。界面自动跟随系统浅色 / 深色外观。
- **移动端支持（iOS / Android）**：适配竖屏与横屏双栏布局、刘海屏与底部手势条安全区、44px+ 触控热区、自适应系统状态栏样式、提示音加震动反馈，以及计时期间保持屏幕常亮。移动端切到后台被系统挂起期间不会发通知，切回前台会按原截止时间自动结算。
- **多语言支持**：内置 **English**、**简体中文**、**繁體中文**、**日本語**、**한국어**、**Français**、**Deutsch**。默认跟随系统语言，也可在「设置」中随时切换，应用界面与桌面通知同步生效（MyGo 原生框架菜单内置中/繁/英/日，其余语种回退英文）。
- **菜单栏 / 系统托盘与后台收起（桌面端）**：点击窗口关闭按钮会将 Pomori 收起到后台继续计时，不会退出进程；顶部菜单栏 / 系统托盘会显示自适应浅/深色的小番茄图标，计时或暂停时同步展示倒计时（macOS / Linux 直接在状态栏显示 `MM:SS`，全桌面端悬停提示同步显示）。点击托盘图标或 macOS Dock 图标可随时展开/收起窗口，右键菜单可切换显示或退出，也可通过 `⌘Q` 完全退出。
- **后台提醒与可靠性**：计时期间由 Go 侧原生定时器与保活机制兜底，窗口最小化、隐藏或被遮挡节流时仍可按时发送桌面通知、提示音和 macOS Dock 弹跳提醒（点击通知可恢复并聚焦窗口；macOS 首次发送通知时会请求授权）。兼容系统休眠唤醒与系统时钟调整；退出应用期间不发通知，重新打开会按截止时间恢复或结算。
- **本机存储、卸载与互动**：进度和统计仅保存在本机。macOS 卸载请先通过 `⌘Q` 或顶部菜单栏右键完全退出 Pomori，再将「应用程序」中的 `Pomori.app` 移至废纸篓；如需同时清除本地记录，请在完全退出后于访达按 `⌘⇧G`（「前往文件夹」）分别定位并手动删除 `~/Library/WebKit/dev.futuretea.pomori` 与 `~/Library/Preferences/dev.futuretea.pomori.plist`（路径开头的 `~` 会自动指向你的当前用户主目录，无需手动替换用户名；**注意：删除后全部历史专注记录与偏好设置将被永久清除且无法恢复**）。移动鼠标时小番茄会随指针转头并产生分层视差，点击它可以打招呼；窗口隐藏或开启「减少动态效果」（应用内或系统级）时会暂停动效并释放离屏转头图像以降低资源占用。

## 开发与构建

> 以下内容仅面向从源码开发、测试或打包的贡献者；从 Releases 下载安装包的普通用户无需安装 Go、Node.js 或 MyGo，可直接跳过。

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
