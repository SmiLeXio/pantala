# Pantala 统一通知方案（M17）

> 目标：错误、成功提示、警告都走同一套美观的浮动卡片（toast），不再往功能面板里挤占空间；基于 [sonner](https://sonner.emilkowal.ski/)（React toast 库，轻量，无依赖）。

## 1. 现状问题

- 错误 / 警告 / 成功提示散落在各处：有的直接插在侧栏顶部、有的在面板底部、有的是自造的 `GitToast`，风格不统一
- 主要是「错误信息直接占用功能模块的空间」——一有错就把文件树 / 面板顶下去一截，既不好看也不稳定
- 部分提示没有关闭按钮、不会自动消失、不能复制错误详情

## 2. 方案：sonner + 统一的 `notify` 封装

### 2.1 依赖与挂载

- `pnpm add sonner`（runtime 依赖，gzip 后约几 KB）
- 在应用根组件（`src/app/App.tsx` 或 main.tsx）挂一次：

```tsx
import { Toaster } from "sonner";

<Toaster
  position="bottom-right"
  theme="system"            // 跟随应用深/浅色主题
  richColors                // error / success / warning / info 区分色
  closeButton
  duration={4000}           // 错误类可单独设 6000 或 Infinity（带「查看输出」时）
  visibleToasts={4}
  expand={false}
  toastOptions={{ className: "pantala-toast" }}
/>
```

- 在 `styles/index.css` 里用 CSS 变量让 toast 与 Pantala 的深/浅主题一致（卡片底色、边框、圆角 10px、字号与界面一致）；不要用默认的白色卡片硬怼深色主题
- 现有自造的 `GitToast` 组件废弃，统一改用 sonner

### 2.2 统一的封装（`src/lib/notify.ts`）

提供固定入口，避免各处直接调 sonner 参数乱写：

```ts
notify.error(title, { description?, detail?, action?, pin? })   // 默认 duration 6000，带「复制详情」
notify.success(title, { description? })                          // 2500ms
notify.info(title, { description? })
notify.warning(title, { description?, action? })
notify.promise(p, { loading, success, error })                   // 长操作：loading → 成功/失败
```

- 错误类 toast 默认带两个小动作：「复制详情」（复制 description + detail）和关闭；传 `action` 时追加（如「查看输出」「重试」）
- `detail` 只放在 toast 的可展开区域 / 复制内容里，不要直接铺一大段
- 同一类错误短时间重复触发时合并（sonner 的 `id` 参数，按 `类别 + 关键信息` 去重）

### 2.3 哪些走 toast，哪些留在原位（判定规则）

**走 toast（瞬时、全局、不阻塞操作）**
- Git 操作失败 / 成功：拉取、推送、获取、提交、合并、分支与工作树操作
- 文件操作失败：保存失败、重命名 / 删除 / 新建失败、编码转换失败
- 搜索 / 打开文件失败、终端启动失败、外部程序打开失败
- 数据库连接失败、查询失败、导入失败（与编辑区无关的瞬时错误）
- 设置文件无效、复制到剪贴板成功之类的轻提示
- 删除、丢弃、强制移除等带确认的危险操作失败提示

**留在原位（和特定对象、持续状态相关）**
- 表单输入校验（名称非法、必填为空）：显示在输入框下方
- 数据库 SQL 查询报错：保留在结果区（需要对照 SQL 看），同时可另发一条 toast「查询失败」
- 冲突引导卡 / 只读模式提示 / 空状态说明：属于面板内容，不是通知
- 状态栏的轻量状态文字（已保存、光标位置、当前分支）保留

### 2.4 要改的现有位置（逐个排查）

- `GitToast` → 移除，替换为 `notify.*`
- 资源管理器、搜索、设置、数据库、终端、编辑器里所有「内嵌的错误条 / 红色提示块」→ 改为 toast（`notify.error`）
- 批量操作（例如多个文件保存失败）合并成一条 toast：「3 个文件保存失败」+ 详情可展开

### 2.5 细节

- 位置：右下角（`bottom-right`），不遮挡状态栏可点区域；toast 容器 `z-index` 高于模态框
- 动画：用 sonner 默认滑入动画，保持轻量；`prefers-reduced-motion` 时尊重系统设置
- 可访问性：`aria-live`（sonner 自带）、Esc 关闭当前 toast
- 主题：深浅色切换时 toast 样式实时跟随

## 3. 验收

1. 触发各类错误（保存失败、Git 失败、数据库连接失败、设置 JSON 无效）→ 都表现为右下角卡片，面板布局不再被顶动
2. 成功类操作（提交成功、拉取成功、复制成功）→ 轻量 toast，自动消失
3. 错误 toast 的「复制详情」能复制出 Error 文本；Git 相关的「查看输出」能打开输出面板
4. 连续触发同一错误只显示一条（去重）；同时出现多条时最多显示 4 条，其余排队
5. 深色 / 浅色主题下卡片颜色、边框、对比度正常
6. 打包体积增量很小（sonner 本身几 KB）
