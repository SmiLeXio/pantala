# Pantala（黄蜻）

超轻量代码编辑器，面向 AI 编码时代的「手动补刀」场景：秒开、省内存、关掉无感。

- 方案文档：[docs/plan.md](docs/plan.md)
- 命名记录：[docs/naming.md](docs/naming.md)

## 当前状态：M0 + M1 + M2 + M3 + M4 + M5 + M6 + M7 + 试用优化

**M0 骨架**
- Tauri 2 + Vite + React + TypeScript + Zustand + Tailwind CSS 4
- CodeMirror 6 编辑器：JS / TS / JSX / TSX / JSON / HTML / CSS / Markdown 高亮，语言包按需懒加载
- 标签页：打开 / 切换 / 关闭 / 未保存圆点；`Ctrl+S` 原子保存
- 会话恢复（`localStorage`）：工作区、标签页、光标位置、展开状态
- 深色主题

**M1 资源管理器**
- 多根工作区：一个窗口可添加/移除多个文件夹，侧栏按根分组，每个根有独立颜色标识
- 文件树：真实懒加载、虚拟滚动；遵循 `.gitignore` / `.ignore`（Rust `ignore` crate）；默认显示隐藏文件与被忽略文件（设置里可分别关闭，`.git` 始终隐藏）；文件和文件夹按类型/名称显示对应图标
- 文件操作：右键新建文件 / 新建文件夹 / 重命名 / 删除（移到回收站，`trash` crate）/ 在资源管理器中显示 / 复制路径；操作后自动刷新
- 文件监听：Rust `notify`，每个已展开目录独立非递归监听 + 300 ms 防抖合并，事件 `fs://change` 推送前端；树与已打开标签自动反映外部改动（未修改标签自动重载，有未保存修改时提示「磁盘已变更」不覆盖）
- 快速打开（`Ctrl+P`）：跨所有根目录按文件名模糊搜索（Rust `ignore` 遍历 + 子序列打分，流式事件推送，可取消）
- 侧栏内联过滤框：在当前已加载的文件中模糊筛选

