<h1 align="center">SCU Course Grabber</h1>

<p align="center">
  四川大学本科选课助手。按课程号跨页面监看多个教学班，发现空位时发送桌面通知。<br>
  <sub>桌面版 Chrome / Edge 116+　·　最多关注 20 个教学班 / 持续蹲抢 10 个　·　支持离线演示</sub>
</p>

<p align="center">
  <strong><a href="https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/download/v1.5.9/SCU-Course-Grabber-v1.5.9-Full.zip">📦 下载 v1.5.9 完整版（ZIP）</a></strong>
  　·　<a href="https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/download/v1.5.8/SCU-Course-Grabber-Updater.exe">Windows 更新器</a>
  　·　<a href="https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/latest">最新发布</a>
  　·　<a href="#安装与更新">安装与更新</a>
  　·　<a href="#常见问题">常见问题</a>
</p>

<p align="center">
  <a href="docs/images/courses-v1.5.7.png"><img src="docs/images/courses-v1.5.7.png" width="380" alt="课程监看弹窗，搜索「信号」并勾选两个教学班"></a>
  <a href="docs/images/availability-v1.5.7.png"><img src="docs/images/availability-v1.5.7.png" width="380" alt="发现余量的弹窗，数字信号处理 03 班空出 3 个名额，监看已暂停"></a>
</p>

<p align="center"><sub>v1.5.7 锦绣红主题界面示意　·　课程筛选与余量提醒　·　班级与余量均为模拟数据，点击图片可放大</sub></p>

## 安装与更新

1. **[下载完整包](https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/download/v1.5.9/SCU-Course-Grabber-v1.5.9-Full.zip)**，完整解压到准备长期保留的文件夹（解压后直接能看到 `manifest.json`，无需再进一层子文件夹）。后续版本请到[最新发布](https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/latest)下载名称以 `-Full.zip` 结尾的附件。
2. **打开扩展管理页**。在 Chrome 地址栏输入 `chrome://extensions`，或在 Edge 输入 `edge://extensions`。
3. **开启开发者模式**，点击「加载已解压的扩展程序」，选中直接包含 `manifest.json` 的文件夹。安装后请保留该目录。
4. **固定插件图标**，在「设置」里点「测试通知」。想先熟悉界面，可以打开「离线演示」，无需登录教务系统。

### 版本更新

从 v1.5.8 起，扩展默认每天检查一次本仓库的最新正式版。有新版时，「设置」旁会出现「新」标记，同一版本最多推送一次桌面通知。点击通知可查看发布说明。也可以在「设置 → 版本更新」中手动检查，或关闭每天自动检查。

**Windows 用户可以免解压更新。** [下载独立更新器](https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases/download/v1.5.8/SCU-Course-Grabber-Updater.exe)，将它放到已安装扩展的 `manifest.json` 旁边。以后收到新版提醒，先停止监看，双击更新器。看到「文件更新完成」后，在浏览器扩展管理页点击「重新加载」，再刷新教务页。

更新器只在双击时运行。它检查本仓库最新正式版，核对完整包的 SHA-256，备份并替换运行文件。放在其他位置时，首次启动请选择已加载的 `manifest.json`。详见[更新器说明与源码](tools/windows-updater/)。此工具未做代码签名，原 ZIP 安装方式仍然可用。

**手动升级**　先停止监看。将新文件解压到原目录并覆盖，在扩展管理页点「重新加载」，再刷新教务页。如果改用新目录，请先停用旧扩展。可在「设置」底部核对版本号。

## 第一次监看

### 独立查询 · 多门课同时提醒

1. 在同一浏览器和用户配置中登录川大教务系统。打开插件，选择「独立查询」。
2. 输入一个课程号，点「查班级」并勾选目标。再换一个课程号查询，先前的选择会保留。也可以在下方直接粘贴多个编号，例如以下虚构班级。

   ```text
   201001010_01
   201003020_03
   ```

3. 核对下方完整清单，选择间隔并点击「开始独立监看」。此后可以翻页、修改教务页筛选条件或关闭原标签页。请保持浏览器运行、电脑唤醒且教务登录有效。
4. 首次查到余量或余量从零变为正数时会通知。点击通知打开教务系统，手动选课。其他课程会继续监看，结束时请点「停止监看」。

独立查询最多关注 20 个教学班。同一课程号的多个班合并查询，每轮按顺序查询最多 5 门不同课程，超出时轮换。查询较慢时会提前结束本轮，下一轮接着查。间隔指轮次间隔，列表显示各班上次结果。每门查询首批最多 100 条，不会扫描全部课程。

「未匹配」表示本轮结果里没有目标班，「未确认」表示余量值无法确定，均不代表余量为零。单个班未匹配不影响其他目标。遇到登录过期、需要验证、查询受限或响应格式不兼容时会暂停。请回教务页处理，必要时改用「当前页面」。

### 当前页面 · 跟随选课页筛选

1. 登录教务系统，在选课页手动查询一次，让目标教学班出现在结果中。此模式只监看当前查询范围。
2. 打开弹窗，按课名、课程号或课序号搜索。试试输入 `信号 03`，列表会显示同时匹配两个关键词的班级。
3. 勾选目标，点「只看已选」核对。也可以按 `课程号_课序号` 手填，例如 `201003020_03`。每行一个，保留前导零。切换筛选会保留原有选择和顺序。
4. 保持「仅提醒」，选好查询间隔后点「开始监看」。请保持浏览器和选课标签页打开，避免电脑休眠或更改查询条件。
5. 有余量时，监看会暂停。点击桌面通知或「返回教务页」，核对校区、上课时间和选课限制后手动选课。要继续关注其他班级，点「重新设置」。

