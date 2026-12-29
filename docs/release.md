# 发版流程

Pantala 的「检查更新」直接读取 GitHub Releases 的最新正式版本，因此发版只需要：升级版本号 → 构建 → 上传 Release 资产。上传完成后，旧版本客户端在设置面板点击「检查更新」即可看到新版本，并可应用内下载 `Pantala_<version>_x64-setup.exe`、校验 SHA-256 后提示重启安装。

- 仓库：`SmiLeXio/pantala`
- 检查更新 API：`https://api.github.com/repos/SmiLeXio/pantala/releases/latest`（只返回已发布、非草稿、非预发布的最新 Release）
- 发布页：`https://github.com/SmiLeXio/pantala/releases`

## 1. 确定版本号并更新三处

版本号采用语义化版本 `MAJOR.MINOR.PATCH`（例如 `0.1.3`），以下三处必须保持一致：

| 文件 | 字段 |
| --- | --- |
| `package.json` | `"version"` |
| `src-tauri/tauri.conf.json` | `"version"` |
| `src-tauri/Cargo.toml` | `[package] version` |

`pnpm tauri build` 会把 `src-tauri/tauri.conf.json` 的版本写进安装包文件名；应用内「检查更新」的当前版本来自 `app_version` 命令（即 `Cargo.toml` 版本），Build 前务必确认三处一致。

同时更新：

- `docs/CHANGELOG.md`：记录本次新增、修复与验证结果
- `README.md`：如果功能、体积或性能数字有变化，同步更新

## 2. 本地验证

```bash
pnpm exec tsc --noEmit
pnpm build
cd src-tauri && cargo test --lib
```

建议再启动开发窗口，手动检查主要改动（尤其是数据库与 Markdown 聚焦编辑）。

## 3. 提交并推送代码

```bash
git add -A
git commit -m "feat: ..."
git push origin master
```

正文末尾保留：

```
Co-Authored-By: Claude Code <noreply@anthropic.com>
```

## 4. 构建发布包

确保没有正在占用 `src-tauri/target/release/pantala.exe` 的进程（如果用户正在运行 release 版，需要先关闭或改名旧 exe，否则链接会失败）。

```bash
pnpm tauri build
```

产物位置：

- NSIS 安装包：`src-tauri/target/release/bundle/nsis/Pantala_<version>_x64-setup.exe`
- MSI 安装包：`src-tauri/target/release/bundle/msi/Pantala_<version>_x64_en-US.msi`
- 主程序：`src-tauri/target/release/pantala.exe`

便携版 zip（解压即用）：

```powershell
$v = "0.1.3"
Compress-Archive -Path "src-tauri\target\release\pantala.exe" `
  -DestinationPath "src-tauri\target\release\bundle\pantala\Pantala_${v}_x64_portable.zip" -Force
```

## 5. 打标签并创建 GitHub Release

```bash
git tag v0.1.3
git push origin v0.1.3
```

上传资产（二选一）：

**方式 A：GitHub CLI（如已安装 `gh`）**

建议先建草稿、上传全部资产后再发布，避免客户端在资产尚未传完时看到新版本却无法自动安装：

```bash
gh release create v0.1.3 --draft \
  "src-tauri/target/release/bundle/nsis/Pantala_0.1.3_x64-setup.exe" \
  "src-tauri/target/release/bundle/msi/Pantala_0.1.3_x64_en-US.msi" \
  "src-tauri/target/release/bundle/pantala/Pantala_0.1.3_x64_portable.zip" \
  --title "Pantala v0.1.3" \
  --notes-file release-notes.md
gh release edit v0.1.3 --draft=false --latest
```

**方式 B：GitHub REST API（本机没有 `gh` 时）**

1. 先创建草稿 Release（资产上传齐后再发布；`latest` 由发布时间与 `prerelease: false` 决定）：

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/SmiLeXio/pantala/releases \
  -d '{"tag_name":"v0.1.3","name":"Pantala v0.1.3","body":"发布说明","draft":true,"prerelease":false}'
```

2. 从返回 JSON 中取 `upload_url`（形如 `https://uploads.github.com/repos/SmiLeXio/pantala/releases/<id>/assets{?name,label}`），逐个上传：

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/octet-stream" \
  --data-binary @Pantala_0.1.3_x64-setup.exe \
  "https://uploads.github.com/repos/SmiLeXio/pantala/releases/<id>/assets?name=Pantala_0.1.3_x64-setup.exe"
```

3. 资产传齐后发布草稿：

```bash
curl -X PATCH -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/SmiLeXio/pantala/releases/<id> \
  -d '{"draft":false,"make_latest":"true"}'
```

4. 用 `GET /repos/SmiLeXio/pantala/releases/latest` 确认 `tag_name` 为 `v0.1.3`、三个资产的 `state` 均为 `"uploaded"`，且 `Pantala_0.1.3_x64-setup.exe` 的 `digest` 形如 `sha256:<64位十六进制>`。

> 注意：Release 发布后才会出现在 `releases/latest`；草稿（draft）或预发布（prerelease）不会推送给用户。资产名必须保持 `Pantala_<version>_x64-setup.exe` 才能被应用内自动更新识别（`..._en-US.msi`、`..._portable.zip` 供手动下载）。应用内自动更新需要 GitHub API 返回该资产的 `digest`（SHA-256）；若缺少 `digest` 或没有 setup.exe，客户端会提示打开发布页手动下载。NSIS 安装包按「当前用户」安装到 `%LOCALAPPDATA%\Pantala`，自动更新使用静默参数 `/S /UPDATE /R`，无需管理员权限，安装完成后自动重新启动应用。

## 6. 验证应用内检查更新

- 用旧版本打开 设置 → 关于与更新 → 检查更新，应提示「发现新版本 vX.Y.Z」并出现「下载并安装」；下载时显示进度条，完成后提示「立即重启并安装 / 稍后」；确认后应用关闭、静默安装并自动重新启动到新版本
- 安装包下载后存放在应用缓存目录的 `updates/Pantala_<version>_x64-setup.exe`，下载前后分别校验大小与 SHA-256；校验失败会删除临时文件并提示错误
- 若版本缺少 Windows 安装包或 `digest`，应显示提示并引导到「打开发布页」手动下载
- 用最新版本检查，应提示「已是最新版本」
- 断网时检查，应提示「无法连接 GitHub，请检查网络后重试」

检查更新的版本比较在 `src/lib/updates.ts`（无额外依赖，忽略前导 `v`，预发布版本低于同号正式版本）。
