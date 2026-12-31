<p align="center">
  <img src="assets/logo.png" width="112" alt="Pantala logo" />
</p>

<h1 align="center">Pantala</h1>

<p align="center">
  超轻量代码编辑器 —— 面向 AI 编码时代的「手动补刀」工具
</p>

<p align="center">
  <a href="https://github.com/SmiLeXio/pantala/releases"><img src="https://img.shields.io/github/v/release/SmiLeXio/pantala?style=flat-square" alt="Release" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0078D6?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/license-Unspecified-lightgrey?style=flat-square" alt="License" />
</p>

---

## 简介

**Pantala（黄蜻）** 是一款面向 Windows 的超轻量桌面代码编辑器。

在 AI 编码工具承担大部分代码产出的今天，人只需要偶尔看一眼、改几行、切个分支、提交一下。为这种场景继续开着 VS Code 或 IDEA 代价太高——内存占用大、启动慢。Pantala 只做好这几件高频的事：**流畅的资源管理器、好用的 Git 面板、一个窗口管理多个项目、顺手的编辑体验**，同时把体积和内存压到最低。

## 特性

### 多项目工作区
- 一个窗口添加多个项目文件夹，顶部项目标签一键切换，支持拖拽排序
- 资源管理器、Git 面板跟随当前激活项目；快速打开与内容搜索跨全部项目
- 会话自动恢复：打开的项目、标签页、光标与滚动位置、分栏布局

### 轻量、快速
- 安装包约 6–10 MB，冷启动不到 1 秒，空闲内存约 164 MB（3 项目 / 20 标签）
- Tauri 2（Rust 后端 + 系统 WebView2），界面用 React 19 + Vite + Tailwind CSS 4
- 模块化按需激活：Git / 终端默认开启，数据库 / SSH 远程默认关闭；关闭的模块不显示入口、不加载前端代码，数据库仅在开启并首次打开后创建连接池，空闲 5 分钟后自动释放
- 无插件市场、无常驻语言服务，干完活随手关掉无负担