> [!IMPORTANT]
> 「只看已选」显示的是在插件里勾选的监看目标。是否选课成功，请查看教务系统的已选记录和个人课表。请遵守学校选课规定。

## 常见问题

<details>
<summary><strong>为什么找不到目标班级？</strong></summary>

独立查询请先核对课程号和课序号，保留前导零，并确认该课程出现在学校当前开放的课程列表中。

当前页面模式下，先清空搜索框并关闭「只看已选」，再检查教务页的查询条件。尽量让目标显示在第一页，回到弹窗点「重新识别」。若提示有手填班级未显示，请核对课程号、课序号和当前查询范围。

</details>

<details>
<summary><strong>多久查询一次？为什么没收到通知？</strong></summary>

基础选项为 1、2、3、5 或 10 分钟。Chromium 120 及以上版本还可选 30 秒或 45 秒。工具栏显示 `ON` 表示正在等待下一轮。

先在「设置」里点「测试通知」，检查系统和浏览器的通知权限及勿扰模式。若测试正常，再确认登录是否有效。「当前页面」还需保留原查询页。重启浏览器后需要重新开始监看。遇到频率限制、登录过期或人机验证时，请暂停并回到教务页手动处理。

</details>

<details>
<summary><strong>「仅提醒」和「自动选课」有什么区别？</strong></summary>

默认的「仅提醒」最多关注 20 个教学班，发现余量时通知你，由你手动提交。可选的「自动选课」默认关闭，支持 1 至 10 个目标。提交后仍需核对选课记录。扩展无法判断所有资格限制、学分上限、时间冲突或教材费用。详见[使用说明](docs/使用说明.txt)。

</details>

## 隐私与权限

> [!WARNING]
> 自动登录默认关闭。开启后，扩展会在本机**明文保存账号和密码**。建议直接在学校网站手动登录，尤其是在共用电脑上。

从 v1.5.5 起，关闭自动登录会清除扩展保存的账号、密码和登录尝试记录。如果设置页提示旧版仍有登录信息，点「清除密码」。这不会影响浏览器密码管理器。

版本检查只向 GitHub 的公开 Releases API 请求发布信息，不携带 Cookie、账号、验证码或选课数据。版本信息和上次提醒记录保存在本机。

独立查询通过浏览器已有的教务登录会话，仅向 `https://zhjw.scu.edu.cn` 发送课程号和必要的查询参数。不会读取或保存 Cookie 值，不调用验证码识别、自动登录或选课提交。

本地 OCR 默认开启，可在设置中关闭。请核对识别结果。扩展的站点权限限于教务和统一身份认证域名。

<details>
<summary>查看各项浏览器权限的用途</summary>

| 权限 | 用途 |
| --- | --- |
| `activeTab`、`scripting` | 读取当前教务页的查询结果，与页面交互 |
| `alarms` | 定时查询余量、检查新版本 |
| `notifications` | 发送余量提醒、状态通知和新版提醒 |
| `storage` | 在本机保存监看目标、查询间隔、偏好以及可选的登录信息 |

</details>

## 开发与测试

直接从源码加载时，选择包含 [manifest.json](manifest.json) 的仓库根目录，无需构建。发布用的 ZIP 包放在 [Releases](https://github.com/Breeze-star-spec/SCU-Course-Grabber/releases)。

| 目录 | 内容 |
| --- | --- |
| [src/](src/) | 后台任务、教务页交互和共享样式 |
| [src/popup/](src/popup/) | 扩展弹窗、课程筛选与设置 |
| [src/demo/](src/demo/) | 离线演示页面和模拟数据 |
| [icons/](icons/) | 川大主题扩展图标和通知图标（锦绣红与凤钟楼飞檐钟形原创矢量设计，源文件 `icon.svg`） |
| [ocr/](ocr/) | 本地识别模块、模型和第三方许可 |
| [docs/](docs/) | [使用说明](docs/使用说明.txt)和界面截图 |
| [tests/](tests/) | 离线测试 |

使用 Node.js 20 或更高版本，在仓库根目录运行以下命令。

```sh
node --test
```

图标由矢量源生成，修改图标后可运行以下命令重新生成 16 / 32 / 48 / 128 px PNG（使用本机 Chrome 或 Edge 渲染，无需安装 npm 依赖）：

```sh
node scripts/render-icons.mjs
```

修改弹窗界面后，可运行以下命令使用真实 HTML/CSS 重新渲染上方两张 README 预览图：

```sh
node scripts/render-previews.mjs
```

独立查询已使用模拟响应测试，尚未在登录后的学校系统验证接口兼容性。

离线测试覆盖分组轮询、停止与异常处理、品牌显示、弹窗控件、课程筛选、登录信息清理、版本比较、下载链接和重复提醒等场景。测试使用模拟数据，尚未用真实教务账号验证线上选课全流程。教务页面改版可能影响兼容性。

## 参考与致谢

课程查询字段参考 [SCU_COURSE_searcher](https://github.com/ff66ccff/SCU_COURSE_searcher)。课程标识格式与余量字段参考 [SCU_URP_CLASS_SELETOR](https://github.com/Exmeaning/SCU_URP_CLASS_SELETOR)。本项目独立实现。

OCR 模型与算法参考 [zhjw-captcha-ocr](https://github.com/meteor-liu-xinyu/zhjw-captcha-ocr)（MIT）和 [scu_ocr_lite_dart](https://github.com/The-Brotherhood-of-SCU/scu_ocr_lite_dart)（Apache-2.0）。详见[第三方声明](ocr/NOTICE.txt)、[MIT 许可](ocr/LICENSE-MIT.txt)和 [Apache 2.0 许可](ocr/LICENSE-APACHE-2.0.txt)。