**M2 编辑器完善**
- 查找替换（`Ctrl+F` / `Ctrl+H`）：当前选区预填、区分大小写 / 全词 / 正则、匹配计数、上一个 / 下一个（环绕）、替换当前与全部替换、可见范围高亮；无效正则内联提示
- 多光标与列选择：`Ctrl+D` 选中下一个相同项（可叠加多选区）、`Alt+点击` 添加光标、`Ctrl+Alt+↑/↓` 上下加光标、`Alt+拖动` 矩形列选择
- 编辑体验：括号匹配与自动闭合（含跳过右括号）、缩进指南、自动换行、行号、字号 / 字体 / Tab 宽度、可选的保存时清理行尾空白、自动保存（可设延迟）
- 分栏：`Ctrl+\` 切换左右两栏；各栏独立标签栏与编辑器状态；标签可拖拽排序、跨栏移动，中键关闭；关闭未保存标签时确认；空侧栏自动折叠
- 导航：`Ctrl+G` 跳转到行（支持 `行:列`）、`Ctrl+Shift+P` 命令面板（模糊筛选 + 键盘导航）、`Ctrl+B` 切换侧栏
- 设置：`settings.json`（位于系统应用配置目录，如 `%APPDATA%\com.pantala.editor\settings.json`）持久化；设置面板可视化修改即时写入；命令面板/侧栏可打开设置文件，保存后热应用并校验，JSON 无效时报错不应用；主题支持深色 / 浅色 / 跟随系统
- 编码与换行：打开时自动识别 UTF-8（含 BOM）/ UTF-16 LE / UTF-16 BE / GBK，拒绝二进制文件；状态栏显示编码与换行符；保存保持原编码与原换行符（CRLF/LF），GBK 无法表示字符时报错且不写盘
- 语言高亮扩展：新增 Python、Rust、C/C++、Java、SQL、XML/SVG、YAML，继续按需动态加载
- 性能：2 MB / 24,000 行 JS 文件打开约 0.2 s，滚动平均帧耗时约 8.8 ms；会话恢复包含分栏布局、各栏活动标签与滚动位置

**M3 Git 基础**
- 状态栏：当前分支、ahead/behind、变更数量；点击分支打开分支面板，点击变更数量打开源代码管理侧栏
- 分支面板：本地 / 远程分支列表与筛选；切换、新建、重命名、删除（未合并分支可强制删除）、远程分支 checkout 自动创建本地跟踪分支；工作区有未提交更改时提供「携带改动切换 / 暂存改动并切换 / 取消」
- 源代码管理侧栏：按「暂存的更改 / 合并冲突 / 更改 / 未跟踪」分组；文件级与整组暂存、取消暂存、丢弃（已跟踪文件恢复工作区，未跟踪文件移入回收站）、加入 `.gitignore`
- 提交与历史：提交信息 + 挂起的暂存变更提交、`--amend`、`Ctrl+Enter` 提交；历史面板显示最近 60 条提交、SVG 分支线与引用徽章，点击提交查看文件列表与单文件差异
- 差异视图：统一 / 并排切换、旧/新行号、增删着色与懒加载语法高亮；支持暂存区、工作区、未跟踪、冲突文件及历史提交差异；`Esc` 关闭
- 远程操作：抓取 / 拉取 / 推送（带忙碌状态与结果提示）；首次推送自动 `-u` 设置上游；拉取产生冲突时提示错误并在变更列表列出冲突文件
- 多根仓库：每个根目录独立检测 Git 仓库，多仓库时侧栏提供仓库切换；保存文件、外部文件变更、切换标签时自动刷新状态
- 实现：读操作（仓库发现与 `git status`）走 Rust `git2`（libgit2，进程内，不再为每次刷新 spawn 进程）；分支 / 暂存 / 丢弃 / diff / 提交 / 远程等写操作走系统 `git` CLI，复用 credential helper、SSH agent 与 hooks

**M4 AI 审阅与全局搜索**
- Hunk 级暂存 / 丢弃 / 取消暂存：差异视图每个更改块标题行提供图标按钮；后端通过 stdin 把「文件头 + 单个 hunk 原文」交给 `git apply --recount`（`--cached` 暂存 / `--cached --reverse` 取消暂存 / `--reverse` 丢弃工作区块），丢弃前确认；操作后自动刷新状态并重载 diff
- 审阅模式：Git 侧栏、状态栏「审阅」或命令面板进入；左侧汇总工作区所有修改文件（去重并标注暂存 / 未暂存 / 冲突 / 未跟踪），右侧嵌入差异视图；每块可暂存、丢弃、打开编辑（跳到该块首个修改行并关闭审阅）
- 工作区 diff 可编辑：未暂存 / 未跟踪 / 冲突文件的差异视图可切换「编辑工作区文件」；并排显示左侧只读旧内容（删除行高亮）与右侧可编辑 CodeMirror 新内容（新增行高亮，语法高亮 + 撤销重做）；保存按原编码与换行符原子写回工作区并自动刷新 diff
- 内容搜索（`Ctrl+Shift+F`）：Rust `ignore` 遍历全部工作区根 + `regex` crate 匹配，逐文件流式事件 `search://content` 推送，可取消；支持区分大小写 / 全词 / 正则；按文件分组可折叠、显示根徽章与匹配预览高亮；点击匹配打开文件并跳到对应行列；无效正则内联报错；跳过二进制与大于 5 MB 的文件，单文件 / 全局匹配数有上限
- 文件名搜索跨项目：沿用 `Ctrl+P` 快速打开，跨所有根模糊搜索并在结果中显示「根/相对路径」
- 命令面板新增「搜索: 全局内容搜索…」「Git: 审阅更改（逐块暂存 / 丢弃）」
- 界面与体验同步优化：暗色主背景 `rgb(26,26,30)`，浅色主背景 `#ffffff`、浅色侧栏 `rgb(244,244,246)`（顶部标题栏与底部状态栏后在试用优化中改为透明 / 轻量背景），编辑器与滚动条配色同步；自建无边框标题栏（应用标识、当前文件与未保存圆点、拖拽 / 双击最大化、最小化 / 最大化(还原) / 关闭按钮、八方向透明缩放热区）；Git 远程操作、整组与行内操作、分支操作、差异视图工具栏及 hunk 操作等按钮图标化（保留 `aria-label` / `title`）；修复 `.git` 目录监听事件引发的刷新反馈循环

