# Pantala 数据库管理模块 · 方案（草案）

> 目标：把「看库、跑 SQL、改两行数据」这件小事收进 Pantala，少开一个数据库客户端。
> 范围：初级阶段只做基础能力，不做专业级工具（ER 图、数据同步、备份恢复等先不做）。

## 1. 用 Rust 写数据库管理软件靠不靠谱

靠谱，而且和 Pantala 现有架构（Tauri 2 · Rust · React · CodeMirror 6）天然合。

- **驱动成熟**：`sqlx` 一套 API 覆盖 MySQL / MariaDB、PostgreSQL、SQLite，MSSQL（`tiberius` / sqlx 0.8 的 mssql 特性）也可做；纯 Rust 实现，不依赖本机安装数据库客户端库，打包只多几 MB。
- **异步不阻塞**：sqlx 是 tokio 异步的，查询跑在 Rust 侧，慢查询不会卡界面；取消、超时、行数上限都容易做。
- **复用现有 UI**：SQL 编辑直接复用 Pantala 的 CodeMirror 6（已有 SQL 高亮）、标签页、内嵌终端；结果表格是新的虚拟滚动表格组件。
- **代价**：每个库的元数据查询 SQL 各写一份（查表、列、索引的方言差异）；类型映射要小心（DECIMAL/BIGINT 精度、时区、二进制）。

**不建议**在 Pantala 里塞 JDBC / 调用外部数据库客户端；驱动全部走纯 Rust。

## 2. 支持哪些数据库（按优先级）

| 优先级 | 库 | 驱动 | 说明 |
| --- | --- | --- | --- |
| P0 | MySQL / MariaDB | `sqlx` (mysql) | 使用最多，先做 |
| P0 | PostgreSQL | `sqlx` (postgres) | |
| P0 | SQLite | `sqlx` (sqlite) | 文件型，验证最快 |
| P1 | SQL Server | `tiberius` / sqlx mssql | |
| P2 | Oracle、达梦、人大金仓等 | 需单独评估 | 驱动支持弱，先不做 |
| 不做 | Redis / MongoDB 等非关系型 | — | 不是一类东西，以后另说 |

## 3. 初级阶段功能清单

**连接管理**
- 新建 / 编辑 / 删除 / 测试连接：主机、端口、用户、密码、库名、SSL 参数（开关 + 证书路径）、颜色标签、备注
- 密码不落明文：元数据存 `%APPDATA%\com.pantala.editor\db-connections.json`，密码进 Windows 凭据管理器（`keyring` crate，跨平台后可换系统钥匙串）
- **从本机已有数据库工具导入连接**（见第 4 节）

**数据库导航**
- 左侧「数据库」面板（ActivityRail 新增入口）：连接 → 数据库 → 表 / 视图 → 列 / 索引，逐级懒加载
- 表名 / 列名模糊过滤；刷新按钮；显示每张表的列数 / 估算行数
- 表结构视图：列名、类型、可空、主键、默认值、索引（只读展示）

**表数据查看**
- 双击表打开数据页：`SELECT * FROM ... LIMIT n OFFSET m`，每页 200 行，上一页 / 下一页 / 跳页
- 列排序（点表头）、单列快速过滤、单元格内容复制
- 单元格编辑（P1 阶段再开，默认只读）：主键定位 + 确认后执行 UPDATE，带「无主键表禁止编辑」保护
- 导出当前结果集为 CSV / JSON

**SQL 编辑器与执行**
- 复用 CodeMirror 6 的 SQL 高亮；每个查询是一个「SQL 标签」（非文件标签，和现有标签机制并列）
- 运行选中 / 当前语句 / 全部（`Ctrl+Enter` / `Ctrl+Shift+Enter`），多语句按 `;` 拆分，多条结果以子标签展示
- 结果网格：虚拟滚动、NULL 单独显示、类型对齐（数字右对齐）、大字段截断可展开
- 错误显示行号 + 数据库原始消息；查询进行中可取消
- 安全护栏：默认行数上限 1000（可改）、单条查询超时 30 s；UPDATE / DELETE 不带 WHERE 弹确认；连接可设「只读模式」（拒绝一切写语句）
- 查询历史（最近 200 条，按连接存）

