# Pantala Git 层重构方案（M16）

> 目标：让 Pantala 的 Git 体验接近 VS Code —— 错误说得清、拉取/推送有进度、合并冲突好解决。
> 路线：**统一以系统 `git` CLI 为唯一真相**，参考 VS Code `extensions/git` 的架构（MIT，可读其源码），libgit2 降为可选加速。

## 1. 现状的问题（读代码确认）

| 问题 | 位置 / 说明 |
| --- | --- |
| 拉取写死 `--no-rebase` | `git_pull`：本地与远端分叉时必定走合并、弹冲突；不尊重 `pull.rebase` / `pull.ff` |
| 错误提示粗糙 | `git_error()` 只给「Git {action}失败」+ 截断的 stderr；没有分类、没有下一步建议 |
| 没有「Git 输出」面板 | 原始命令与输出看不到，出问题只能看一行报错 |
| 没有进度 | fetch / pull / push 全程干等；不解析 stderr 的 `Receiving objects: 45%` 等进度行 |
| 没有操作队列 | 写操作可并发触发（连点按钮），状态容易错乱 |
| 读写两套实现 | status / log / diff 用 libgit2，写操作用 CLI；两边对 ignore、换行、子模块的判断可能不一致 |
| 冲突只到文件级 | 没有「采用当前 / 采用传入 / 两者都要」，没有 rebase / cherry-pick 的 continue、abort |

## 2. 目标

- 所有 Git 读写走系统 `git` CLI；行为与命令行 100% 一致
- 错误：分类 → 中文提示 → 可点的下一步动作；原始输出进「Git 输出」面板
- 写操作串行队列 + 进度事件（fetch / pull / push / checkout）
- 拉取策略可选：ff-only / merge / rebase（默认跟随 git 配置，无配置时用 ff-only）
- 冲突解决：文件级 + 内容级（采用当前 / 传入 / 两者），merge / rebase / cherry-pick 三种状态都能 continue / abort
- 保留现有功能不回归：状态栏、修改/历史面板、hunk 暂存、分支/工作树、合并、复制名称等全部照旧

**不做**：自研 rebase 交互编辑器、submodule 管理 UI、Git LFS、SSH 密钥管理界面（沿用系统凭据）。

## 3. 后端结构（src-tauri/src/commands/git/）

```
commands/git/
  mod.rs          Tauri 命令入口（对外函数名保持兼容，前端少改）
  cmd.rs          git 进程封装：run / run_stream / env 统一
  error.rs        GitError 分类与中文文案映射（code, message, hint, action）
  read.rs         status / log / diff / numstat / branch / worktree（读）
  write.rs        stage / unstage / discard / commit / checkout / branch / merge / worktree ...
  conflict.rs     冲突文件、stage 信息、ours/theirs 采纳、continue / abort
  queue.rs        每仓库写操作串行队列 + 进度事件
  outlog.rs       「Git 输出」环形日志（最近 300 条，广播给前端）
  types.rs        serde 模型
```

### 3.1 进程封装（cmd.rs）

- 统一参数：`git -c core.quotepath=false -c color.ui=false -c core.editor=true -c advice.detachedHead=false <子命令>`
- 环境：`LC_ALL=C`、`LANG=C`（让 stderr 稳定可解析）、`GIT_OPTIONAL_LOCKS=0`（只读命令）；需要交互认证时设 `GIT_TERMINAL_PROMPT=0` 让 Git Credential Manager 弹窗
- 读命令超时（如 15 s）；写命令不设超时但可取消
- 每条命令都记录到 `outlog`：时间、仓库、`git <args>`、exit code、stdout/stderr（截断 8 KB）

### 3.2 读：统一用 porcelain 输出

- 状态：`git status --porcelain=v2 --branch -z --untracked-files=normal`
  - 解析 `# branch.head / # branch.oid / # branch.upstream / # branch.ab`、`1 XY ...`（普通）、`2 ...`（重命名）、`u ...`（冲突）、`? path`（未跟踪）
  - 替代原来 libgit2 的 status，保证 ignore / autocrlf / 子模块判断与 CLI 一致