### 编辑
- CodeMirror 6 内核：JavaScript / TypeScript / JSON / HTML / CSS / Markdown / Python / Rust / C / C++ / Java / SQL / XML / YAML 高亮，按需懒加载；`.env` / `.env.*` / `*.env` 等 dotenv 文件内置专属高亮
- 查找替换、多光标、列选择、括号匹配与自动闭合、缩进指南
- 左右分栏（`Ctrl+\`）、标签页拖拽、固定、批量关闭；预览标签（单击文件树或快速打开临时预览并原地复用，双击 / 编辑 / 保存后固定）；活动标签切换带平滑滑动指示器
- 光标样式可选：闪烁 / 平滑呼吸 / 相位 / 扩展 / 常亮，配色自动跟随深色与浅色主题；光标平滑插入动画默认开启（可在设置或命令面板关闭）
- Markdown 图标分段模式：代码 / 分栏 / 聚焦（`Shift+Alt+1/2/3`），每个标签独立记忆，分栏预览位置可在设置中选择右 / 左 / 上 / 下并在聚焦模式恢复阅读位置
- Markdown 聚焦可编辑实时预览：点击标题 / 段落 / 列表 / 引用 / 代码块 / 表格单元格直接行内编辑（所见即所得）并即时同步同一份源码，支持 Enter 新段落、Backspace 合并、任务框切换与浮动格式工具栏；写作快捷键（`Ctrl+B/I`、`Ctrl+K`、`Ctrl+1…6/0` 等）、`/` 写作命令菜单、KaTeX 公式与 Mermaid 图表按需加载、表格增删行列、代码块复制 / 换行、TOC 目录、行号、专注模式（`F8`）与打字机模式（`F9`）、粘贴截图保存到文档目录；全部 Markdown 显示 / 写作选项集中在「设置 → Markdown」
- 编辑体验：`package.json` 的 `scripts` 每项上方显示「执行」按钮，点击在项目内嵌终端中运行（根据 `packageManager` 字段或 lockfile 自动选择 npm / pnpm / yarn / bun，运行前自动保存未保存的 `package.json`）
- 编码自动识别（UTF-8 / UTF-16 / GBK），保存保持原编码与换行符；`Ctrl+S` 原子写入

### 设置与命令面板
- 两栏设置面板（分类导航 + 内容），左侧顶部搜索跨分类平铺结果并高亮命中，Enter 定位到设置项，自动记住上次分类；全部设置项由 schema 驱动，支持已修改标记、单条 / 整页恢复默认与底部「在 settings.json 中编辑」
- 控件：switch、主题三张预览卡、字号步进与示例预览、光标样式动态预览、字体等宽预览、数字步进 / 滑杆；设置面板按需懒加载
- 命令面板（`Ctrl+Shift+P`）可直接修改设置：每项生成「设置：xxx」结果，布尔项生成「切换 xxx」命令并即时生效
- 快捷键注册表：所有快捷键可在「设置 → 快捷键」中搜索、录制改键、解绑、冲突替换与恢复默认，保存到 `settings.json` 的 `keybindings`；`F1` 直接打开快捷键页
- 全局滚动条自动隐藏：鼠标移入或滚动时显示滑块，静止 1 秒后淡出，不改变滚动条占位宽度

### 模块与首次设置向导
- 首次启动（或旧版设置升级后首次启动）在进入编辑器前显示全窗口初始设置页：选择外观（跟随系统 / 浅色 / 深色，即时整页预览）与模块开关（Git / 终端默认开，数据库 / SSH 远程默认关），点「继续」写入 `onboarded: true` 后打开工作区
- 设置 → 模块：随时开关四个模块，开启后左侧入口立即出现并 toast 提示；关闭时隐藏入口并释放资源（终端会话关闭、数据库连接池断开并取消查询、Git 状态与面板清理），存在活动终端 / 数据库标签时先确认再关闭
- 关闭的模块不加载相关 React chunk（数据库侧栏 / 工作区、远程面板、设置面板等均为独立懒加载 chunk）；向导仅写入设置，不提前初始化任何模块后端
- 设置 → 更新与关于提供「重新运行首次设置向导」，可重新选择外观与模块且不丢失现有设置和会话


### Git
- Zed 风格的「修改 / 历史 / 暂存 / 标签」Git 面板，全中文界面
- 修改页：已跟踪 / 未跟踪分组、每文件 `+增 / -删` 行数统计、文件级与 hunk 级暂存 / 取消暂存 / 丢弃
- 提交：提交信息输入框（`Ctrl+Enter`）、修正上次提交、提交已跟踪 / 提交已暂存
- 历史页：提交时间线、引用徽章、展开查看文件改动、差异视图（统一 / 并排 / 可编辑）；可在「提交 / Reflog」间切换：Reflog 列出 HEAD 移动记录（选择器、哈希、操作、相对时间），支持展开查看目标提交改动、复制完整哈希，以及带软 / 混合 / 硬模式说明与误操作恢复提示的重置确认框
- 暂存（Stash）：顶部输入可选说明并一键暂存当前更改（默认包含未跟踪文件，可关闭；存在进行中操作或冲突时禁用并提示）；列表显示选择器、短哈希、说明与时间，支持应用（保留记录）、弹出（成功删除、冲突时保留）、删除确认、展开查看文件列表并打开统一 / 并排差异（含未跟踪文件，支持二进制提示）
- 标签（Tag）：标签列表支持筛选、附注 / 轻量徽章、目标短哈希 / 创建者 / 时间，展开查看目标提交改动；内联新建表单可填标签名、目标（默认 HEAD，也可填分支 / 提交哈希）与说明（留空为轻量标签，填写为附注标签），名称经 Git 引用规则校验；删除仅移除本地标签并带确认提示
- 远程：获取 / 拉取 / 推送；拉取策略可在设置中选择 `auto`（跟随 git 配置）/ 仅快进 / 合并 / 变基；本地与远端分叉时弹出选择框（变基 / 合并 / 取消），冲突以正常状态进入冲突解决流程；首次推送自动 `-u`，非快进错误提供「先拉取」
- 冲突解决：修改页冲突文件行与编辑器冲突横幅提供当前分支版本 / 传入版本 / 两者都保留 / 标记已解决；审阅模式与冲突差异页提供按冲突块的可视化合并视图（左右并排对比当前分支与传入版本、逐块选择、撤销、Alt+↑/↓ 与 Alt+1/2/3 快捷键、剩余冲突进度）；变基时已按语义自动对应 git 的 `ours / theirs` 并在界面注明；冲突引导支持 merge / rebase / cherry-pick 的继续、跳过（rebase）与放弃
- 侧栏布局：单行顶部工具栏整合分支 / 工作树选择、上游领先 / 落后与获取 / 拉取 / 推送；范围筛选（全部 / 已暂存 / 未暂存）与审阅同排；更改按「冲突 / 已暂存 / 更改」分区并支持分组暂存，冲突引导为紧凑卡片；底部固定提交区支持「全部已跟踪 / 仅暂存」模式切换、修正提交与文件计数；历史页支持提交筛选
- 底部面板统一：终端与「Git 输出」共用底部栏与标签行为，标签悬停显示关闭按钮，右侧 ✕ 隐藏整个底部面板（仅显示 Git 输出时也可隐藏）；Git 输出标签可单独关闭，关闭后回到终端标签
- 统一 CLI：全部 Git 读写操作通过系统 `git` 执行（`status` 用 porcelain v2、`log` 用 `-z` 自定义格式），不再保留 libgit2 读路径；每条命令带固定参数与 `LC_ALL=C`，写操作按仓库串行排队，解析 stderr 推送进度（如「拉取中 45%」）
- 错误分类与 Git 输出：11 类常见错误映射为中文原因与可点击动作（重试 / 先拉取 / 改用合并 / 去设置 / 查看输出等）；所有命令写入环形输出日志，底部终端旁新增「Git 输出」标签可查看原始命令、退出码与 stdout / stderr，错误提示的「查看输出」可定位到对应条目
- 统一通知：基于 sonner 的右下角 toast，跟随深浅主题与最多 4 条显示；错误带「复制详情」、Git 错误带「查看输出」，重复错误按类别与关键信息合并

### 通知
- 瞬时全局提示（Git 操作、文件保存 / 重命名 / 删除、搜索 / 打开失败、数据库连接与查询失败、剪贴板提示等）统一走右下角 toast，支持错误详情的折叠展示、复制与上下文动作按钮
- 表单校验、SQL 查询结果区报错、冲突引导、只读提示、空状态与状态栏信息保留在原位，不占用面板空间

### 数据库
- 支持 MySQL / MariaDB、PostgreSQL、SQLite；连接管理、测试连接、SSL 与 CA 证书；密码保存在 Windows 凭据管理器（`keyring`），不写入配置文件
- 默认只读：设置中开启「允许数据库写操作」后才允许写入；每个连接也可单独设为只读；UPDATE / DELETE / DDL 执行前需确认，无 WHERE 的 UPDATE / DELETE 会额外警告；已有连接池的只读设置变更立即生效
- 导航树：库 → 表 / 视图 → 列 / 索引；单击展开箭头展开列与索引（单击表名不展开，双击打开数据页）；表行末端显示存储占用（窄侧栏自动隐藏，优先保证表名可见）；数据库类型与只读状态使用彩色图标 / 锁图标标识；右键数据表可查看数据 / 结构并导出 CSV / JSON（已打开数据页时导出当前结果集，否则导出前 5000 行）
- 表数据页：每页 200 行、排序、单列过滤、虚拟滚动表格；右键单元格菜单可复制（只读时仅复制）；开启「允许数据库写操作」且连接非只读、表含主键时支持编辑：双击 / `F2` / 右键「编辑单元格」，回车或失焦暂存、`Esc` 取消，`Shift+Enter` 换行；修改单元格以琥珀色标记，可「设为 NULL」或撤销单格修改；「删除行」先标记删除（可恢复），「保存」在单个事务中执行全部更新与删除：「取消」放弃全部待保存更改；有未保存更改时禁用翻页 / 排序 / 过滤 / 刷新；表无主键时禁止编辑并提示原因；页面底部信息显示在全局状态栏，切换回文件时自动恢复文件状态
- SQL 标签：运行当前语句 / 选中语句 / 全部（`Ctrl+Enter` / `Ctrl+Shift+Enter`）、多结果子标签、取消查询、超时与最大行数上限、每连接查询历史（最多 200 条）
- 导入本机连接：DBeaver、DataGrip / IntelliJ IDEA、Navicat（Windows 注册表）、HeidiSQL、MySQL Workbench；只读取主机、端口、库、用户、SSL 等配置参数，不读取或解密各家保存的密码，网络连接导入后标记「需填写密码」
- 按需激活：数据库模块默认关闭（首次向导或设置 → 模块中开启）；数据库侧栏与工作区以独立 chunk 懒加载，关闭模块时不加载任何数据库前端代码；打开连接才创建连接池，空闲 5 分钟自动关闭，关闭该连接最后一个标签或点击断开时立即释放
- 检查更新与自动安装：设置面板「关于与更新」读取 GitHub Releases 最新正式版本；发现新版本后可在应用内直接下载 Windows 安装包（显示进度）、校验 SHA-256，随后提示「立即重启并安装 / 稍后」，确认后静默运行 NSIS 安装程序并自动重启（也可打开发布页手动下载；发版流程见 [docs/release.md](docs/release.md)）

### SSH 远程（SFTP + 脚本）
- 可选模块（默认关闭，设置 → 模块中开启），左侧「远程」面板包含「主机 / 脚本 / 文件」三个标签；关闭模块时结束全部 SSH / SFTP 会话、取消传输并清理远程编辑标签，前端远程 chunk 仅开启后懒加载
- 主机库：新建 / 编辑 / 删除主机（地址、端口、用户名、密码 / 私钥文件 + 口令 / SSH Agent、分组、颜色标签、备注），列表搜索与分组折叠，双击或回车连接，右键连接 / 编辑 / 复制地址 / 删除；主机资料保存在 `%APPDATA%\com.pantala.editor\remote-hosts.json`，密码与私钥口令只保存在 Windows 凭据管理器（`pantala-remote:<hostId>`），不写入 JSON / 日志 / 导出文件
- 主机密钥校验：读取 `~/.ssh/known_hosts`；首次连接显示 SHA-256 指纹并确认后写入，指纹不匹配时红色警告且默认「断开连接」，「仅本次继续」不会改写 known_hosts
- SSH 终端：连接后复用内嵌 xterm 终端新开 SSH 标签，状态条显示连接中 / 已连接 / 已断开 / 连接失败、退出码与原因，支持断线重连、手动断开、窗口缩放同步（SIGWINCH）；认证失败 / 超时 / 拒绝连接等给出明确中文 toast；一次性输入的密码 / 口令仅保存在当前应用进程内存中用于同一主机的后续 SFTP / 重连，重启后不保留
- SFTP 文件：连接后自动进入「文件」标签浏览远程目录，支持上级 / 地址栏 / 刷新 / 过滤 / 隐藏文件开关，显示大小、权限、修改时间；上传（文件选择器或拖拽文件）、下载到本地目录、新建文件夹、重命名、删除（确认弹窗）、常见权限 644 / 755 / 自定义 chmod
- 传输队列：顺序执行，显示文件名、方向、进度、速度，可取消、失败重试、清除已结束任务；同名冲突支持覆盖 / 跳过 / 保留两者 / 全部应用；上传下载均为 64 KB 流式分块（拖入的文件由浏览器读取后缓存为临时文件再流式上传，单文件上限 16 MB，超过请使用上传按钮）
- 远程就地编辑：双击远程文本文件在编辑器中打开并带「远程」徽标，`Ctrl+S` 直接写回远端（保留原换行符，UTF-8，最大 8 MB）；保存前校验远端 mtime，外部已修改时提示「远程文件已在外部被修改」并拒绝覆盖，再次保存可强制写回；二进制 / 非 UTF-8 文件拒绝打开
- 脚本（Snippets）：脚本库支持名称、描述、命令、适用目标（所有主机 / 指定分组与主机）、搜索、新建 / 编辑 / 删除、JSON 导入导出；命令模板支持 `{{参数}}` 与 `{{参数:默认值}}`（支持中文变量名），运行时弹出参数表单并校验必填项，可复制命令或发送到已连接的 SSH 终端 / 指定主机新开会话；SSH 终端顶部按主机过滤的快捷脚本条一键执行；执行历史保留最近 200 条（时间、脚本、主机、结果）可搜索清空

### 分支与工作树
- 状态栏与 Git 侧栏底部的工作树 / 分支 chip，点击打开 Zed 风格切换面板（模糊筛选）
- 分支：新建、切换、重命名、删除、合并到当前分支（冲突时进入解决流程）
- 工作树：创建、切换、移除（脏工作区需二次确认强制移除）、清理失效记录
- 右键可复制原始分支名 / 工作树名

### 搜索与导航
- `Ctrl+P` 快速打开（跨项目文件名模糊搜索，流式返回）
- `Ctrl+Shift+F` 全局内容搜索（正则 / 大小写 / 全词）
- `Ctrl+G` 跳转到行，`Ctrl+Shift+P` 命令面板

### 内嵌终端
- 基于 xterm.js + portable-pty 的真实 PTY 会话（Windows 下优先 PowerShell 7）
- 多标签、可拖拽高度、隐藏不销毁会话、`Ctrl+左键` 打开链接

## 下载与安装

前往 [GitHub Releases](https://github.com/SmiLeXio/pantala/releases) 下载最新版本：

| 文件 | 说明 |
| --- | --- |
| `Pantala_<version>_x64-setup.exe` | NSIS 安装包（推荐） |
| `Pantala_<version>_x64_en-US.msi` | MSI 安装包 |
| `Pantala_<version>_x64_portable.zip` | 绿色便携版，解压即用 |

**系统要求**
- Windows 10 / 11 x64（Windows 11 自带 WebView2；Windows 10 安装程序会自动引导安装）
- 系统已安装 Git 并在 `PATH` 中（Git 相关功能依赖）

> 目前仅提供 Windows 版本。

## 从源码构建

**前置要求**：Node.js 20+、pnpm 9+、Rust stable 工具链、Windows 上的 WebView2 Runtime

```bash
pnpm install
pnpm tauri dev      # 启动开发窗口
pnpm tauri build    # 构建安装包（NSIS / MSI）
pnpm build          # 仅构建前端（tsc + vite build）
```

发版与上传 GitHub Releases 的完整步骤见 [docs/release.md](docs/release.md)。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 应用外壳 | Tauri 2（Rust + 系统 WebView2） |
| 前端 | React 19 · TypeScript · Vite 6 · Zustand · Tailwind CSS 4 |
| 编辑器 | CodeMirror 6（语言包按需懒加载） |
| Markdown | 自研轻量解析器 · KaTeX · Mermaid（后两者按需动态加载） |
| 图标 | Hugeicons |
| 终端 | xterm.js · portable-pty · russh（SSH 会话与 SFTP，纯 Rust） |
| 数据库 | sqlx（MySQL / MariaDB · PostgreSQL · SQLite，精简 feature）· keyring（Windows 凭据管理器）· winreg（读取本机 Navicat 连接） |
| 远程 | russh 0.67（russh-sftp 4.0）· keyring（`pantala-remote:<hostId>`）· `~/.ssh/known_hosts` |
| Git | 系统 `git` CLI（全部读写、错误分类、写队列与进度、冲突解决）；不依赖 libgit2 |
| 通知 | sonner（统一 toast 封装 `src/lib/notify.ts`） |
| 文件与搜索 | `ignore` · `notify` · `regex` · `encoding_rs` · `trash` |

## 性能

release 构建在 Windows 11 / WebView2 上的实测（目标见 [docs/plan.md](docs/plan.md)）：

| 指标 | 实测 |
| --- | --- |
| 安装包 | MSI 10.08 MiB · NSIS 6.10 MiB · 便携版 8.11 MiB |
| 冷启动到首帧 | 约 0.2–0.4 s（页面内 `first-frame` 210–276 ms、`init-done` 295–408 ms，属于测量波动） |
| 空闲内存（3 项目 / 20 标签） | 约 164 MB（任务管理器私有工作集，163.7 MB） |
| 打开 10 万文件仓库首屏 | 约 76 ms |
| 1 GB 仓库内容搜索 | 首条约 36 ms，总计约 0.7 s |
| Git status（5000 个变更文件） | 约 76 ms |

> 数值随机器与后台负载会有波动；可用 `F2` 或 URL 加 `?perf` 打开内置性能面板查看实时指标。

**数据库模块开销对比**（同一 release 基准脚本与 Windows 环境；基线为无数据库模块的 M15 构建）：

| 指标 | M15 基线 | 含数据库模块 | 差值 |
| --- | --- | --- | --- |
| NSIS 安装包 | 3.79 MiB | 6.10 MiB | +2.31 MiB |
| MSI 安装包 | 5.88 MiB | 10.08 MiB | +4.20 MiB |
| 便携版 zip | 5.20 MiB | 8.11 MiB | +2.91 MiB |
| 冷启动（空配置，`init-done`） | 309 ms | 295 ms | 噪声范围内 |
| 20 标签冷启动（`init-done`） | 300–303 ms | 357–408 ms | 约 +0.06–0.1 s，仍在 0.5 s 内 |
| 空闲内存 · 私有工作集（3 项目 / 20 标签） | 163.1 MB | 163.7 MB | +0.6 MB |
| 空闲内存 · PrivatePageCount | 263.6 MB | 264.6 MB | +1.0 MB |
| 开机加载的数据库前端 chunk | 0 | 0 | 启动时不执行任何数据库代码 |

> 体积增量主要来自内嵌的 MySQL / PostgreSQL / SQLite 驱动与 TLS；启动时数据库 chunk 加载数为 0、无数据库 DOM 且不创建连接池。

## 快捷键（常用）

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+P` | 快速打开文件 |
| `Ctrl+Shift+P` | 命令面板 |
| `Ctrl+Shift+F` | 全局内容搜索 |
| `Ctrl+F` / `Ctrl+H` | 查找 / 替换 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 保存全部 |
| `Ctrl+\` | 切换左右分栏 |
| `Ctrl+\`` | 打开 / 关闭终端面板 |
| `Ctrl+B` | 切换侧栏 |
| `Ctrl+G` | 跳转到行 |
| `Ctrl+Shift+E` | 资源管理器 |
| `Ctrl+Shift+G` | Git 变更 |
| `Ctrl+Enter` | 提交 |
| `Shift+Alt+1/2/3` | Markdown 代码 / 分栏 / 聚焦模式 |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+K` | Markdown 粗体 / 斜体 / 链接（Markdown 文件内） |
| `F8` / `F9` | Markdown 专注模式 / 打字机模式 |
| `F1` / `F2` | 设置 · 快捷键 / 性能面板 |

完整快捷键见应用内「设置 → 快捷键」（`F1`）。

## 项目结构

```
src/                      前端（React）
  components/explorer/    资源管理器侧栏与文件树
  components/editor/      CodeMirror 封装、标签页、查找替换
  components/git/         Git 侧栏、分支/工作树面板、差异视图
  components/db/          数据库侧栏、导航树、表数据、SQL 标签与执行结果、导入向导（懒加载）
  components/terminal/    内嵌终端
  stores/                 Zustand 状态（workspace / git / terminal / search / db）
  lib/                    Tauri 命令封装、语言加载、会话、diff 解析等
src-tauri/                后端（Rust）
  src/commands/           fs · git · watch · search · terminal · clipboard · db（连接/导入/驱动/凭据）
assets/                   logo 与图标源文件
docs/                     设计方案、命名记录、数据库方案、变更记录
```

## 文档

- [设计方案](docs/plan.md)
- [数据库模块方案](docs/db-plan.md)
- [设置界面方案](docs/settings-plan.md)
- [模块化与首次设置向导方案](docs/modules-plan.md)
- [SSH 远程方案](docs/remote-plan.md)
- [命名记录](docs/naming.md)
- [完整变更记录](docs/CHANGELOG.md)

## 许可证

本项目暂未指定开源许可证。