**明确不做（本阶段）**
ER 图、数据传输 / 同步、结构对比、备份恢复、用户权限管理、存储过程调试、NoSQL、SSH 隧道（后续再说，先支持直连和 SSL）。

## 4. 导入本机已有工具的数据库连接

思路：**只读**各工具在用户目录 / 注册表里的配置文件，扫出连接参数，列成清单让你勾选导入；密码通常被各家加密，初级阶段不破解，导入后提示「密码需重新输入」并测试连接。数据全部来自本机你自己装的软件，不改动它们的配置。

| 工具 | 常见位置（Windows） | 能拿到 |
| --- | --- | --- |
| DBeaver | `%APPDATA%\DBeaverData\workspace*\General\.dbeaver\data-sources.json` | 名称、类型、主机端口、库、用户、SSL 参数（密码在 `credentials-config.json` 里加密） |
| DataGrip / IDEA Database 插件 | `%APPDATA%\JetBrains\DataGrip*/options/dataSources.xml`、`%APPDATA%\JetBrains\IntelliJIdea*/options/dataSources.xml` | 名称、驱动、JDBC URL、用户名（密码在凭据存储） |
| Navicat | 注册表 `HKCU\Software\PremiumSoft\Navicat*\Servers\<名称>` | 主机、端口、库、用户名（密码加密） |
| HeidiSQL | `%APPDATA%\HeidiSQL\servers*.json` | 主机、端口、库、用户名（密码加密） |
| MySQL Workbench | `%APPDATA%\MySQL\Workbench\connections.xml` | 名称、主机、端口、用户名 |
| VS Code SQL 扩展（如 SQLTools） | 各扩展的 settings.json | 连接参数（散文格式，能读则读） |

实现要点：
- 各工具解析器做成独立 `importers/<tool>.rs`，每个输出统一结构 `{ source, name, kind, host, port, database, user, filePath, ssl }`
- 扫描失败 / 文件不存在 / 版本不认识的格式一律跳过并显示原因，不抛错中断
- 导入对话框：列出所有发现的连接（工具图标 + 名称 + host:port），支持全选 / 逐选；导入后落到 Pantala 自己的连接列表，标注来源
- 密码：导入后状态标「需填写」，填一次存进凭据管理器
- 上面路径以本机实际安装为准，开发时逐一现场验证再定版

## 5. 架构设计（在 Pantala 里怎么放）

```
前端（React）
  components/db/  连接树、连接编辑弹窗、数据页、结果表格、导入向导
  stores/db.ts    Zustand：连接、会话、结果集、历史
  ── Tauri invoke ──
Rust（src-tauri/src/commands/db/）
  mod.rs          Tauri 命令入口
  model.rs        连接配置、元数据、结果集、错误结构
  driver/mod.rs   trait DbDriver
    mysql.rs / postgres.rs / sqlite.rs / mssql.rs
    metadata 查询、类型映射、SQL 方言拼接
  session.rs      会话注册表：sessionId → 连接池；取消令牌；超时
  secret.rs       keyring 读写密码
  import/         dbeaver.rs、jetbrains.rs、navicat.rs、heidi.rs、workbench.rs
```

**关键设计**

