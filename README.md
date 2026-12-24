# Pantala（黄蜻）

超轻量代码编辑器，面向 AI 编码时代的「手动补刀」场景：秒开、省内存、关掉无感。

- 方案文档：[docs/plan.md](docs/plan.md)
- 命名记录：[docs/naming.md](docs/naming.md)

## 当前状态：M0 + M1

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
  app/App.tsx              应用布局、全局快捷键、fs 事件订阅
  components/explorer/     侧栏、虚拟滚动文件树、右键菜单与对话框
  components/editor/       CodeMirror 封装、标签页
  components/QuickOpen.tsx Ctrl+P 快速打开
  components/StatusBar.tsx 状态栏
  stores/workspace.ts      Zustand 工作区状态（多根、树缓存、标签、文件操作）
  lib/                     Tauri 命令封装、语言懒加载、会话、设置、模糊匹配
  styles/index.css         深色主题与 Tailwind
src-tauri/
  src/commands/fs.rs       list_dir（ignore 规则）/ 读写 / 新建 / 重命名 / 回收站 / 资源管理器
  src/commands/watch.rs    notify 目录监听 + 300 ms 防抖合并
  src/commands/search.rs   快速打开流式搜索 + 取消
  src/commands/clipboard.rs 系统剪贴板
  tauri.conf.json          窗口与打包配置
```
