# Pantala（黄蜻）

超轻量代码编辑器，面向 AI 编码时代的「手动补刀」场景：秒开、省内存、关掉无感。

- 方案文档：[docs/plan.md](docs/plan.md)
- 命名记录：[docs/naming.md](docs/naming.md)

## 当前状态：M0 + M1 + M2 + M3

**M0 骨架**
- Tauri 2 + Vite + React + TypeScript + Zustand + Tailwind CSS 4
- CodeMirror 6 编辑器：JS / TS / JSX / TSX / JSON / HTML / CSS / Markdown 高亮，语言包按需懒加载
- 标签页：打开 / 切换 / 关闭 / 未保存圆点；`Ctrl+S` 原子保存
- 会话恢复（`localStorage`）：工作区、标签页、光标位置、展开状态
- 深色主题

**M1 资源管理器**
- 多根工作区：一个窗口可添加/移除多个文件夹，侧栏按根分组，每个根有独立颜色标识
- 文件树：真实懒加载、虚拟滚动；遵循 `.gitignore` / `.ignore`（Rust `ignore` crate），设置里可切换「显示被忽略文件」「显示隐藏文件」（`.git` 始终隐藏）
- 文件操作：右键新建文件 / 新建文件夹 / 重命名 / 删除（移到回收站，`trash` crate）/ 在资源管理器中显示 / 复制路径；操作后自动刷新
- 文件监听：Rust `notify`，每个已展开目录独立非递归监听 + 300 ms 防抖合并，事件 `fs://change` 推送前端；树与已打开标签自动反映外部改动（未修改标签自动重载，有未保存修改时提示「磁盘已变更」不覆盖）
- 快速打开（`Ctrl+P`）：跨所有根目录按文件名模糊搜索（Rust `ignore` 遍历 + 子序列打分，流式事件推送，可取消）
- 侧栏内联过滤框：在当前已加载的文件中模糊筛选

**M2 编辑器完善**
- 查找替换（`Ctrl+F` / `Ctrl+H`）：当前选区预填、区分大小写 / 全词 / 正则、匹配计数、上一个 / 下一个（环绕）、替换当前与全部替换、可见范围高亮；无效正则内联提示
- 多光标与列选择：`Ctrl+D` 选中下一个相同项（可叠加多选区）、`Alt+点击` 添加光标、`Ctrl+Alt+↑/↓` 上下加光标、`Alt+拖动` 矩形列选择
- 编辑体验：括号匹配与自动闭合（含跳过右括号）、缩进指南、自动换行、行号、字号 / 字体 / Tab 宽度、可选的保存时清理行尾空白、自动保存（可设延迟）
- 分栏：`Ctrl+\` 切换左右两栏；各栏独立标签栏与编辑器状态；标签可拖拽排序、跨栏移动，中键关闭；关闭未保存标签时确认；空侧栏自动折叠
- 导航：`Ctrl+G` 跳转到行（支持 `行:列`）、`Ctrl+Shift+P` 命令面板（18 条命令，模糊筛选 + 键盘导航）、`Ctrl+B` 切换侧栏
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
- 实现：通过 Rust 异步命令调用系统 `git` CLI（不引入 libgit2，不阻塞 UI）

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
  components/git/          源代码管理侧栏、分支面板、差异视图、提交详情
  components/CommandPalette.tsx  命令面板（Ctrl+Shift+P）
  components/GotoLine.tsx        跳转到行（Ctrl+G）
  components/SettingsPanel.tsx   设置面板
  components/PendingCloseDialog.tsx 未保存标签关闭确认
  components/QuickOpen.tsx Ctrl+P 快速打开
  components/StatusBar.tsx 状态栏
  stores/workspace.ts      Zustand 工作区状态（多根、树缓存、标签/分栏、设置、文件操作）
  stores/git.ts            Zustand Git 状态（仓库状态、分支、日志、差异视图、远程操作）
  lib/                     Tauri 命令封装、语言懒加载、会话、设置、模糊匹配、编辑器状态/搜索/缩进指南/列选择/主题、diff 解析/高亮/提交图
  styles/index.css         深色主题与 Tailwind
src-tauri/
  src/commands/fs.rs       list_dir（ignore 规则）/ 读写 / 新建 / 重命名 / 回收站 / 资源管理器
  src/commands/git.rs      Git：状态 / 分支 / 暂存 / 丢弃 / diff / 提交 / 日志 / 拉取推送
  src/commands/watch.rs    notify 目录监听 + 300 ms 防抖合并
  src/commands/search.rs   快速打开流式搜索 + 取消
  src/commands/clipboard.rs 系统剪贴板
  tauri.conf.json          窗口与打包配置
```
