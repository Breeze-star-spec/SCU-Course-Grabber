# SCU Course Grabber Windows 更新器

[下载 SCU-Course-Grabber-Updater.exe](https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/download/v1.5.12/SCU-Course-Grabber-Updater.exe)

适用于 Windows 10 / 11 和 .NET Framework 4.8，针对已经解压安装的 SCU Course Grabber。请使用独立的本地插件目录。更新器无需安装或管理员权限，不在后台常驻，不读取浏览器的账户、密码和课程设置。

## 第一次使用

1. 将更新器放在浏览器已加载目录的 `manifest.json` 旁。也可以放在桌面，首次运行时选中该清单文件。成功检查后，更新器会将目录路径保存在 `%LOCALAPPDATA%\SCU Course Grabber Updater\folder.txt`。按住 Shift 双击可重新选择。
2. 先停止监看，再双击更新器。它将直接更新到本仓库最新正式版。若当前版本相同或更高，工具不会下载或覆盖文件。
3. 看到「文件更新完成」后，打开 `chrome://extensions` 或 `edge://extensions`，点击扩展卡片的「重新加载」，再刷新教务页。若有多个浏览器使用该目录，请分别重新加载。

## 校验与恢复

- 下载地址限定为本仓库的正式版完整包。校验值来自同一 GitHub Release 的附件元数据，可检查文件完整性，不能替代独立的发布者签名。可执行文件未做代码签名。请只使用本仓库发布的附件或自行编译，遇到系统安全警告可改用手动 ZIP 安装。
- 工具检查版本、清单、现有权限和安装路径，只管理根目录的 `manifest.json` 以及 `src/`、`icons/`、`ocr/` 中受支持的运行文件。不会清理旧文件、更新自身或替换文档和开发脚本。
- 被替换文件的原件会按目录结构保存在 `%LOCALAPPDATA%\SCU Course Grabber Updater\Backups`。写入失败时会尝试回滚，若中途断电或提示回滚未完成，请停止监看，将对应备份覆盖回原插件目录，再重新加载。需要干净安装时，使用原版本完整 ZIP。
- 若 GitHub 不可访问、触发请求限制、缺少校验值或版本增加权限，更新器将停止。可以稍后重试或手动安装。请勿对 Git 工作区或带目录联接的路径运行更新器。

## 编译和测试

在 Windows 上双击本目录的 `build.cmd` 即可用系统 .NET Framework 编译器构建。运行 `build.cmd test` 还会生成测试程序。测试会修改传入的插件目录，请只指向临时解压的旧版插件副本（版本须低于被测完整包）。

```bat
Updater.Tests.exe "旧版插件临时解压目录" "新版完整包.zip" "新版发布信息.json"
```

发布信息使用 GitHub REST API 的对应版本 Release 对象（脚本从其中读取目标 tag 与 `-Full.zip` 附件名）。测试覆盖摘要校验、路径穿越、预发布过滤、缺少新运行模块（如 `src/catalog.json`、`src/independent.js`、`src/popup/library.js`）拒绝更新、文件锁定时自动回滚与备份。可传入第四个参数，指向另一个独立旧版临时副本，以测试真实联网更新。