- **驱动抽象**：`trait DbDriver` 提供 `connect / ping / list_databases / list_tables / list_columns / list_indexes / query / cancel`，每个库一个实现，元数据 SQL 各自写。
- **会话与连接池**：一个连接一个 `Pool`（sqlx 自带），打开库时建立、闲置超时自动释放；`sessionId` 给前端引用，断开 / 关闭标签时释放。
- **流式结果**：`db_query` 先执行、拿列信息，再按 500 行一批通过 `db://result-chunk` 事件推给前端，前端虚拟表格边收边画；超过行数上限自动停止拉取（游标暂停），前端可「继续加载」。
- **取消与超时**：每个查询挂 `CancellationToken`；按驱动尽量发 `KILL QUERY`，不行就丢弃 future 并回收连接。
- **类型映射**（易踩坑，先定规矩）：
  - 整数 / 浮点 / 文本 / 布尔 → 原生 JSON；`NULL` → null（界面显示灰色 NULL）
  - `DECIMAL/NUMERIC`、超过 2^53 的 `BIGINT` → 字符串，不丢精度
  - 时间戳 → 统一带时区字符串（UTC 存储，展示按本地）
  - `BLOB/BYTEA` → 长度 + 十六进制预览
- **多项目 / 多连接**：数据库面板全局，不跟项目走（连接不归属某个项目）。
- **状态与恢复**：会话恢复不放查询结果（重开即重连）；查询历史按连接存到应用配置目录。

## 6. 界面草图（文字版）

- ActivityRail 加一个「数据库」图标（圆柱），点开左侧数据库面板卡片
- 面板顶部：连接列表 / 新建连接 / 导入连接（扫本机） / 过滤框
- 连接树：`连接名(颜色标签) → 数据库 → 表/视图 → 列/索引`，双击表 → 打开数据标签
- 编辑区标签类型新增一种「数据 / SQL」：上方 SQL 或分页栏，中间结果网格，底部状态（行数、耗时、取消按钮）

## 7. 里程碑（建议）

| 阶段 | 内容 | 产出 |
| --- | --- | --- |
| D0 | `sqlx` 接入 + 连接配置模型 + 凭据管理；MySQL / PostgreSQL / SQLite 连接与测试 | 能连上、能列出库 |
| D1 | 数据库面板 + 导航树（库 → 表 / 视图 → 列）+ 表结构视图 | 能浏览结构 |
| D2 | 表数据页（分页、排序、过滤、复制、导出 CSV/JSON） | 能看数据 |
| D3 | SQL 标签页 + 执行 / 取消 / 超时 / 行数上限 / 多结果集 / 查询历史 | 能跑 SQL |
| D4 | 本机连接导入（DBeaver、DataGrip/IDEA、Navicat、HeidiSQL、Workbench） | 不用重新输一遍连接 |
| D5 | 打磨：只读模式、写操作确认、错误提示、快捷键、README | 可发布 |

每个阶段都按 Pantala 现有节奏：自测 → 截图 / E2E → commit。

## 8. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 各家密码加密无法通用解开 | 初级阶段只导参数，密码用户重填；不破解、不写死某家算法 |
| 类型映射出错（精度 / 时区 / 字符集） | 先立映射表，专门写单测；DECIMAL / 大整数走字符串 |
| 大结果集 / 慢查询拖死界面或内存 | 行数上限 + 流式分批 + 取消 + 超时；默认只读 |
| 元数据查询方言差异多 | 每个驱动单独写，先只做 MySQL/PG/SQLite 三家覆盖大纲 |
| 打包体积变大 | 只开需要的 sqlx feature；编完对比体积，目标仍 < 15 MB |
| 误操作改坏数据 | 默认只读；写操作确认；无主键表禁止编辑；事务包裹单次编辑 |
| 导入解析依赖用户本机软件版本 | 解析器容错：认不出的版本跳过并说明原因 |

## 9. 需要你拍板的几点

1. 首批支持哪几家？建议 MySQL / PostgreSQL / SQLite 三家先做，SQL Server 跟上。
2. 初级阶段要不要开放「编辑单元格 / 执行写语句」？建议：默认只读，设置里开写，且写操作带确认。
3. 导入连接是否同意「只导配置、不破解密码」？这是最稳的路线。
