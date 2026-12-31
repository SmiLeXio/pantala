# Pantala（黄蜻）

超轻量代码编辑器，面向 AI 编码时代的「手动补刀」场景：秒开、省内存、关掉无感。

- 方案文档：[docs/plan.md](docs/plan.md)
- 数据库模块方案：[docs/db-plan.md](docs/db-plan.md)
- 命名记录：[docs/naming.md](docs/naming.md)
- 发版流程：[docs/release.md](docs/release.md)

## Git Stash / Tag / Reflog（M22）

- Git 面板顶部新增「暂存」「标签」两个一级标签，「历史」内新增「提交 / Reflog」子标签；新增 `StashView` / `TagView` / `ReflogView` 与共用 `FileChangeList`（展开的改动文件统一按文件打开差异视图），`GitView` 扩展为 `changes | history | stashes | tags`
- Stash 后端（`extras.rs` / `read.rs`）：`git_stash_push`（`stash push --include-untracked` 可选 `-m`，无改动返回 `git.stash_empty`）、`git_stash_list`（`%gd / %H / %h / %gs / %aI`）、`git_stash_files`（`stash show --include-untracked --name-status -z --no-renames`，兼容旧版 git 回退）、`git_stash_apply`（apply / pop，冲突时返回结构化 `conflict` 结果与未合并文件路径且不丢弃 stash，其余错误按既有分类），`git_stash_drop`；`git_diff` / `git_file_pair` 新增 `stash` 模式：已跟踪改动对比 `stash^1..stash`，`-u` 保存的未跟踪文件读取第三父提交 `stash^3`，统一 / 并排差异与二进制提示可用
- 暂存界面：可填说明并勾选是否包含未跟踪文件，存在进行中操作或冲突 / 无更改时禁用并显示原因；记录行支持应用、弹出、删除确认，展开文件列表，打开差异视图查看暂存内容；`stash@{n}` 索引随列表变化时自动清理缓存与展开状态；应用 / 弹出会刷新工作区、暂存列表与提交历史，并同步仓库内已打开的干净编辑标签
- Tag 后端：`git_tags`（`for-each-ref --sort=-creatordate`，区分附注 / 轻量标签并剥离附注标签目标提交）、`git_tag_create`（本地校验 + `git check-ref-format` + 重名检查 + 目标 `^{commit}` 解析，说明留空创建轻量标签、填写创建 `-a -m` 附注标签）、`git_tag_delete`（仅删除本地标签）；错误码 `git.tag_invalid / git.tag_exists / git.tag_missing`
- 标签界面：列表筛选、附注 / 轻量徽章、目标短哈希 / 创建者 / 相对时间、展开文件列表并查看提交差异、删除确认（说明不影响远端与历史）；内联新建表单含名称、目标（默认 `HEAD`）与说明
- Reflog 后端：`git_reflog`（`git reflog --format=...` 读取选择器 / 哈希 / 操作说明 / 时间，空仓库与无记录返回空列表）、`git_reflog_reset`（校验哈希与 `soft | mixed | hard` 模式，存在进行中合并 / 变基 / 拣选时拒绝，写入队列后执行 `git reset --<mode>`）
- Reflog 界面：筛选框、说明文字、记录行展开改动 / 复制完整哈希 / 重置；重置确认框可选软重置（保留暂存区与工作区）、混合重置（保留工作区、清空暂存区）、硬重置（丢弃所有未提交改动，红色警告），并提示可通过 Reflog 再次找回当前 HEAD；重置成功后刷新状态 / 日志 / 分支 / 工作树 / Reflog 并同步工作区标签
- 验证：`pnpm exec tsc --noEmit`、`pnpm build` 通过；`cargo check` 通过（无新增告警）；`cargo test --lib` 51 项通过（新增 6 项：stash 列表 / name-status / 标签名校验 / 附注与轻量标签解析 / Reflog 解析 / 重置哈希校验）；在临时仓库验证了 `stash push -u`、`stash show --include-untracked --name-status -z`、按文件 `stash^1..stash` / `stash^3` 差异、`for-each-ref` 标签格式与 `reflog` 格式；未做界面级人工端到端验收，建议手动重点验证：暂存 / 应用 / 弹出冲突 / 删除、含未跟踪与二进制文件的暂存差异、附注 / 轻量标签创建与删除、名称非法与重名提示、Reflog 查看与三种重置

## SSH 远程模块：主机库 / SSH 终端 / SFTP / 脚本（M21）

- 新增可选「SSH 远程」模块（`docs/remote-plan.md`，默认关闭）：`RemotePanel` 提供「主机 / 脚本 / 文件」三个标签；开启时动态 import `stores/remote.ts` 并初始化事件与数据，关闭时 `remote_shutdown` 关闭全部 SSH / SFTP 会话、取消传输、关闭远程编辑标签并重置 store；`RemoteOverlays`（密码 / 口令 / 主机指纹 / 传输冲突弹窗与脚本运行弹窗）作为全局懒加载浮层挂在 `App.tsx`
- Rust 后端（`src-tauri/src/commands/remote/`）：`store.rs` 持久化主机 / 脚本 / 历史（`%APPDATA%\com.pantala.editor\remote-*.json`），密码与私钥口令仅存 Windows 凭据管理器（服务 `pantala-remote:<hostId>`，账户 `password` / `passphrase`）；`known_hosts.rs` 校验 `~/.ssh/known_hosts`（首次未知显示 SHA-256 指纹并信任写入，不匹配红色警告且仅可本次继续、不改写 known_hosts）；`ssh.rs` 基于 russh 0.67 支持密码 / 私钥（含加密私钥口令）/ ssh-agent 认证，15 秒连接超时、30 秒 keepalive，SSH 会话 id 从 1_000_001 起分配避免与本地 PTY 冲突，复用 `terminal://output` / `terminal://exit` 与新增 `remote://ssh-state` 事件，窗口大小变更同步 `window_change`；`sftp.rs` 提供列目录 / realpath / mkdir / rename / remove / chmod / 读取与写回 UTF-8 文本（8 MB 上限、二进制与编码校验、CRLF 保留、保存前 mtime 外部修改检测）；`transfer.rs` 以 64 KB 分块流式上传下载、进度节流 100 ms、取消与重试、冲突策略 `ask / overwrite / skip / rename`；`scripts.rs` 解析 `{{参数}}` / `{{参数:默认值}}`（支持中文变量名）并展开、缺失必填参数返回 `REMOTE.SCRIPT.MISSING_PARAMS`
- 前端 `lib/remote.ts` / `stores/remote.ts`：封装全部 Tauri 命令与类型；交互式连接循环处理主机指纹确认 / 不匹配警告、缺失或错误密码、私钥口令提示并仅在用户勾选时写入凭据管理器，一次性凭据仅缓存在当前进程内存供同主机 SFTP / 重连复用（保存主机、删除主机、关闭模块时清除）；传输队列串行执行并支持冲突「全部应用」，`remote://sftp-progress` 驱动进度与速度
- SSH 终端集成：`stores/terminal.ts` 扩展 `kind: "ssh"` 标签与 transport 注册表（`write / resize / close / restart`），新增 `openSshTab` / `updateSshTab` / `rebindSession`；`TerminalDock` 增加 SSH 标签图标与状态点、已断开徽标、重连 / 断开状态页；`SshTerminalExtras` 显示连接状态、`user@host`、退出码 / 原因、重新连接 / 断开按钮以及按当前主机（含分组）过滤的快捷脚本条；`terminal://exit` 事件支持退出码与消息
- SFTP 界面：`SftpPanel` 含主机选择、上级 / 路径栏 / 刷新、上传 / 新建文件夹 / 下载 / 打开 / 重命名 / 权限 / 删除工具栏、过滤框与隐藏文件开关、多选列表（Ctrl / Cmd 多选、双击进入目录或打开文件）、空状态与错误重试、底部容量与连接信息；拖拽上传使用 HTML5 文件拖放（Tauri 原生 `dragDropEnabled` 保持关闭以免破坏标签拖拽），浏览器读取拖入文件后交给后端 `remote_sftp_upload_bytes` 写入临时文件并走同一流式上传队列（单文件上限 16 MB），提示不支持拖入文件夹；`TransferQueue` 显示进度条、已传 / 总量、速度、状态，可取消 / 重试 / 清除已结束任务；本地新建 / 重命名 / chmod（含 644 / 755 快捷预设）/ 删除确认弹窗
- 远程就地编辑：`stores/workspace.ts` 支持 `Tab.remote` 元数据与 `openRemoteFile` / `updateRemoteTabPath` / `closeRemoteTabs`；保存走 `writeRemoteFile` 写回远端并更新 mtime，遇到 `REMOTE.SFTP.EXTERNAL_CHANGED` 时提示并保留脏状态（再次保存可写回）；`TabBar` 显示「远程」徽标，隐藏项目状态点并禁用本地文件资源管理器菜单项；远程标签不写入会话持久化
- 脚本：`RemotePanel` 脚本库支持搜索、新建 / 编辑（实时参数预览、适用目标全部主机或指定分组 / 主机）、删除确认、导入 / 导出 JSON（不含凭据）、执行历史搜索与清空；`ScriptRunDialog` 参数表单（必填校验、默认值、命令预览、复制命令）与目标选择（已连接的 SSH 终端或新开主机会话）；`SshTerminalExtras` 快捷条无参数脚本一键发送、带参数脚本打开参数弹窗；`SshTerminalExtras` / `RemotePanel` 与 store 均为懒加载模块的一部分
- 验证：`pnpm exec tsc --noEmit`、`pnpm build` 通过；`cargo check` 通过（远程模块无新增告警）；`cargo test remote::` 10 项通过（脚本模板参数解析 / 展开 / 必填缺失 / 适用目标、SFTP 路径拼接 / 上级 / 权限格式、传输重命名与文件名解析）；未连接真实 SSH 服务器进行端到端人工验收，建议在开启远程模块后重点手动验证：主机 CRUD 与凭据保存、首次指纹确认与不匹配警告、密码 / 私钥 / Agent 登录、SSH 终端交互与断线重连、SFTP 浏览 / 上传（选择器与拖入）/ 下载 / 冲突 / 取消 / 重试 / chmod、远程编辑保存与外部修改提示、脚本模板运行 / 快捷条 / 历史 / 导入导出

