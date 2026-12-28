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
- 安装包约 4–6 MB，冷启动不到 1 秒，空闲内存约 100 MB
- Tauri 2（Rust 后端 + 系统 WebView2），界面用 React 19 + Vite + Tailwind CSS 4
- 无插件市场、无常驻语言服务，干完活随手关掉无负担

### 编辑
- CodeMirror 6 内核：JavaScript / TypeScript / JSON / HTML / CSS / Markdown / Python / Rust / C / C++ / Java / SQL / XML / YAML 高亮，按需懒加载；`.env` / `.env.*` / `*.env` 等 dotenv 文件内置专属高亮
- 查找替换、多光标、列选择、括号匹配与自动闭合、缩进指南
- 左右分栏（`Ctrl+\`）、标签页拖拽、固定、批量关闭；预览标签（单击文件树或快速打开临时预览并原地复用，双击 / 编辑 / 保存后固定）；活动标签切换带平滑滑动指示器
- 光标样式可选：闪烁 / 平滑呼吸 / 相位 / 扩展 / 常亮，配色自动跟随深色与浅色主题；光标平滑插入动画默认开启（可在设置或命令面板关闭）
- Markdown 预览：源码 / 阅读（原地切换为可读文档，悬停块显示原始 Markdown）/ 对照（左侧源码、右侧实时预览）三种模式，每个标签独立记忆
- 编码自动识别（UTF-8 / UTF-16 / GBK），保存保持原编码与换行符；`Ctrl+S` 原子写入

### Git
- Zed 风格的「修改 / 历史」Git 面板，全中文界面
- 修改页：已跟踪 / 未跟踪分组、每文件 `+增 / -删` 行数统计、文件级与 hunk 级暂存 / 取消暂存 / 丢弃
- 提交：提交信息输入框（`Ctrl+Enter`）、修正上次提交、提交已跟踪 / 提交已暂存
- 历史页：提交时间线、引用徽章、展开查看文件改动、差异视图（统一 / 并排 / 可编辑）
- 远程：获取 / 拉取 / 推送；合并冲突引导，解决后标记已解决，或一键放弃合并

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

## 技术栈

| 层 | 选型 |
| --- | --- |
| 应用外壳 | Tauri 2（Rust + 系统 WebView2） |
| 前端 | React 19 · TypeScript · Vite 6 · Zustand · Tailwind CSS 4 |
| 编辑器 | CodeMirror 6（语言包按需懒加载） |
| 图标 | Hugeicons |
| 终端 | xterm.js · portable-pty |
| Git | libgit2（`git2`，状态 / 日志 / 差异）+ 系统 `git` CLI（分支 / 工作树 / 合并 / 远程操作） |
| 文件与搜索 | `ignore` · `notify` · `regex` · `encoding_rs` · `trash` |

## 性能

release 构建在 Windows 11 / WebView2 上的实测（目标见 [docs/plan.md](docs/plan.md)）：

| 指标 | 实测 |
| --- | --- |
| 安装包 | MSI 5.85 MiB · NSIS 3.76 MiB · 便携版 5.17 MiB |
| 冷启动到首帧 | 约 0.4–0.7 s |
| 空闲内存（3 项目 / 20 标签） | 约 100 MB（任务管理器私有工作集） |
| 打开 10 万文件仓库首屏 | 约 76 ms |
| 1 GB 仓库内容搜索 | 首条约 36 ms，总计约 0.7 s |
| Git status（5000 个变更文件） | 约 76 ms |

> 数值随机器与后台负载会有波动；可用 `F2` 或 URL 加 `?perf` 打开内置性能面板查看实时指标。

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
| `F1` / `F2` | 快捷键面板 / 性能面板 |

完整快捷键见应用内 `F1` 面板。

## 项目结构

```
src/                      前端（React）
  components/explorer/    资源管理器侧栏与文件树
  components/editor/      CodeMirror 封装、标签页、查找替换
  components/git/         Git 侧栏、分支/工作树面板、差异视图
  components/terminal/    内嵌终端
  stores/                 Zustand 状态（workspace / git / terminal / search）
  lib/                    Tauri 命令封装、语言加载、会话、diff 解析等
src-tauri/                后端（Rust）
  src/commands/           fs · git · watch · search · terminal · clipboard
assets/                   logo 与图标源文件
docs/                     设计方案、命名记录、变更记录
```

## 文档

- [设计方案](docs/plan.md)
- [命名记录](docs/naming.md)
- [完整变更记录](docs/CHANGELOG.md)

## 许可证

本项目暂未指定开源许可证。
