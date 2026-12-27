# FLiNG Vault 1.0.3 回归记录

2026-12-27，Windows x64，[v1.0.3 发布包](https://github.com/cxk-lc/fling-vault/releases/tag/v1.0.3)，未签名。

| 检查 | 结果 |
| --- | --- |
| TypeScript、Vite、esbuild | 类型检查和生产构建通过。 |
| 离线服务测试 | 26 项通过。含系统下载目录重定向、旧版默认热键升级、自选目录和热键保留。 |
| Electron 界面 | 12 组通过。验证 Ctrl+Shift+F 在标题栏、托盘和注册参数一致，直接录入、Esc 取消、冲突恢复和指定字号。 |
| 排版 | 1340×880、1181×720 和 1080×700 均未见工具栏或设置控件横向溢出。 |
| 安装器 | 独立产品名和合成库的 5 组 NSIS 测试通过，包含升级、迁移、异常中止与主动卸载。 |
| 联网冒烟 | 临时库同步 773 条，核对《影之刃零》文件和 36 个快捷键，检查更新及移除通过。 |
| 包内复测 | 首次与打包并行时，测试在文件提交阶段等待超过 6 秒。单独使用原超时设置连续复测两次，每次 12 组通过，未确定首次超时原因。两份 EXE 的 app.asar 与复测归档逐字节相同。 |

界面测试使用真实渲染器与 IPC，系统热键、托盘及启动过程由替身模拟。未在用户实际安装上覆盖升级，未启动下载的程序或触发 UAC。打包时资源编辑首次失败，单独完成版本与图标写入后使用 electron-builder 的预打包模式封装。

## SHA-256

| 文件 | 校验值 |
| --- | --- |
| [FLiNG.Vault-1.0.3-x64.exe](https://github.com/cxk-lc/fling-vault/releases/download/v1.0.3/FLiNG.Vault-1.0.3-x64.exe) | `3AF88D73A91A4A064C95B47517F82854C1B11EDAE2D0518A225967053545B86E` |
| [FLiNG.Vault-1.0.3-portable.exe](https://github.com/cxk-lc/fling-vault/releases/download/v1.0.3/FLiNG.Vault-1.0.3-portable.exe) | `F6D6F559FDC3C4DC6546034F73851CF7DB5DFF70DFCAC79E8FA83112AACF82EB` |