## 模块化与首次设置向导（M20）

- `settings.json` 新增 `modules: { git, terminal, database, remote }` 与 `onboarded`：默认 Git / 终端开启，数据库 / SSH 远程关闭，并兼容旧设置文件升级——保留全部已有设置，缺失字段按默认值补齐并写回，`onboarded` 为 false 时首次启动进入向导
- 首次设置向导（`Onboarding.tsx`，懒加载）：全窗口自建标题栏（logo 与最小化 / 最大化 / 关闭按钮，无侧栏、无状态栏），Pantala 标题与副标题，外观三段控件（跟随系统 / 浅色 / 深色，选择即时整页预览），以及 Git / 终端 / 数据库 / SSH 远程（SFTP + 脚本）四行模块开关与说明；支持 Tab / Space 切换、Enter 继续，Esc 无法跳过；点击「继续」写入 `onboarded: true`、`modules` 与 `theme` 并立即持久化，随后才恢复会话；向导只写设置，不提前初始化任何模块后端
- 设置新增「模块」分类（schema 生成四行开关）：开启模块后左侧入口立即出现并 toast 提示「已开启数据库模块，可在左侧栏进入」等；关闭时隐藏入口并清理资源——终端关闭全部 PTY 会话并隐藏底部面板，数据库取消运行中的查询、断开全部连接池并清空 SQL / 数据标签，Git 清理仓库状态、差异 / 审阅 / 分支面板与 Git 输出；存在活动终端或数据库标签时先弹出确认（如「关闭终端模块会关闭 N 个终端会话」）再执行；设置 → 更新与关于新增「重新运行首次设置向导」
- 模块化入口与加载控制：ActivityRail 按 `modules` 条件渲染 Git / 数据库 / 远程 / 终端入口（新增「远程」入口），Sidebar 根据模块显示 Git 侧栏 / 数据库侧栏 / 懒加载的 `RemotePanel` 或回退资源管理器；关闭 Git 时隐藏状态栏分支信息、冲突横幅、差异 / 审阅 / 分支面板并跳过仓库发现与刷新；关闭终端时拦截 Ctrl+`（反引号）快捷键、命令面板终端命令与 `package.json` 脚本执行；命令面板按模块过滤命令并支持切换模块（活动会话模块引导到设置确认）
- 懒加载与内存：设置面板、`Onboarding`、`RemotePanel`、数据库侧栏 / 工作区以及 Git 侧栏 / 分支面板 / 差异 / 审阅均保持独立懒加载 chunk（关闭对应模块时不加载），`index.html` 仅加载主包；数据库 store 仅在开启模块后点击入口 / 关闭清理时动态 import，启动时不加载任何数据库或远程 chunk，也不注册终端 / Git 事件监听
- 验证：`pnpm exec tsc --noEmit` 与 `pnpm build` 通过；设置解析 / 旧设置升级 / 模块默认值 / 序列化往返与快捷键分发守卫（未加载设置、向导中、解绑与改键）脚本测试通过；`dist/index.html` 仅预加载主脚本，`Onboarding` / `RemotePanel` / `DbSidebar` / `DbWorkspace` / `SettingsPanel` 均为独立 chunk

## 滚动条 / 模式切换 / Markdown 体验（M19）

- 滚动条自动隐藏（全局）：所有滚动容器默认滑块透明、轨道常隐，宽度占位不变；鼠标移入、滚轮 / 键盘滚动、拖动滑块时给容器加 `.scroll-active` 显示对应主题滑块，静止 / 离开 1 秒后 250ms 淡出（`src/lib/autoHideScrollbars.ts`，捕获阶段监听 `pointermove` / `scroll` / `keydown`），覆盖资源管理器、编辑器、Markdown 预览、Git / 数据库面板、xterm 等所有滚动容器
- Markdown 模式改为图标分段按钮（代码 `</>` / 分栏 / 聚焦）：抽出可复用 `SegmentedIconControl`，与顶部项目标签一致的滑动圆角指示器；源码 / 分栏 / 聚焦模式按 tab 记忆，聚焦模式按文档恢复阅读位置；新增 `Shift+Alt+1/2/3` 快捷键（接入 M18 注册表）与「设置 → Markdown → 分栏预览位置」（右 / 左 / 上 / 下）
- 聚焦模式升级为可编辑实时预览：点击标题 / 段落 / 列表项 / 引用 / 代码块 / 表格单元格直接行内编辑并即时写回同一份 Markdown 源码；支持 `Enter` 新段落、`Backspace` 合并、Tab 列表缩进、任务框切换、IME 组合输入；选中文字弹出浮动格式工具栏（粗体 / 斜体 / 删除线 / 行内代码 / 高亮 / 链接）
- 写作快捷键（可在「设置 → Markdown → 写作快捷键」整体关闭，注册为 M18 可自定义命令，作用域 Markdown）：`Ctrl+B/I`、`Ctrl+Shift+C/S`、`Ctrl+K`、`Ctrl+1…6 / 0`、`Ctrl+T`、`Ctrl+Shift+K/M/Q/I`、`Ctrl+Shift+[ / ]`、`Alt+X`、`F8` 专注模式、`F9` 打字机模式；源码与聚焦模式均生效
- 写作命令菜单（`/`）：在源码（CodeMirror）与聚焦模式行首 / 空白后输入 `/` 弹出命令菜单并随输入筛选，`↑↓` 选择、`Enter/Tab` 插入、`Esc` 关闭；内置标题 1–6、目录、分隔线、折叠块、引用、三类列表、代码块、图片、链接、表格、日期、行内 / 块级公式、五类提示块及 Mermaid 流程图 / 时序图 / 甘特图
- 渲染与交互：KaTeX 行内 `$...$` 与块级 `$$...$$` 公式（按需动态加载 JS + CSS）；Mermaid 代码块按需动态加载渲染，支持展开全部 / 收起；表格悬浮工具条可增删行列、删除表格；代码块悬停工具条支持复制代码与自动换行 / 横向滚动切换并记住选择；`==高亮==`；标题锚点跳转与后退历史；本地相对链接右键复制路径 / 打开 / 在文件树中定位；本地图片相对路径预览；粘贴截图保存到文档目录并插入 Markdown（目录模板支持 `${filename}`、`${date}`，源码与聚焦模式均支持）；标题目录（TOC）可钉住并拖动宽度；聚焦模式行号、专注模式淡化非当前段落、打字机模式当前块居中
- 新增设置分类「Markdown」：分栏预览位置、正文字体 / 字号（与编辑器独立）、正文宽度（标准 / 较宽 / 铺满）、表格不超出正文宽度、严格换行、Front Matter 竖排、标题编号、专注模式、打字机模式、格式工具栏、写作快捷键、标题目录、聚焦模式行号、加载网络图片、粘贴图片目录模板
- 后端新增 `read_binary_file`（32 MB 上限）与 `write_binary_file`（自动创建父目录）用于 Markdown 本地图片读取与粘贴保存；KaTeX / Mermaid 均为动态 import 独立 chunk，不进入首屏加载
- 验证：`pnpm exec tsc --noEmit`、`pnpm build` 通过（KaTeX / Mermaid 独立 chunk）；Markdown 解析（Front Matter、公式块、行内公式、高亮、严格换行、表格 / 列表）与 DOM 序列化 / 图片目录模板 / `/` 命令筛选脚本测试通过；Rust `cargo check` 通过

## 设置界面重构与快捷键系统（M18）

- 设置面板改为两栏布局（左分类导航 + 右内容），搜索框位于左侧栏顶部并在打开时自动聚焦（`Ctrl+,` 直接落入搜索）；搜索跨全部设置分类平铺展示结果、高亮命中词并显示当前值，↑↓ 选择、Enter 定位到对应分类并短暂高亮该行；记住上次停留的分类（`localStorage`），支持左 / 右方向键切换分类与 Esc / 遮罩关闭
- 设置项统一由 `src/lib/settingsSchema.ts` 描述（key / 分组 / 标题 / 描述 / 关键词 / 控件 / 范围），渲染、搜索、已修改圆点、单条与整页「恢复本页默认」以及底部「在 settings.json 中编辑」均从 schema 派生；不做用户级 / 项目级作用域切换
- 控件升级：布尔项使用可整行点击的 switch（不再使用 checkbox），主题为三张带迷你界面预览的卡片，字号为步进输入 + 实时示例预览，光标样式为下拉选择 + 与编辑器一致的动态光标预览（闪烁 / 平滑 / 相位 / 扩展 / 常亮），字体提供等宽示例预览，数字项提供步进 / 滑杆
- 快捷键系统：新增 `src/lib/keybindings.ts` 注册表统一管理原有全部全局与编辑器快捷键，持久化到 `settings.json` 的 `keybindings`（`null` 表示解绑，未出现表示默认）；ActivityRail 底部「键盘快捷键」入口移除，快捷键并入设置「快捷键」分类，支持按名称 / 按键搜索、点击录制改键（至少需要 Ctrl / Alt 或功能键，Esc 取消、Backspace 解绑）、冲突时提示占用者并可选择替换或取消、单条恢复与「全部恢复默认」；`F1` 打开设置并定位到快捷键分类
- 原 ShortcutsPanel 条目全部迁入注册表（文件保存 / 关闭、导航与面板、编辑查找 / 多光标、布局与 Git）；CodeMirror 可自定义的编辑器快捷键通过 Compartment 动态接入键位表并实时生效，内置键位以「内置」标记展示说明
- 命令面板直接改设置：schema 每一项生成「设置：xxx（当前值）」结果，点击跳转到设置对应位置并高亮；每个布尔项额外生成「切换 xxx」命令，执行后立即生效并弹出 toast 提示；命令面板按「命令 / 设置」分组展示并支持关键词搜索
- 设置面板继续动态 import 懒加载，深浅主题与弹层动画保持一致
- 同步提交后续方案文档 `docs/modules-plan.md`（M20 模块化与首次设置向导）与 `docs/remote-plan.md`（M21 SSH 远程）
- 验证：`pnpm exec tsc --noEmit` 与 `pnpm build` 通过；关键键位工具函数（规范化 / 冲突检测 / 解绑 / 编辑器键位映射）脚本校验通过

## 统一通知与 Git 层重构（M16 + M17）

**M17 统一通知**
- 引入 sonner（2.0.8），根组件挂载右下角 `Toaster`，通过 `styles/index.css` 的 Pantala CSS 变量跟随深 / 浅主题，最多同时显示 4 条；新增 `src/lib/notify.ts` 封装 `notify.error / success / info / warning / promise`，错误默认 6 秒、带「复制详情」，支持折叠详情、上下文动作与按 `类别 + 关键信息` 去重
- 废弃自造 `GitToast` 与面板内散落的瞬时错误条 / 红块，全部改走统一 toast：Git 操作、文件保存 / 重命名 / 删除 / 新建、搜索与打开失败、终端启动失败、数据库连接 / 查询 / 导入失败、剪贴板提示等；批量保存失败聚合为「N 个文件保存失败」；表单校验、SQL 查询结果区、冲突引导、只读提示与状态栏保留原位

**M16 Git 层重构（G0–G3）**
- G0：新增统一 `git` 进程封装 `cmd.rs`（`-c core.quotepath=false -c color.ui=false -c core.editor=true`、`LC_ALL=C`、`GIT_TERMINAL_PROMPT=0`，只读命令加 `GIT_OPTIONAL_LOCKS=0` 与 15 秒超时，流式解析 stderr 进度）；`error.rs` 提供 11 类错误分类、中文文案与动作按钮；`outlog.rs` 环形输出日志（300 条）通过 `git://output` 事件推送到新增的底部「Git 输出」面板，可复制 / 清空 / 按错误 toast 定位
- G1：读路径完全迁移到系统 `git` CLI：仓库发现用 `rev-parse --show-toplevel`，状态用 `git status --porcelain=v2 --branch -z`，日志用 `git log -z` 自定义字段，diff / 文件对 / 分支 / 工作树 / 提交文件均走 CLI；移除 `git2`（libgit2）依赖与旧读路径
- G2：写操作按仓库串行队列（`queue.rs`），通过 `git://operation` 推送 started / progress / done / failed 与排队数，解析 Receiving objects、Resolving deltas、Writing objects 等阶段百分比；状态栏与 Git 侧栏显示「拉取中 45%」等进度；拉取支持 `auto`（读取 `pull.rebase` / `pull.ff`）/ `ff-only` / `merge` / `rebase`，分叉时返回 `diverged` 弹选择框，冲突返回正常冲突状态；设置面板新增 Git 拉取策略
- G3：新增 `conflict.rs`：基于 `git ls-files -u -z` 返回冲突文件阶段与二进制标记，解决方式支持当前分支版本 / 传入版本 / 两者都保留（自实现 union 合并去标记）/ 标记已解决；merge / rebase / cherry-pick 支持继续、跳过（rebase）与放弃；前端冲突文件行、冲突引导与编辑器冲突横幅接入解决按钮，并说明 rebase 下 ours/theirs 语义对应
- G4：Git 错误 toast 接入后端 `actions`（重试 / 先拉取 / 改用合并 / 改用变基 / 查看冲突 / 去设置 / 查看输出等）并统一追加「查看输出」；冲突与拉取结果提示附「查看输出」动作；更新 README 特性与技术栈

