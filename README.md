# FLiNG Vault · 风灵月影修改器库

在 Windows 上搜索、下载和管理 [FLiNG（风灵月影）修改器](https://flingtrainer.com/)。首次同步后可以离线搜索，按 **Ctrl+Shift+F** 打开快捷面板，输入游戏名后按 Enter 启动已安装的修改器。

[![Release](https://img.shields.io/github/v/release/cxk-lc/fling-vault)](https://github.com/cxk-lc/fling-vault/releases/tag/v1.0.3) [![Downloads](https://img.shields.io/github/downloads/cxk-lc/fling-vault/total)](https://github.com/cxk-lc/fling-vault/releases) ![Windows 10/11 x64](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078D6) [![License](https://img.shields.io/badge/license-MIT-3DA639)](LICENSE)

## [下载 v1.0.3](https://github.com/cxk-lc/fling-vault/releases/tag/v1.0.3)

| Windows x64 | 大小 | 适用场景 |
| --- | ---: | --- |
| [安装版](https://github.com/cxk-lc/fling-vault/releases/download/v1.0.3/FLiNG.Vault-1.0.3-x64.exe) | 78.0 MiB | 日常使用或覆盖升级，可选择安装目录，创建桌面和开始菜单快捷方式。 |
| [便携版](https://github.com/cxk-lc/fling-vault/releases/download/v1.0.3/FLiNG.Vault-1.0.3-portable.exe) | 77.7 MiB | 免安装，双击运行。与安装版在同一 Windows 账户下可能共用设置和库记录。 |

**从 v1.0.1 升级**　先从托盘退出应用，备份下方的数据目录和下载目录，再用同一 Windows 账户直接运行新版安装包。**不要先卸载旧版**，旧版卸载器会清理默认库。若安装器提示旧版文件不完整，请先检查原安装目录。

两个包均未签名。请从本仓库的 GitHub Releases 下载，核对文件名和 SHA-256 后再运行。

<details>
<summary>查看 SHA-256 和校验方法</summary>

```text
3af88d73a91a4a064c95b47517f82854c1b11edae2d0518a225967053545b86e  FLiNG.Vault-1.0.3-x64.exe
f6d6f559fdc3c4dc6546034f73851cf7db5dff70dfcac79e8fa83112aacf82eb  FLiNG.Vault-1.0.3-portable.exe
```

在下载文件所在文件夹打开 PowerShell，运行下面的命令，对照所下载版本的哈希值。

```powershell
Get-FileHash -Algorithm SHA256 -Path '.\FLiNG.Vault-1.0.3-*.exe'
```

</details>

[更新日志](CHANGELOG.md) · [回归测试记录](docs/regression-1.0.3.md) · [历史版本](https://github.com/cxk-lc/fling-vault/releases)

> **English** · An unofficial Windows client for FLiNG Trainer. Search offline after the first sync, check for updates in batches, and press **Ctrl+Shift+F** to launch installed trainers. Back up your library before upgrading or uninstalling.

![v1.0.3 主界面示例，按游戏名搜索和筛选修改器](docs/assets/app-overview.png)

## 使用指南

1. **查找游戏**　首次打开时联网同步目录。按 `/` 聚焦搜索框，输入英文游戏名。搜索结果优先显示连续匹配，同分时按所选字段排序。
2. **下载和管理**　点击卡片查看版本和快捷键表。下载准备和传输阶段都可以取消。安装后可添加收藏、分类标签和备注。
3. **启动**　点击「启动修改器」，或按 `Ctrl+Shift+F` 唤出快捷面板，用方向键选择并按 Enter。默认请求管理员权限，取消授权后不会反复弹窗。
4. **修改热键**　打开设置，点击「快捷启动热键」并直接按下组合键，按 Esc 取消录制。保存成功后生效。注册失败时保留原热键。
5. **检查更新**　每批最多核验 100 项。缺失的项目会单独提示，安装成功后才更新本地版本记录。同步目录缺页时保留上次完整缓存。

<details>
<summary>查看下载目录和热键设置示例</summary>

![v1.0.3 设置示例，实际路径随 Windows 账户和系统设置变化](docs/assets/settings.png)

</details>

## 下载位置与备份

| 内容 | 默认位置 |
| --- | --- |
| 新下载的修改器 | Windows 系统下载目录下的 `FLiNG Vault\<slug>\`，首次下载时创建，跟随系统目录重定向。 |
| 自选目录和旧版文件 | 已选的自定义目录保持不变。已有文件不会自动搬移，旧版默认文件仍在 `%APPDATA%\FLiNG Vault\library\`。 |
| 设置和库索引 | `%APPDATA%\FLiNG Vault\data\`，包含设置、已安装记录、收藏、标签、备注和目录缓存。 |

**主动卸载安装版会清理用户数据目录**，包括旧版默认库和索引。存放在清理范围以外的下载文件会保留。备份时请同时复制 `data`、旧版 `library`（如有）和实际下载目录到应用目录以外。恢复前退出程序，按原路径放回文件，库索引使用绝对路径。

## 开发与构建

使用 Windows x64、Node.js 22 或 24 和 npm。界面使用 React 18、TypeScript 和 Vite，Electron 33 主进程由 esbuild 打包，electron-builder 生成安装版和便携版。

```powershell
npm ci
npm run dev
```

在独立终端运行检查和构建命令。

```powershell
npm run typecheck
npm test
npm run build
npm run dist
```

产物位于 `release/`。若 Electron 被当作 Node 启动，请在当前 PowerShell 会话运行 `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue` 后重试。

## 目录结构

```
├── electron/          主进程：main / preload / services（http·site·library·installer·launcher）
├── src/               渲染层：App / components / views / state / styles
├── scripts/           dev.mjs（开发启动）、build-electron.mjs（打包主进程）、cdp.mjs（调试桥）
├── build/             应用与托盘图标
├── docs/              产品设计 / 技术方案 / 验收清单 / 自测报告
└── electron-builder.yml
```

## 脚本

| 命令                                      | 作用                                    |
| --------------------------------------- | ------------------------------------- |
| `npm run dev`                           | 开发模式                                  |
| `npm run build`                         | 构建渲染层 + 主进程到 `dist/`、`dist-electron/` |
| `npm start`                             | 用构建产物启动                               |
| `npm run typecheck`                     | TypeScript 检查（无输出即通过）                 |
| `npm test` 或 `npm run smoke` | 离线回归，使用临时目录及模拟响应，不运行下载程序。 |
| `npm run test:ui` | 构建后启动两个隐藏的 Electron 窗口，验证实际界面、IPC 和状态。 |
| `npm run test:packaged` | 在 `npm run dist` 之后直接加载 `release/win-unpacked/resources/app.asar` 重跑界面回归。 |
| `npm run test:installer` | Windows 专用。使用随机测试产品名和 GUID 验证覆盖安装与卸载，结束后清理测试数据。 |
| `npm run smoke:live` | 联网同步并在临时库下载、验证、检查更新和移除《影之刃零》。不执行下载程序。 |
| `npm run smoke -- "Phantom Blade Zero"` | 兼容原来的指定游戏命令。显式传入游戏名时运行隔离的联网测试。 |
| `npm run dist`                          | 打包 NSIS + portable 到 `release/`       |

## 免责声明

本项目是非官方的第三方客户端，与 flingtrainer.com 及 FLiNG 本人无任何关联。

- 程序只调用该站**公开可访问**的页面与接口，用于展示目录并把修改器下载到用户本机；
- 仓库**不包含也不分发**任何修改器文件，所有 exe 均由用户从源站获取；
- 修改器版权归原作者所有；请遵守源站条款与当地法律，仅用于单机游戏，不得用于联机作弊或商业用途；
- 使用本工具产生的任何后果由使用者自行承担。

## 许可

[MIT](LICENSE)