**M5 打磨发布**
- 合并冲突指引：Git 侧栏显示冲突引导卡（冲突文件数 / 正在进行的合并、变基或拣选、三步解决指引、「打开冲突文件」与「放弃合并 / 变基 / 拣选」确认）；冲突行提供「编辑冲突文件」「标记已解决」图标按钮；后端 `git_abort_operation` 可回滚进行中的合并 / 变基 / 拣选
- 编辑器冲突横幅：自动识别冲突文件或 `<<<<<<<` / `=======` / `>>>>>>>` 标记，显示「上一处 / 下一处」跳转与当前序号；仍有标记时禁用「标记冲突已解决」，清除标记后变为可点击并 `git add` 暂存文件
- 快捷键全量：`F1` 打开快捷键面板（按文件 / 导航与面板 / 编辑 / 布局与 Git 分组），`Ctrl+Shift+S` 保存所有文件，`Ctrl+Shift+E` 资源管理器，`Ctrl+Shift+G` Git 变更，`Ctrl+Shift+,` 打开设置文件，`Ctrl+Tab` / `Ctrl+Shift+Tab` 循环标签，``Ctrl+` `` 在当前目录打开外部终端，`F2` 性能面板；命令面板同步注册全部新命令
- 错误态：全局 `ErrorBoundary` 捕获渲染错误并可复制错误信息 / 重新加载界面；差异视图加载失败提供「重试加载差异」；缺失文件与终端打开失败给出明确状态栏错误
- 性能与调试：`?perf` 启动参数或 `F2` 打开性能面板，实时显示 FPS、最长帧、卡顿帧、单帧输入延迟、JS 堆内存、DOM 节点数，以及启动打点（`boot` / `first-frame` / `init-done` 等）和 `file-open` / `list-dir` / `git-status` / `search-first-result` / `search-total` 耗时；`window.__pantalaPerf` 供基准脚本读取
- 性能优化：WebView2 关闭无用特性并启用 `--disable-gpu --in-process-gpu` 等参数降低空闲内存；内容搜索改为并行 `ignore` 遍历 + 字节正则 + 原子全局配额；`list_dir` 直接 `read_dir` 并直接应用 `.ignore` / `.gitignore` / `.git/info/exclude` / 全局 gitignore 规则（1000 目录一级列表从 ~800 ms 降到 ~20 ms）；`git status` 改用 libgit2 并跳过 IPC 传输绝对路径；大文件编辑延迟全文同步到 store，保存时从编辑器状态取最新文本，输入延迟稳定在一帧内
- 打包与图标：桌面图标统一由 `assets/logo.png`（经 `assets/icon-source.png` 归一化）通过 `pnpm tauri icon` 生成；NSIS + MSI 双语产物配置 publisher、描述、DeveloperTool 分类、WebView2 下载引导与安装程序图标；额外生成绿色便携版 zip
- 性能基准（release 构建，基准夹具见开发记录）：

| 指标 | 目标 | 实测 |
|---|---|---|
| 安装包 | < 15 MB（MSI） | MSI **5.59 MiB**；NSIS 3.57 MiB；便携版 zip 4.7 MiB |
| 冷启动到可输入 | < 0.8 s | 屏幕捕获启动到首帧绘制：全新配置 719 ms，复用配置 419–681 ms；页面内 `first-frame` 246–346 ms、`init-done` 294–564 ms（20 标签） |
| 空闲内存（3 项目 / 20 标签） | < 120 MB | 私有工作集合计 **100.4 MB**（任务管理器「内存」口径；PrivatePageCount 合计 145.8 MB、WorkingSet 合计 414.2 MB） |
| 打开 10 万文件仓库 | 侧栏首屏 < 300 ms，不卡 | `init-start → root-painted` **75.8 ms**，`list_dir` 一级 1000 目录 21 ms |
| 1 GB 内容搜索（排除 node_modules） | 首条 < 150 ms，1 s 内出完大部分 | 首条 **36.1 ms**，总计 **726.7 ms**（220 文件 / 220 处；二次 30.8 / 556.8 ms） |
| Git status（5000 变更文件） | < 150 ms | **76.2 ms**（系统 `git status` 基线约 187–203 ms） |
| 1 MB 单文件语法高亮 | 滚动不掉帧 | 滚动 75.3 fps，平均帧 13.34 ms，最长帧 13.5 ms，>33 ms 帧 0；高亮 span 189 |
| 输入到上屏延迟 | < 16 ms（一帧） | 单帧测量最大 **12.7 ms**（面板峰值 12.5 ms，样本 9.4–12.7 ms） |

> 说明：性能数值用 release 可执行文件 + CDP 基准脚本测得。CDP 调试端口会显著推迟 WebView2 导航开始时间，因此冷启动同时用无调试端口的外部屏幕采集核对；内存采用 Windows 任务管理器展示的私有工作集口径。基准在 Windows 11 / WebView2 上进行，不同机器与后台负载会有波动。

E2E 回归：M7 20 项、M6 41 项、M5 43 项、M4 66 项、M3 59 项、M3-extra 22 项、试用优化专项 39 项全部通过（M4 中 2 项旧版不透明顶栏配色断言已按新版透明顶栏 + 卡片配色更新）。

**M7 启动体验、文件树完整性与图标体系**
- 窗口居中：主窗口配置 `center: true`，启动时在工作区正中间显示，不再偏向右下
- 剪贴板权限：Rust 侧通过 Tauri 权限请求回调自动允许 WebView2 的剪贴板读取，复制 / 粘贴相关操作不再反复弹出「想要查看复制到剪贴板的文本和图像」；错误信息的「复制错误信息」也改走 Rust 剪贴板命令
- 文件树完整显示 + 类型图标：
  - 资源管理器默认显示隐藏文件（点文件 / 点目录）与被 `.gitignore` / `.ignore` 忽略的文件（如 `node_modules`、`dist`），`.git` 始终隐藏；旧设置文件通过 `settingsVersion: 2` 一次性迁移打开两个开关。内容搜索仍固定跳过隐藏与被忽略目录，避免扫描 `node_modules` 拖慢搜索
  - 文件夹按名称匹配不同颜色与语义图标（`src` / `.vscode` / `node_modules` / `dist` / `public` / `scripts` 等）；文件按精确文件名和扩展名匹配图标与颜色（`package.json`、`.env*`、`Dockerfile`、`vite.config.*`、`tsconfig.json`、TypeScript / React / JavaScript / Python / C++ / Java / PHP / SQL / HTML / CSS / Markdown / JSON / YAML / 表格 / PDF / 图片 / 压缩包等）
- 全应用图标统一迁移到 [Hugeicons](https://hugeicons.com/)（`@hugeicons/react` + `@hugeicons/core-free-icons`）：功能栏、自建标题栏窗口控制、项目标签、资源管理器工具栏、搜索、Git 侧栏（含区分化的 fetch / pull / push）、分支面板、差异视图、审阅模式、状态栏、命令面板 / 快捷键 / 性能面板 / 冲突横幅等全部 UI 图标；仅提交图保留自绘 SVG

**M6 多项目标签与 Git 侧栏改版**
- 顶部栏项目标签页：每打开一个项目，在标题栏左侧追加一个标签（项目名首尾词首字母图标，背景取项目色；激活标签高亮，支持点击切换、关闭按钮、`+` 打开新项目，标签多时可横向滚动）；不再把多个项目的文件混在同一个树里
- 项目作用域：资源管理器文件树与内联筛选只显示当前激活项目；Git 侧栏跟随激活项目（非 Git 项目显示空状态，切回 Git 项目恢复其仓库，状态栏同步）；编辑器标签前显示所属项目色点；快速打开与全局内容搜索仍跨全部项目；会话持久化记住当前激活项目，打开文件 / 切换标签自动跟随到对应项目
- 源代码管理侧栏参考 VS Code 重排：标题栏 + 图标操作（搜索 / 审阅 / 刷新 / 返回资源管理器）；分支选择行与上游行分离；抓取 / 拉取 / 推送使用三枚不同颜色与语义的图标（云端下箭头 / 托盘下箭头 / 托盘上箭头）避免混淆；可折叠的「更改」与「时间线」区块，更改区包含带装饰的提交信息框、修正提交、已暂存计数与整行金色提交按钮，变更分组可折叠；历史提交图与引用徽章保持原样
- 卡片之间的侧栏分隔条去掉可见竖线，只保留透明拖拽热区（宽度、键盘调节、重置与宽度记忆不变）

**试用反馈优化**
- 框选渲染修复：`drawSelection` 的选区绘制在内容层之下，原先不透明的当前行背景会盖住光标所在行的选区。现将当前行高亮改为半透明，并按 CodeMirror 聚焦态选择器优先级设置选区颜色（深色 `#3a4660`、浅色 `#cfe0fb`）；从上往下、从下往上两个方向以及浅色主题下，光标所在行均显示与实际选区一致的高亮，复制内容与真实选区一致
- 应用图标：用 `assets/logo.png`（黑圆角方块 + 白色蜻蜓 + 复眼头）归一化生成 `assets/icon-source.png`（1024×1024，裁切留白并保留透明圆角），通过 `pnpm tauri icon` 重新生成 32 / 64 / 128 / 128@2x / `icon.png` / `icon.ico` / `icon.icns` / `Square*Logo` / `StoreLogo` 全套图标；窗口左上角功能栏与 favicon 使用 `/logo.png`（256px 优化版）；重新构建后调试窗口、任务栏、release 可执行文件、NSIS 安装/卸载程序与 MSI 均使用该图标
- UI 改版（参考图 2 风格，保持简约、轻量、克制）：
  - 窗口四周 1px 细边框；左侧竖向功能栏承载 logo 与资源管理器 / 搜索 / 源代码管理 / 外部终端 / 键盘快捷键 / 设置入口（Git 入口带变更数徽标，点击当前模式可折叠侧栏，快捷键与状态栏入口保持可用）
  - 资源管理器与编辑器改为 10px 圆角、1px 细边框、留缝的独立卡片（深色卡片 `#1e1e23`、主背景仍为 `rgb(26,26,30)`；浅色卡片 `rgb(244,244,246)`、主背景 `#ffffff`）；顶部标签收敛为编辑器卡片内的圆角 chip，状态栏更轻薄
  - 卡片之间为可拖动竖向分隔条：宽度限制 200–520px 并随窗口宽度收窄（始终给编辑器留出可用空间）；支持键盘 `←/→`（16px）、`Shift+←/→`（48px）、`Home/End` 到最小/最大、双击或 `Enter` 重置 256px；宽度写入 `localStorage` 的布局项，重启后恢复；拖动时只更新本地显示，松手时持久化