**冲突可视化与 Git 面板体验优化**
- 修复无终端标签时点击错误 toast 的「查看输出」无反应：底部终端面板现在在仅有 Git 输出时也会挂载
- 审阅模式提示条独立成行，始终显示「逐块挑选要保留的 AI 修改：暂存、丢弃，或打开编辑器继续修改」，并在存在冲突时显示冲突文件数量
- 新增按冲突块可视化解决视图（审阅模式与冲突差异页）：解析 `<<<<<<<` / `|||||||` / `=======` / `>>>>>>>` 冲突块，左右并排展示「当前分支的版本 / 传入的版本」并做行级对齐高亮；每块支持保留当前分支、保留传入、两者都保留及撤销，支持 Alt+↑/↓ 切换冲突、Alt+1/2/3 快速选择，顶部固定栏显示剩余冲突块数、整文件解决与「标记为已解决并暂存」，rebase 场景按语义自动映射 git ours/theirs 并附说明
- Git 侧栏布局重构：顶部新增分支 / 仓库 / 上游 ↑↓ 同步栏与「获取 / 拉取 / 推送」显式按钮、冲突徽标与「Git 输出」入口；变更列表按「冲突 / 已暂存 / 更改」分区并支持分组暂存 / 取消暂存；更改进度分段切换「全部 / 已暂存 / 未暂存」；提交区改为「已跟踪 / 已暂存」分段选择 + 全宽提交按钮 + 文件计数；冲突文件行提供紧凑的当前分支 / 传入 / 两者 / 已解决快捷按钮；历史页新增提交筛选（主题 / 作者 / 哈希）
- 底部面板与 Git 输出统一：终端与 Git 输出共用底部区域；「Git 输出」标签与终端标签一样在悬停时显示标签内关闭按钮（移除输出面板内重复的关闭按钮），右侧 ✕ 统一为隐藏 / 显示底部面板；修复仅显示 Git 输出时点击隐藏无反应，关闭最后一个终端标签时若 Git 输出仍打开则保持底部面板可见
- 侧栏布局二次精简：仓库 chip 与「获取 / 拉取 / 推送」操作行合并为单行工具栏（分支 / 工作树选择 + 上游领先落后 + 紧凑幽灵操作按钮 + Git 输出入口）；移除顶栏重复的审阅图标，审阅按钮与范围筛选同排并修复「已暂存 / 未暂存」标签被截断；冲突引导压缩为两行紧凑卡片（标题 + 操作按钮、提示 + 审阅解决入口），rebase 说明缩短为一行；提交区改为 2 行输入框、更轻的分段控件与「全部已跟踪 / 仅暂存」文案
**验证**
- Rust 单元测试 35 项通过（错误分类 11 类、porcelain v2 解析、进度行解析、`ls-files -u` 阶段解析、union 冲突合并、路径安全校验等）；`pnpm exec tsc --noEmit` 与 `pnpm build` 通过
- 说明：GUI 手动验收项（见 `docs/git-plan.md` 第 6 节）未通过自动化 UI 驱动逐项执行；建议在真实仓库中重点复测分叉拉取（rebase / merge）、rebase 冲突继续 / 跳过 / 放弃与推送非快进提示

