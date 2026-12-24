# Pantala（黄蜻）

超轻量代码编辑器，面向 AI 编码时代的「手动补刀」场景：秒开、省内存、关掉无感。

- 方案文档：[docs/plan.md](docs/plan.md)
- 命名记录：[docs/naming.md](docs/naming.md)

## 当前状态：M0 骨架

- Tauri 2 + Vite + React + TypeScript + Zustand + Tailwind CSS 4
- 打开文件夹（`tauri-plugin-dialog`），左侧文件树懒加载、可展开/折叠
- CodeMirror 6 编辑器：JS / TS / JSX / TSX / JSON / HTML / CSS / Markdown 高亮，语言包按需懒加载
- 标签页：打开 / 切换 / 中键或按钮关闭 / 未保存圆点
- `Ctrl+S` 原子保存（同目录临时文件写入后 rename 覆盖）
- 会话恢复：上次打开的文件夹、标签页、光标位置（`localStorage`）
- 深色主题

## 开发

```bash
pnpm install
pnpm tauri dev      # 启动开发窗口
pnpm tauri build    # 打包
pnpm build          # 仅构建前端（tsc + vite build）
```

## 目录

```
src/
  app/App.tsx              应用布局、全局快捷键
  components/explorer/     侧栏与文件树
  components/editor/       CodeMirror 封装、标签页
  components/StatusBar.tsx 状态栏
  stores/workspace.ts      Zustand 工作区状态
  lib/                     Tauri 命令封装、语言懒加载、会话、光标
  styles/index.css         深色主题与 Tailwind
src-tauri/
  src/commands/            list_dir / read_file / write_file_atomic
  tauri.conf.json          窗口与打包配置
```