## 开发

```bash
pnpm install
pnpm tauri dev      # 启动开发窗口
pnpm tauri build    # 打包
# 注意：Git 功能依赖系统已安装 git 并位于 PATH 中
pnpm build          # 仅构建前端（tsc + vite build）
```

## 目录

```
src/
  app/App.tsx              应用布局、全局快捷键、fs 事件订阅
  components/explorer/     侧栏、虚拟滚动文件树、右键菜单与对话框
  components/editor/       CodeMirror 封装、标签页、查找替换条
  components/git/          源代码管理侧栏、分支面板、差异视图、审阅模式、可编辑差异、提交详情
  components/TitleBar.tsx  自建标题栏（窗口控制 + 拖拽 + 边缘缩放）
  components/ProjectTabs.tsx 顶部栏多项目标签页（项目色图标、切换、关闭、打开项目）
  components/errors...
  components/FileIcon.tsx  资源管理器文件/文件夹类型图标（Hugeicons + 类型配色映射）
  components/icons.tsx     Hugeicons 图标统一封装
  components/ActivityRail.tsx 左侧竖向功能栏（logo、视图切换、终端/快捷键/设置）
  components/CommandPalette.tsx  命令面板（Ctrl+Shift+P）
  components/GotoLine.tsx        跳转到行（Ctrl+G）
  components/SearchPanel.tsx     全局内容搜索侧栏（Ctrl+Shift+F）
  components/SettingsPanel.tsx   设置面板
  components/ShortcutsPanel.tsx  快捷键面板（F1）
  components/PerfPanel.tsx       性能面板（F2 / ?perf）
  components/ConflictBanner.tsx  编辑器冲突标记导航与标记已解决
  components/ErrorBoundary.tsx   全局错误边界
  components/PendingCloseDialog.tsx 未保存标签关闭确认
  components/QuickOpen.tsx Ctrl+P 快速打开
  components/StatusBar.tsx 状态栏
  stores/workspace.ts      Zustand 工作区状态（多根、树缓存、标签/分栏、设置、文件操作）
  stores/git.ts            Zustand Git 状态（仓库状态、分支、日志、差异视图/审阅、hunk 操作、远程操作）
  stores/search.ts         Zustand 内容搜索状态（流式结果、选项、取消）
  lib/                     Tauri 命令封装、语言懒加载、会话、设置、布局（侧栏宽度与边界）、项目归属/路径匹配、模糊匹配、编辑器状态/搜索/缩进指南/列选择/主题、diff 解析/高亮/提交图、性能打点
  styles/index.css         深色 / 浅色主题、窗口边框与 Tailwind
assets/logo.png            应用 logo 原图（黑圆角方块 + 白色蜻蜓）
assets/icon-source.png     归一化后的 1024 图标源，用于 `pnpm tauri icon assets/icon-source.png`
src-tauri/
  src/commands/fs.rs       list_dir（直接 read_dir + ignore 规则）/ 读写 / 新建 / 重命名 / 回收站 / 资源管理器
  src/commands/git.rs      Git：libgit2 状态/仓库发现，CLI 分支 / 暂存 / 丢弃 / 补丁应用 / diff / 提交 / 日志 / 拉取推送 / 放弃合并
  src/commands/watch.rs    notify 目录监听 + 300 ms 防抖合并（忽略 .git）
  src/commands/search.rs   快速打开与并行内容搜索流式推送 + 取消
  src/commands/terminal.rs 在系统终端打开当前目录
  src/commands/clipboard.rs 系统剪贴板
  tauri.conf.json          窗口、WebView2 参数与打包配置（无边框窗口）
  capabilities/default.json 权限（对话框 + 自建标题栏所需窗口控制/拖拽/缩放）
```