## 体验优化（v0.1.4）

- 数据库数据表编辑：表数据页支持双击 / `F2` / 右键编辑单元格（`Enter` 或失焦暂存、`Esc` 取消、`Shift+Enter` 换行），「设为 NULL」与撤销单格修改；「删除行 / 恢复行」先标记再统一保存；新增「保存 / 取消」工具栏按钮与未保存计数、标签脏标记；保存时按主键在单个事务中执行全部 UPDATE / DELETE，影响行数异常时回滚，且后端校验连接只读 / 全局写开关 / 表主键与列名，MySQL / PostgreSQL / SQLite 分别使用安全字面量转义；有未保存更改时禁用翻页 / 排序 / 过滤 / 刷新；只读连接、关闭全局写操作或表无主键时锁定编辑并提示原因
- `package.json` 脚本执行：`scripts` 每个脚本上方渲染「▷ 执行」CodeLens，点击后在项目内嵌终端中运行 `npm / pnpm / yarn / bun run <name>`（优先 `packageManager` 字段，其次按 lockfile 探测，默认 npm），运行前保存未保存的 `package.json`
- 验证：`pnpm exec tsc --noEmit`、`pnpm build` 通过；Rust 数据库单元测试 23 项（含同事务更新 / 删除、唯一键冲突回滚、过期主键拒绝、无主键拒绝、三种方言 SQL 生成）与更新模块 3 项通过；开发窗口 CDP E2E 验证表数据内联编辑 / 删除行保存并核对 SQLite 落盘、右键编辑 / 设为 NULL 菜单、取消更改、只读模式仅复制、`package.json` 脚本按钮执行并生成文件；版本号 0.1.4

## 体验优化（v0.1.3）

- Markdown：原「阅读模式」更名为「聚焦」，移除悬停显示源码，改为点击段落原地编辑（`Ctrl+Enter` / 失焦提交、`Esc` 取消），并同步隐藏的 CodeMirror 缓冲区
- 切换动画与排序：顶部项目标签、左侧 ActivityRail 改为与文件标签一致的滑动指示器；修复真实拖拽排序——关闭 Tauri 原生 `dragDropEnabled` 以免 WebView2 拦截 HTML5 拖放，并用同步引用跟踪拖拽源；修复文件标签 `drop` 冒泡到标签栏导致拖拽落点被重置的问题
- ActivityRail：数据库入口移到源代码管理下方，以与顶部 logo / 项目分隔一致的短横杠分隔
- 数据库侧栏：表行不再显示列数 / 行数，改为显示存储占用（MySQL / PostgreSQL / SQLite 列表接口返回 `size_bytes`），窄侧栏时自动隐藏以保证表名；单击表名不展开，仅左侧箭头展开；右键数据表可查看表数据 / 表结构并导出 CSV / JSON（已打开该表数据页时导出当前结果集，否则导出前 5000 行；超过 5000 行会提示）
- 数据库图标化：数据库类型改用彩色数据库图标（悬停提示类型），只读状态改用锁图标；SQL 连接下拉不再拼类型文字；移除数据页 / 结构页冗余信息
- 数据库数据页：移除顶部复制 / CSV / JSON 按钮，单元格右键菜单仅保留「复制单元格」；移除页面内部底部状态条，行列与分页信息统一显示在全局状态栏，切回文件时恢复文件状态
- 右键菜单：全局捕获阶段禁用 WebView2 原生右键菜单，只保留应用自定义右键菜单
- 设置面板：新增「关于与更新」，检查 GitHub Releases 最新正式版本；发现新版本后可在应用内直接下载 Windows 安装包并显示进度，流式写入缓存并校验文件大小与 SHA-256，下载完成后提示「立即重启并安装 / 稍后」；安装前先保存未保存文件，再静默运行 NSIS 安装包（`/S /UPDATE /R`）并退出以重启；缺少安装包或校验摘要时回退到发布页手动下载
- 内存优化：终端面板（xterm）、设置 / 命令面板 / 快速打开 / 跳转行 / 快捷键 / 性能面板改为按需懒加载，启动主包由 1286 KB 降至 911 KB（gzip 277 KB）；隔离配置空闲实测 PrivatePageCount 251.1 → 247.7 MB（渲染进程 36.6 → 34.2 MB），其余主要来自 WebView2 运行时固有开销
- 验证：`pnpm exec tsc --noEmit`、`pnpm build` 通过；Rust 数据库单元测试 17 项、更新模块单元测试 3 项通过；开发窗口 CDP + 真实系统鼠标拖拽 E2E 24 项全部通过（含项目 / 文件标签真实拖拽排序、原生右键菜单禁用、表右键菜单与 CSV / JSON 导出落盘、单元格菜单仅复制、更新下载进度 / 缓存 SHA-256 / 重启安装提示 / 非法地址拦截、懒加载终端）；版本号 0.1.3

## 当前状态：M0 + M1 + M2 + M3 + M4 + M5 + M6 + M7 + M8 + M9 + M10 + M11 + M12 + M13 + M14 + M15 + 试用优化 + 数据库模块（D0–D5）