- 提交：`git log -z --format=...`（自定义分隔符，含 hash、parents、author、email、时间、refs、subject、body）
- 差异：`git diff` / `git diff --cached` / `git diff <rev>`；行数统计 `git diff --numstat -z`
- 分支 / 远程 / 工作树：沿用现有 CLI 命令与 porcelain 解析（已可用，只挪到 read.rs）
- 性能：状态刷新保持现有防抖 + 只对当前仓库 + 结果缓存；大仓库在 100 ms 量级从容可接受，必要时只对当前仓库节流

### 3.3 错误分类（error.rs）

`GitError { code, title, message, detail, actions: [{ label, command }] }`，前端 toast 直接展示并按 actions 渲染按钮。

| 触发（stderr 特征） | code | 中文提示 | 建议动作 |
| --- | --- | --- | --- |
| `not a git repository` | `git.not_a_repo` | 当前文件夹不是 Git 仓库 | 「初始化仓库」 |
| `could not read Username` / `Authentication failed` / `terminal prompts disabled` | `git.auth` | 远程仓库需要登录 | 「重试」「打开凭据管理器」 |
| `rejected` / `non-fast-forward` / `fetch first` | `git.non_fast_forward` | 远端有你本地没有的新提交 | 「先拉取」 |
| `divergent branches` / `need to specify how to reconcile` | `git.divergent` | 本地与远端已分叉 | 「变基并拉取」「合并并拉取」 |
| `CONFLICT` / `Merge conflict` | `git.conflict` | 有冲突文件需要解决 | 「查看冲突」 |
| `local changes ... would be overwritten` | `git.dirty` | 工作区改动会被覆盖 | 「先提交」「暂存改动」 |
| `Please tell me who you are` / `unable to auto-detect email` | `git.identity` | 未配置 Git 用户名 / 邮箱 | 「去设置」 |
| `Permission denied` / `Access denied` | `git.permission` | 没有权限 | 「查看输出」 |
| `Could not resolve host` / `timed out` / `Failed to connect` | `git.network` | 连不上远程 | 「重试」 |
| `not possible to fast-forward` | `git.ff_only` | 不能快进合并 | 「改用合并 / 变基」 |
| 其他 | `git.failed` | Git {操作}失败 | 「查看输出」 |

- 原始 stderr 一律进 `detail` 并写入 outlog；toast 的「查看输出」打开 Git 输出面板并定位到该条

### 3.4 写操作队列 + 进度（queue.rs）

- 每个仓库一个队列：同一时刻只跑一个写操作；新操作排队（可取消）；执行中前端按钮显示忙碌态
- 写操作执行时通过事件推送：`git://operation` `{ id, repo, op, phase: "started"|"progress"|"done"|"failed", progress?, text? }`
- 进度解析（stderr 逐行）：`remote: Counting objects: 12% (..)`、`Compressing objects`、`Receiving objects: 45% (123/456)`、`Resolving deltas`、`Writing objects`、`Checking out files` → `{ phase, percent, text }`
- 前端：状态栏 / 按钮显示「拉取中 45%」；失败时 toast 带错误分类

### 3.5 拉取策略（write.rs / 设置）

- 设置项 `git.pullMode`: `"auto"`（默认，跟 git 配置）| `"ff-only"` | `"merge"` | `"rebase"`
- `auto` 的判断顺序：仓库/全局 `pull.rebase=true` → rebase；`pull.ff=only` → ff-only；都没有 → ff-only
- 拉取流程：
  1. `git fetch --prune <remote>`
  2. 比较本地/上游 ahead-behind
  3. 已经是最新 → toast「已是最新」
  4. 可以快进 → `git merge --ff-only @{u}`
  5. 分叉 → 弹选择框：「变基到远端（rebase）」「合并远端生成合并提交（merge）」「取消」
  6. rebase 冲突 → 进入冲突解决（3.6），可继续 / 跳过 / 放弃