**数据库模块（D0–D5）**
- 连接与凭据：支持 MySQL / MariaDB、PostgreSQL、SQLite；连接配置保存在 `%APPDATA%\com.pantala.editor\db-connections.json`（原子写入，版本 1），密码只存 Windows 凭据管理器（`keyring` 服务 `com.pantala.editor.db`，用户名即连接 ID），不落盘、不序列化、不进入日志；连接支持测试、SSL / CA 证书、颜色与备注；删除连接同步删除凭据
- 只读与安全：全局默认只读，设置面板可开启「允许数据库写操作」；每个连接可单独设为只读，且保存后立即更新已打开连接池的只读状态；后端 `db_execute` 与前端 `sqlclass` / `isWriteStatement` 双重识别写语句（含 `WITH ... AS (DELETE ...)` 等嵌套与多语句场景），只读时返回 `DB.READ_ONLY`；写操作（UPDATE / DELETE / DDL）执行前弹出确认框，无 WHERE 的 UPDATE / DELETE 显示额外警告并要求「仍然执行」
- 导航与表数据：ActivityRail 新增「数据库」入口；导航树 库 → 表 / 视图 → 列 / 索引，支持内联过滤、展开懒加载、连接测试 / 编辑 / 断开 / 删除、只读与需填写密码标记；表数据分页页（每页 200 行、上一页 / 下一页 / 跳页、列排序、单列 LIKE 过滤、虚拟滚动结果表格、单元格查看 / 复制、CSV（UTF-8 BOM + CRLF）/ JSON 导出）
- SQL 标签：CodeMirror 6 SQL 编辑器（按连接方言切换 MySQL / PostgreSQL / SQLite 高亮，编辑器内容与选区同步）；运行当前语句 / 选中语句 / 全部（`Ctrl+Enter` / `Ctrl+Shift+Enter`，命令按钮与快捷键并存）；多语句结果子标签；取消查询（SQLite 通过 progress handler 中断，网络数据库丢弃执行 future）；超时（默认 30 s，可设 1–600 s）；最大行数（默认 1000，1–100000，流式读取多取 1 行判断截断）；每连接查询历史最多 200 条（持久化到 `db-history.json`，可一键填回编辑器）
- 导入本机连接：只读扫描 DBeaver（`data-sources.json`）、DataGrip / IntelliJ IDEA（`dataSources.xml`）、Navicat（Windows 注册表 `HKCU\Software\PremiumSoft\Navicat*\Servers` 与测试夹具）、HeidiSQL（`servers*.json`）、MySQL Workbench（`connections.xml`），支持 JDBC URL 解析与类型映射；只提取主机、端口、库、用户、SSL / CA 等非敏感参数，不读取或解密密码；导入列表可全选 / 取消 / 逐项勾选，跳过项展示原因；导入后的网络连接标记「需填写密码」，SQLite 连接不标记，填写密码后自动清除标记；配置目录与来源路径写入备注
- 懒加载与内存约束：数据库侧栏（`DbSidebar`）、工作区（`DbWorkspace`）、状态库（`db`）、类型徽章（`DbKindBadge`）为独立 Vite chunk，`App.tsx` 使用 `React.lazy`，ActivityRail 点击时才动态 import `stores/db`；启动时不加载任何数据库 chunk、不创建连接池、不启动后台任务；首次打开连接才创建连接池，空闲 5 分钟由后台清理任务回收，无会话时清理任务自动退出，关闭连接最后一个标签 / 点击断开立即释放连接池；`Cargo.toml` 中 sqlx 默认关闭全部特性，仅开启 `runtime-tokio`、`tls-rustls-ring-native-roots`、`mysql`、`postgres`、`sqlite`、`chrono`、`uuid`、`json`、`bigdecimal`
- 自测与基准：Rust 单元测试 17 项（JDBC URL、连接类型映射、各工具解析与跳过规则、XML 解析、SQL 写语句分类、SQLite 驱动）+ 开发窗口 CDP E2E（D0 15 项、D1 18 项、D2 27 项、D3 34 项、D4 37 项、D5 9 项，全部通过）；release 构建对比 M15 基线：NSIS 3.79 → 6.10 MiB、MSI 5.88 → 10.08 MiB、便携版 5.20 → 8.11 MiB；冷启动与空闲内存在测量噪声内（3 项目 / 20 标签私有工作集 163.1 → 163.7 MB，PrivatePageCount 263.6 → 264.6 MB），启动时数据库 chunk 加载数为 0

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
- 状态栏：当前工作树与当前分支 chip（点击打开工作树 / 分支面板）、ahead/behind、变更数量；点击变更数量打开源代码管理侧栏
- 工作树 / 分支面板：Zed 风格浮动面板，列出工作树（分支 · 短 hash · 路径）、本地与远程分支并支持输入筛选；切换、新建工作树 / 分支（可基于 origin/main 或当前分支）、重命名、删除（未合并分支可强制删除）、合并本地分支到当前分支（行内按钮或右键菜单，确认框显示从 X 到 Y，脏工作区先拦截并要求提交或 stash，冲突时进入合并解决流程）、移除链接工作树（右键菜单或行内删除按钮，确认框显示名称与路径；有未提交改动或未保存标签时先提示并可选择「强制移除」；失效记录可清理）、远程分支 checkout 自动创建本地跟踪分支；已被其他工作树检出的分支标注所属工作树并一键切换；工作区有未提交更改时提供「携带改动切换 / 暂存改动并切换 / 取消」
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
- 快捷键全量：`F1` 打开快捷键面板（按文件 / 导航与面板 / 编辑 / 布局与 Git 分组），`Ctrl+Shift+S` 保存所有文件，`Ctrl+Shift+E` 资源管理器，`Ctrl+Shift+G` Git 变更，`Ctrl+Shift+,` 打开设置文件，`Ctrl+Tab` / `Ctrl+Shift+Tab` 循环标签，``Ctrl+` `` 显示 / 隐藏底部嵌入式终端面板，`F2` 性能面板；命令面板同步注册全部新命令
- 错误态：全局 `ErrorBoundary` 捕获渲染错误并可复制错误信息 / 重新加载界面；差异视图加载失败提供「重试加载差异」；缺失文件与终端打开失败给出明确状态栏错误
- 性能与调试：`?perf` 启动参数或 `F2` 打开性能面板，实时显示 FPS、最长帧、卡顿帧、单帧输入延迟、JS 堆内存、DOM 节点数，以及启动打点（`boot` / `first-frame` / `init-done` 等）和 `file-open` / `list-dir` / `git-status` / `search-first-result` / `search-total` 耗时；`window.__pantalaPerf` 供基准脚本读取
- 性能优化：WebView2 关闭无用特性并启用 `--disable-gpu --in-process-gpu` 等参数降低空闲内存；内容搜索改为并行 `ignore` 遍历 + 字节正则 + 原子全局配额；`list_dir` 直接 `read_dir` 并直接应用 `.ignore` / `.gitignore` / `.git/info/exclude` / 全局 gitignore 规则（1000 目录一级列表从 ~800 ms 降到 ~20 ms）；`git status` 改用 libgit2 并跳过 IPC 传输绝对路径；大文件编辑延迟全文同步到 store，保存时从编辑器状态取最新文本，输入延迟稳定在一帧内
- 打包与图标：桌面图标统一由 `assets/logo.png`（经 `assets/icon-source.png` 归一化）通过 `pnpm tauri icon` 生成；NSIS + MSI 双语产物配置 publisher、描述、DeveloperTool 分类、WebView2 下载引导与安装程序图标；额外生成绿色便携版 zip
- 性能基准（release 构建，基准夹具见开发记录）：

| 指标 | 目标 | 实测 |
|---|---|---|
| 安装包 | < 15 MB（MSI） | MSI **5.85 MiB**；NSIS 3.76 MiB；便携版 zip 5.17 MiB |
| 冷启动到可输入 | < 0.8 s | 屏幕捕获启动到首帧绘制：全新配置 719 ms，复用配置 419–681 ms；页面内 `first-frame` 246–346 ms、`init-done` 294–564 ms（20 标签） |
| 空闲内存（3 项目 / 20 标签） | < 120 MB | 私有工作集合计 **100.4 MB**（任务管理器「内存」口径；PrivatePageCount 合计 145.8 MB、WorkingSet 合计 414.2 MB） |
| 打开 10 万文件仓库 | 侧栏首屏 < 300 ms，不卡 | `init-start → root-painted` **75.8 ms**，`list_dir` 一级 1000 目录 21 ms |
| 1 GB 内容搜索（排除 node_modules） | 首条 < 150 ms，1 s 内出完大部分 | 首条 **36.1 ms**，总计 **726.7 ms**（220 文件 / 220 处；二次 30.8 / 556.8 ms） |
| Git status（5000 变更文件） | < 150 ms | **76.2 ms**（系统 `git status` 基线约 187–203 ms） |
| 1 MB 单文件语法高亮 | 滚动不掉帧 | 滚动 75.3 fps，平均帧 13.34 ms，最长帧 13.5 ms，>33 ms 帧 0；高亮 span 189 |
| 输入到上屏延迟 | < 16 ms（一帧） | 单帧测量最大 **12.7 ms**（面板峰值 12.5 ms，样本 9.4–12.7 ms） |

> 说明：性能数值用 release 可执行文件 + CDP 基准脚本测得。CDP 调试端口会显著推迟 WebView2 导航开始时间，因此冷启动同时用无调试端口的外部屏幕采集核对；内存采用 Windows 任务管理器展示的私有工作集口径。基准在 Windows 11 / WebView2 上进行，不同机器与后台负载会有波动。

E2E 回归：M15 24 项通过（光标平滑插入动画专项：`cursorSmoothCaretAnimation` 默认开启且布尔解析正确、设置面板复选框默认勾选、`drawSelection` 光标带上 `left / top / height` 过渡、rAF 采样确认移动 / 输入时光标平滑滑动而非瞬移、关闭开关后立即跳变无过渡、设置持久化到 `settings.json` 且 schema 版本保持 2；Markdown 预览专项：`.md` / `.markdown` / `.mdx` 路径识别、块级 / 行内解析（标题、段落、强调、行内代码、删除线、链接、图片、列表、任务列表、引用、代码围栏、表格、分隔线）、源码 / 阅读 / 对照模式切换按钮、阅读模式原地渲染且悬停块显示原始 Markdown、移出恢复渲染、对照模式左右并排且编辑实时刷新预览、非 Markdown 标签不显示控件、切回标签恢复各自模式、深浅主题配色跟随、切回源码恢复全宽编辑器；标签切换动画专项：仅一个共享滑块位于活动标签后方、点击切换时 rAF 采样确认滑块平滑移动、滑到对应位置、关闭标签后跟随新活动标签、活动标签使用滑块背景与高亮文字；无未捕获渲染错误）；M14 回归 33 项仍全部通过；M13 40 项通过（光标样式专项：设置面板五种光标样式选项与默认 blink、切换实时更新 `data-cursor-style`、blink / smooth / phase / expand / solid 的计算动画与过渡各不相同、smooth 呼吸明暗随时间切换、深色 / 浅色主题光标颜色跟随强调色、`cursorStyle` 持久化写入 `settings.json` 且非法值回退 blink；dotenv 专项：`.env` / `.env.*` / `*.env` / `dotenv` 等路径识别、注释 / KEY / 等号 / 引号字符串 / 未加引号值 / `$VAR` 与 `${VAR}` / 数字 / 布尔 / `export` 分词与配色、浅色 / 深色主题颜色切换、`.env.local` 高亮、差异视图 `.tok-dotenv-*` 类；预览标签专项：文件树单击新建单个预览标签（斜体 + 虚线样式）、再次单击替换同一位置不堆积、单击已打开普通文件不重复不降级、只替换预览槽且保留普通标签、双击文件树 / 双击预览标签 / 编辑 / 保存均固定为普通标签、关闭与 `preview` 会话持久化及刷新后恢复、Ctrl+P 单击延迟预览与双击固定且连续预览不堆积）；M13 40 项通过（分支合并专项：后端拒绝合并自身 / HEAD / 远程引用 / 不存在或非法分支、脏工作区返回专用错误且不改 HEAD；分支面板当前分支无合并按钮与右键菜单、其他本地分支行内按钮与右键菜单含图标、远程分支无合并入口、确认框显示来源与目标、取消不合并、脏工作区拦截并提示提交或 stash；快进合并 / 真正三方合并 / 冲突→解决→暂存→提交 / 冲突→放弃合并四条流程，验证合并提交父节点数、冲突文件与冲突引导、打开并保存冲突文件、放弃后恢复 HEAD 与干净工作区、成功 toast 与状态栏 / 日志刷新）；M12 23 项通过（移除工作树专项：后端拒绝主工作树 / 列表外路径 / 嵌套路径 / 锁定工作树，主工作树无移除入口，失效工作树清理，右键菜单与行内按钮移除干净工作树，未提交改动拒绝删除并弹出「强制移除」警告，取消保留文件，强制移除成功，移除已打开项目 / 标签的工作树后自动关闭项目与标签并刷新列表）；M11 22 项通过（状态栏与 Git 侧栏底部 chip 右键菜单复制原始分支名 / 工作树名，含斜杠分支名与 detached HEAD 别名场景）；M10 38 项通过（查找框图标、项目标签拖拽排序与持久化、文件标签右键十项菜单 / 固定 / 批量关闭确认队列 / 复制路径 / 两种资源管理器显示、并排差异长行换行单屏展示、终端 Ctrl+左键链接与后端 URL 校验）；M9 60 项通过（嵌入式终端专项：功能栏 / 命令面板 / 快捷键替换外部终端、真实 PowerShell 命令执行、多标签独立会话、隐藏恢复保留会话、拖拽高度记忆；Zed 风格工作树 / 分支面板专项：筛选、远程分支、创建工作树并打开为项目、切换工作树、工作树徽章、重命名 / 删除、Esc 与点击外部关闭、脏工作区切换提示）；M8 55 项通过（Git 面板改版专项：顶部 Tab、未提交范围、行数统计、分组/行勾选、暂存与取消暂存、提交已跟踪/已暂存、获取、历史列表与展开、多项目自动切换）；非 Git 的 UI 布局专项 29/30 项通过，唯一失败是旧版功能栏「外部终端」标签断言（M9 已按需求改为「终端」，对应能力由 M9 测试覆盖）；M7 20 项中 19 项通过，唯一失败是旧版「抓取 / 拉取 / 推送」图标按钮标签断言（M8 已按需求改为「获取」按钮 + 远程操作下拉菜单，对应能力由 M8 测试覆盖）；M3–M6 中针对旧版 Git 侧栏布局（「更改 / 时间线」分组、仓库下拉、提交详情弹窗）的断言已由 M8 新布局的对应测试替代。

**M15 光标平滑动画、Markdown 预览模式与标签切换动画**
- 光标平滑插入动画：`EditorSettings.cursorSmoothCaretAnimation` 新增布尔设置，默认 `true`（兼容旧 `settings.json`，缺失时默认开启），设置面板「编辑器」分区在光标样式下方提供「光标平滑插入动画」复选框，切换实时生效并写入 `settings.json`（schema 版本保持 2）；命令面板同步提供开关命令
  - 主编辑器容器暴露 `data-smooth-caret`，开启时为 `drawSelection` 光标层 `.cm-cursor` 的 `left` / `top` / `height` 添加 110 ms 缓动过渡，使光标移动、输入换行时平滑滑动；关闭时移除过渡立即跳变，不影响既有五种光标样式与淡入动画
- Markdown 预览模式：Markdown 标签（`.md` / `.markdown` / `.mdown` / `.mkd` / `.mdx`）自动显示右上角「源码 / 阅读 / 对照」浮动模式栏，每个标签独立记录当前模式（不持久化到会话；非 Markdown 标签强制源码并隐藏控件），命令面板新增阅读 / 对照切换命令
  - 阅读模式：当前编辑区原地切换为排版后的可读文档（标题层级、段落、加粗 / 斜体 / 删除线 / 行内代码、引用、有序 / 无序 / 任务列表、表格对齐、带语言标签的代码块、分隔线与链接）；鼠标悬停某个块时该块切换显示其原始 Markdown 源码，移出后恢复渲染效果（类 Obsidian 的按行显源）
  - 对照模式：左侧保留 CodeMirror 源码编辑、右侧并排实时渲染预览，编辑内容变化即时同步；编辑区容器保持挂载以保留 CodeMirror 状态与滚动位置，切回源码 / 对照时恢复焦点与光标测量
  - 无新增第三方依赖：`src/lib/markdown.ts` 自实现轻量块级 / 行内解析器（保留每块原始源码与行号），`src/components/editor/MarkdownPreview.tsx` 以 React 节点安全渲染，不注入 HTML；外链经 `openExternalUrl` 打开并拒绝 `javascript:` 等危险协议，相对路径或非 http(s) 图片显示占位文本；样式全部使用主题 CSS 变量，深色 / 浅色主题自动适配
- 文件标签切换动画（参考 Motion `js-tab-select` 的共享滑块效果）：`TabBar` 使用 `useLayoutEffect` 量测活动标签相对标签栏的位置与尺寸，渲染唯一的绝对定位滑块（`data-testid="tab-indicator"`），通过 `translate3d` 与 380 ms `cubic-bezier(0.22, 1, 0.36, 1)` 过渡在标签之间平滑滑动，同时平滑改变宽高；用 `ResizeObserver` 与窗口 resize 跟随布局变化，首次渲染不加动画避免闪入；活动标签改为高亮文字、滑块提供背景与描边；标签关闭、拖拽排序、预览 / 固定切换时滑块自动跟随

**M14 光标样式、Dotenv 高亮与预览标签**
- 光标样式：设置面板「编辑器」分区新增「光标样式」下拉（`blink` 默认 / `smooth` / `phase` / `expand` / `solid`），`EditorSettings.cursorStyle` 持久化到 `settings.json`（版本保持 2，非法值回退 `blink`），切换后实时生效
  - 基于 CodeMirror `drawSelection` 光标层实现：`blink` 阶梯式闪烁、`smooth` 无动画但由定时器切换透明度类名经 CSS 过渡实现呼吸、`phase` 缓入缓出相位透明动画、`expand` 光标 `scaleY` 缩放动画、`solid` 常亮；光标插入 / 移动时附带 110 ms 淡入过渡
  - 光标颜色取自主题强调色变量并带柔和外发光，深色 / 浅色主题自动适配；样式规则限定在主编辑器容器 `.pantala-editor`
- Dotenv 语法高亮：新增自定义 `StreamLanguage` 语言（`src/lib/dotenv.ts`），按文件名识别 `.env`、`.env.*`、`*.env`、`.envrc`、`dotenv` / `dotenv-*` / `*.dotenv`，懒加载语言包；状态栏语言显示 `Dotenv`
  - 分词覆盖 `#` 注释、`export` 关键字、KEY 名（加粗）、`=`、单 / 双引号字符串（含转义）、未加引号的词、`$VAR` / `${VAR}` 变量引用、数字（含小数 / 负号 / 科学计数）与 `true` / `false` / `null`
  - 编辑器高亮使用 `HighlightStyle` + CSS 变量，深色 / 浅色主题各有一套可读配色；只读差异视图通过 `dotenvClassHighlighter` 输出 `.tok-dotenv-*` 类名并跟随主题变量
- 预览标签（参考 VS Code）：`Tab.preview` 状态随会话持久化；标签名斜体 + 底部虚线区分，悬停提示「预览标签（双击固定为普通标签）」
  - 资源管理器文件树与内联筛选结果单击打开为预览标签；当前栏已有干净、未固定预览标签时原地复用同一槽位替换内容，不堆积标签；单击已打开的普通文件只聚焦，不改变其固定状态
  - 双击文件树 / 内联筛选条目、双击预览标签、点击右键菜单固定、编辑（输入 / 内容变更）或保存后自动转为普通标签；快速打开（`Ctrl+P`）单击延迟 220 ms 后按预览打开以便识别双击，双击条目直接固定，`Enter` 按预览打开
  - 预览标签参与关闭、关闭其他 / 右侧 / 已保存 / 全部关闭与会话恢复逻辑；固定标签仍按原逻辑跳过批量关闭

**M13 分支合并**
- 后端新增 `git_merge(repo, branch)`：仅允许合并本地分支并用 `validate_branch_name` / `git show-ref` 校验；拒绝合并到自身、detached HEAD、有进行中合并 / 变基 / 拣选或工作区不干净（返回 `git.merge_dirty`，提示先提交或 stash）；执行系统 `git merge --no-edit <branch>`（`run_raw` 设置 `GIT_MERGE_AUTOEDIT=no`）
- 返回结构化 `GitMergeResult`：`status` 为 `success` / `conflict` / `failed`，附带来源分支、`fastForward`、`upToDate`、`operation`、冲突文件列表与 git 输出详情。冲突不是普通错误，而是 `status: "conflict"`、`operation: "merge"` 并列出冲突文件；`detect_operation` 改用 libgit2 真实 gitdir，使链接工作树中的合并状态与既有 `git_abort_operation` 放弃合并能力一致可用
- 分支面板：本地非当前分支 hover 显示合并图标按钮，右键打开「分支菜单 → 合并到当前分支」；当前分支行不显示合并入口，远程分支不提供合并，detached HEAD 下禁用。点击前检查工作区状态，有未提交改动时先弹出提示框（含文件数并明确要求先提交或 stash，不执行合并）；干净时弹出确认框显示「从分支 X 合并到当前分支 Y」与取消 / 合并
- 合并结果：快进或三方合并成功后关闭面板，刷新仓库状态、分支 / 工作树列表与提交日志，更新状态栏消息并在右下角显示 toast；产生冲突时自动切到 Git 侧栏「修改」视图，复用现有冲突引导与文件行标注（打开冲突文件、编辑冲突文件、标记已解决 / 暂存、放弃合并确认），解决并暂存后提交即可完成合并（生成双父提交），「放弃合并」会恢复合并前的 HEAD 与工作区
- 新增全局 `GitToast` 浮动提示组件与 git store 的 `mergeBranch` / `toast` 状态