- 推送失败时若属 `git.non_fast_forward`，toast 提供「先拉取」

### 3.6 冲突解决（conflict.rs）

- 冲突状态检测：`git dir` 下 `MERGE_HEAD` / `rebase-merge` / `rebase-apply` / `CHERRY_PICK_HEAD`，统一返回 `operation` 类型
- 冲突文件：`git status --porcelain=v2` 的 `u` 条目；阶段信息 `git ls-files -u -z`（base / ours / theirs）
- 前端冲突文件行提供：打开冲突文件、**采用当前（ours）**、**采用传入（theirs）**、**两者都保留**、标记已解决（`git add`）
  - 「两者都保留」= 用 git 的 `--union` 方式或自己合并（按冲突块输出 ours+theirs 并去掉标记），保留双方内容
  - 注意 rebase 场景下 ours/theirs 语义与 merge 相反：UI 文案标明「当前分支的版本 / 传入的版本」，不要只写 ours/theirs
- 状态级操作：`git merge --continue` / `git merge --abort`、`git rebase --continue` / `--skip` / `--abort`、`git cherry-pick --continue` / `--abort`
- 编辑器内的冲突横幅沿用现有能力，增加「上一处 / 下一处」与标记已解决

## 4. 前端改动

- `stores/git.ts`：抽出统一调用封装；新增 `operation` 状态（当前写操作、进度、排队数）；错误统一交给通知系统（见 docs/notify-plan.md），不再在面板里塞大段红字
- `components/git/`：按钮在操作进行中禁用并显示进度；合并 / 拉取 / 推送结果显示 toast；冲突行加采纳按钮；拉取分叉时弹出选择对话框
- 新增 **Git 输出面板**（放在底部终端面板旁边的一个 tab，或从「设置 / 状态栏」打开）：显示 outlog 列表，可复制、清空；每条错误 toast 的「查看输出」可直接定位
- 保留现有的「修改 / 历史」面板、hunk 暂存、分支/工作树面板、合并确认框等交互与文案风格（全中文、深/浅色主题）

## 5. 里程碑

| 阶段 | 内容 |
| --- | --- |
| G0 | cmd.rs + error.rs + outlog.rs：统一进程封装、错误分类与中文文案、Git 输出日志 + 面板骨架 |
| G1 | read.rs：status 改 porcelain v2、log -z、diff 改统一封装；去掉不一致的 libgit2 读路径（可留加速但以 CLI 为准）|
| G2 | queue.rs：写操作串行队列 + 进度事件；pull 策略（auto/ff-only/merge/rebase）+ 分叉选择框；push/fetch/checkout 进度 |
| G3 | conflict.rs：ours/theirs/两者都保留、标记已解决；merge/rebase/cherry-pick 的 continue/abort；前端接入 |
| G4 | 前端打磨、toast 接入、自测、更新 docs/CHANGELOG.md、commit |

## 6. 验收标准（自测清单）

1. 错误提示：无网络 / 权限失败 / 非快进 / 分叉 / 脏工作区 / 未配置身份 → toast 显示明确中文原因 + 可点动作；「查看输出」能看到原始命令与 stderr
2. 拉取：ff 更新成功；已最新提示；本地远端分叉时弹选择框，rebase 与 merge 两条路都能走通；rebase 冲突可 continue / abort
3. 推送：首次推送自动 -u；非快进给出「先拉取」
4. 冲突：修改冲突文件后「采用当前 / 传入 / 两者」结果正确，标记已解决后暂存，提交完成合并；放弃合并恢复干净工作区
5. 写操作并发点击只执行一次，其余排队或忽略；进行中有进度显示
6. 现有功能回归：状态栏、修改/历史、hunk 暂存、分支/工作树、合并、复制分支/工作树名、删除分支/工作树全部正常
7. 大仓库（上万文件）status 刷新不卡（防抖 + 异步）