**M12 移除工作树（参考 Zed）**
- 后端新增 `git_worktree_remove(repo, path, force?)` 与 `git_worktree_prune(repo)`：只允许移除当前仓库 `git worktree list --porcelain` 中登记的链接工作树，拒绝主工作树、列表外 / 嵌套路径、裸仓库、锁定工作树以及目录已不存在（prunable）的记录
- 未提交改动保护：非强制移除前检测工作区状态，工作树有已修改 / 未暂存 / 未跟踪 / 冲突文件或 `git worktree remove` 因脏工作区失败时，不执行 `--force`，返回 `git.worktree_dirty` 错误；只有用户明确点击「强制移除」才传 `--force`。移除命令从主工作树目录执行，移除后尽力执行 `git worktree prune`
- 前端工作树列表：主工作树不提供移除入口；其他链接工作树 hover 显示行内移除按钮，并可右键打开「移除工作树」菜单。确认框显示工作树名称与完整路径；首次普通移除若检测到未提交改动，确认框切换为红色警告并只提供「取消 / 强制移除」；若 Pantala 中该目录开着项目或未保存标签，也会提示并纳入强制确认，同时显示将自动关闭的项目 / 标签页数量
- 移除成功后刷新工作树与分支列表并关闭该目录对应的终端、项目根和工作区标签页，状态栏提示关闭数量；存在失效工作树记录时，工作树分组标题右侧显示「清理失效 (N)」按钮，调用 `git_worktree_prune` 清理并刷新列表

**M11 复制分支名 / 工作树名**
- 状态栏左下方的当前工作树 / 当前分支 chip 以及 Git 侧栏底部的工作树 / 分支 chip 支持右键打开「分支与工作树菜单」，包含「复制分支名」「复制工作树名」两项（Hugeicons 图标），复制的是原始分支名 / 工作树目录名而非显示别名（detached HEAD 复制原始分支值，不复制 `HEAD@…`）；支持 `Esc` 与点击外部关闭，复制结果写入系统剪贴板并在状态栏提示

**M10 五项体验优化**
- 查找框图标统一 Hugeicons：`Ctrl+F` 查找框的展开替换、区分大小写、全词匹配、正则、上一个、下一个、关闭全部改用 `@hugeicons/core-free-icons`（`CaseSensitiveIcon` / `TextSelectIcon` / `AsteriskIcon` / 箭头 / `Cancel01Icon` 等），替换展开箭头旋转动画保留，`aria-label` / `title` / 开关状态与原有查找替换行为不变
- 顶部项目标签拖拽排序：项目标签可拖动到另一个标签的前 / 后，拖动中显示插入位置竖线与半透明源标签；新顺序立即写入工作区与会话存储，重启后保持，激活项目与资源管理器 / Git 状态不受影响
- 并排差异单屏展示：并排视图改为等宽两列（`basis-0`）并对旧 / 新两侧文本启用自动换行（`whitespace-pre-wrap` + `overflow-wrap:anywhere`），超长 `.env` 行在左右两列内折行，不再出现横向滚动条，无需手动滚动即可同屏对照变更前后；统一视图与可编辑模式保持不变
- 文件标签右键菜单：自定义菜单取代浏览器原生右键菜单，按顺序提供「关闭 / 关闭其他 / 关闭右侧标签页 / 关闭已保存 / 全部关闭 / 复制路径 / 复制相对路径 / 在文件资源管理器中显示 / 在资源管理器视图中显示 / 固定（取消固定）」，每项带 Hugeicons 图标
  - 「关闭其他 / 关闭右侧标签页 / 关闭已保存 / 全部关闭」对未保存标签沿用确认弹窗，多个未保存标签按队列逐个确认并显示剩余数量；批量关闭跳过已固定标签
  - 复制相对路径按标签所属项目根计算；「在文件资源管理器中显示」调用系统文件管理器；「在资源管理器视图中显示」自动切到资源管理器侧栏、激活所属项目、展开并加载祖先目录、滚动到该文件并高亮，同时清除筛选与菜单
  - 固定标签排在所在栏最前，标签显示 pin 图标，`pinned` 状态随会话持久化；右键菜单支持 `Esc` 与点击外部关闭
- 终端链接跳转：接入 `@xterm/addon-web-links` 并补充 OSC 8 `linkHandler`，按住 `Ctrl`（macOS 为 `Cmd`）左键点击终端中的 `http(s)` 链接调用后端 `open_external_url` 用系统默认浏览器打开；普通点击不触发；后端只允许 `http://` / `https://`，其他协议返回 `SHELL.INVALID_URL`（Windows 使用 `rundll32.exe url.dll,FileProtocolHandler`，macOS `open`，Linux `xdg-open`）
- 顺带优化工作树 / 分支面板加载顺序：分支列表在工作树信息加载完成后再显示，若用户在工作树信息尚未到达时点击分支，会先等待列表并识别「已被其他工作树检出的分支」，直接切换到对应工作树而不是误触发 checkout

**M9 嵌入式终端与 Zed 风格工作树 / 分支切换**
- 嵌入式终端：点击功能栏「终端」、命令面板「终端: 显示或隐藏终端面板」或 `Ctrl+\`` 打开底部终端面板，不再拉起系统外部终端
  - Rust 后端用 `portable-pty` 创建真实 PTY 会话（Windows 优先 `pwsh.exe`，否则 `powershell.exe -NoLogo`；Unix 使用 `$SHELL -l`），`terminal_open` / `terminal_write` / `terminal_resize` / `terminal_close` 管理生命周期，读取线程按流式 UTF-8 解码（正确处理跨块拆分的多字节字符）并通过 `terminal://output` / `terminal://exit` 事件推送
  - 前端使用 `@xterm/xterm` + `@xterm/addon-fit`，配色跟随深色 / 浅色主题；终端标题为当前目录名；支持多标签（`+` 新建终端、关闭、已退出徽章、`重新启动终端`、`隐藏终端面板`）；隐藏不销毁会话，再次打开保留滚动内容与正在运行的进程
  - 面板底部分隔条可拖拽调整高度并持久化到 `localStorage`（双击恢复默认）；终端聚焦时拦截全局编辑器快捷键避免误触，保留 `Ctrl+Shift+C` / `Ctrl+Shift+V` 复制粘贴；`Ctrl+\`` 在终端内也可直接隐藏面板
  - 每个会话保留 256 KB 输出回放缓冲，覆盖组件重挂载与 shell 初始提示符早于渲染到达的竞态
- Zed 风格工作树 / 分支面板：状态栏最左侧改为「工作树 chip + 分支 chip」，Git 侧栏底部同样提供「切换工作树 / 切换分支」chip，点击在底部弹出浮动面板
  - 面板顶部搜索框占位文案「查找工作树或分支，或输入名称以创建…」，输入即按名称 / 分支 / 提交摘要模糊筛选；支持 `↑` / `↓` 选择、`Enter` 确认、`Esc` 关闭、点击外部关闭
  - 分组依次为创建行、工作树、本地分支、远程分支：工作树行显示名称与「分支 · 短 hash · 路径」并勾选当前工作树；本地分支显示当前徽章、提交摘要、上游与短 hash，hover 可重命名 / 删除（删除与重命名沿用未合并强制删除、合并冲突等防误删流程）；已被其他工作树检出的分支显示「工作树 xxx」徽章，点击或 `Enter` 直接激活对应工作树项目
  - 输入新名称时提供「基于 origin/main 新建工作树」「基于当前分支新建工作树」「新建分支并切换」；输入已存在分支 / 工作树名称时隐藏创建行，`Enter` 直接切换；面板右上角 `+` 按钮进入新建分支模式，关闭按钮收起面板
  - 后端新增 `git_worktrees`（解析 `git worktree list --porcelain`，标记主工作树 / 当前工作树 / detached / bare / locked / prunable）与 `git_worktree_add`（工作树默认建在应用数据目录 `worktrees/<仓库名>/<名称>`；分支已存在则检出，否则基于指定远端或当前分支新建并校验非法名称）；新建后自动作为项目标签打开并刷新 Git 侧栏
  - 保留脏工作区切换确认：「携带改动切换 / 暂存改动并切换 / 取消」

**M8 Git 面板改版（参考 Zed）**
- 顶部两个 Tab：「修改」与「历史」，面板文案全中文；移除原「按项目切换」的仓库下拉
- 「修改」页：
  - 顶部「未提交」范围下拉（未提交 / 已暂存 / 未暂存）、「查看差异」（打开按当前范围过滤的审阅视图）与总 `+新增 / -删除` 行数统计；下一行「全部暂存」拆分下拉（全部暂存 / 全部取消暂存，切换到已暂存范围时主按钮自动变为全部取消暂存）
  - 文件按「已跟踪」「未跟踪」两组列出，可折叠并显示数量与整组勾选框；每行显示彩色状态图标（新增 / 修改 / 删除 / 重命名 / 未跟踪 / 冲突）、文件名、灰色省略目录、绿色 `+N` / 红色 `-N` 行数与暂存勾选框；hover 高亮、点击选中高亮并打开该文件差异；保留丢弃、忽略、冲突编辑 / 标记已解决等 hover 操作
  - 底部固定：分支行（分支名 + 点击切换分支、上游 ahead/behind、蓝色「获取」按钮及下拉：获取 / 拉取 / 推送 / 管理分支）、提交信息输入框（`Ctrl+Enter`）、修正上次提交与「提交已跟踪 / 提交已暂存」拆分下拉按钮（提交已跟踪会自动暂存已跟踪改动并提交，未勾选的未跟踪文件不包含；提交已暂存只提交当前暂存区）
  - 行数统计由独立 Rust 命令 `git_change_stats` 计算（`git diff --numstat HEAD` + 未跟踪文件流式行数统计，二进制为 0），不占用 `git status` 的 libgit2 快路径；当更改文件超过 200 个时自动省略行数统计（显示 `—`），避免在大型变更集上执行耗时的逐文件 diff
- 「历史」页：保持提交时间线按列表展示——每条显示提交信息、引用徽章、作者 · 相对时间（刚刚 / N 分钟前 / N 小时前 / N 天前 / N 个月前 / N 年前）· 短 hash；点击提交在列表内展开改动文件，点击文件打开该提交的差异视图，再次点击折叠（取代原提交详情弹窗）
- 仓库跟随当前项目：Git 面板直接使用顶部激活项目对应的仓库，切换项目时自动刷新状态与提交历史并清空面板临时状态与提示；非 Git 项目显示空状态；切换项目过程中保留当前 Tab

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
  - 窗口四周 1px 细边框；左侧竖向功能栏承载 logo 与资源管理器 / 搜索 / 源代码管理 / 终端 / 键盘快捷键 / 设置入口（Git 入口带变更数徽标，点击当前模式可折叠侧栏，快捷键与状态栏入口保持可用）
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
  components/git/          源代码管理侧栏（修改 / 历史）、Zed 风格工作树与分支面板、差异视图、审阅模式、可编辑差异
  components/terminal/     xterm.js 嵌入式终端停靠面板（多标签、拖拽高度、会话保活）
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
  components/GitToast.tsx  Git 操作浮动 toast（合并成功 / 冲突 / 失败提示）
  stores/workspace.ts      Zustand 工作区状态（多根、树缓存、标签/分栏、设置、文件操作）
  stores/git.ts            Zustand Git 状态（仓库状态、分支与工作树、日志、差异视图/审阅、hunk 操作、远程操作）
  stores/terminal.ts       Zustand 终端状态（PTY 会话、标签、输出回放缓冲、高度持久化）
  stores/search.ts         Zustand 内容搜索状态（流式结果、选项、取消）
  lib/                     Tauri 命令封装、语言懒加载、会话、设置、布局（侧栏宽度与边界）、项目归属/路径匹配、模糊匹配、编辑器状态/搜索/缩进指南/列选择/主题、diff 解析/高亮/提交图、性能打点
  styles/index.css         深色 / 浅色主题、窗口边框与 Tailwind
assets/logo.png            应用 logo 原图（黑圆角方块 + 白色蜻蜓）
assets/icon-source.png     归一化后的 1024 图标源，用于 `pnpm tauri icon assets/icon-source.png`
src-tauri/
  src/commands/fs.rs       list_dir（直接 read_dir + ignore 规则）/ 读写 / 新建 / 重命名 / 回收站 / 资源管理器
  src/commands/git.rs      Git：libgit2 状态/仓库发现，CLI 分支 / 工作树 / 合并 / 暂存 / 丢弃 / 补丁应用 / diff / 提交 / 日志 / 行数统计 / 拉取推送 / 放弃合并
  src/commands/watch.rs    notify 目录监听 + 300 ms 防抖合并（忽略 .git）
  src/commands/search.rs   快速打开与并行内容搜索流式推送 + 取消
  src/commands/terminal.rs portable-pty 嵌入式终端会话管理（PTY 读写、resize、退出事件）
  src/commands/clipboard.rs 系统剪贴板
  tauri.conf.json          窗口、WebView2 参数与打包配置（无边框窗口）
  capabilities/default.json 权限（对话框 + 自建标题栏所需窗口控制/拖拽/缩放）
```
