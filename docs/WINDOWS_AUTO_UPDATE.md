# Windows 安装包与自动更新

本项目已经接入 `electron-updater`。安装版启动后会自动检查 GitHub Releases；用户也可以在应用顶栏手动检查、下载并打开安装向导。

## 首次准备

1. `package.json` 的 `build.publish` 必须指向用于发布更新的 GitHub 仓库。
2. GitHub CLI（`gh`）需要登录，并具有该仓库的 Release 写入权限。
3. 面向普通用户直接更新时，仓库应为公开仓库。私有仓库不要把 GitHub Token 写进客户端。

## 发布新版本

1. 修改 `package.json` 中的 `version`，例如从 `2.1.4` 改为 `2.1.5`。版本号必须递增。
2. 如有需要，在 `release-notes/v2.1.5.md` 编写更新说明。
3. 执行：

   ```powershell
   npm run dist:release
   ```

该命令会构建 Windows 安装包并向 `package.json > build.publish` 指定的仓库发布以下三个文件：

- `HZ-WirelessCanvas-Setup-2.1.5.exe`
- `HZ-WirelessCanvas-Setup-2.1.5.exe.blockmap`
- `latest.yml`

这三个文件必须属于同一个非草稿、非预发布且标记为 Latest 的 GitHub Release。`latest.yml` 用于发现版本，`.blockmap` 用于差分下载，`.exe` 是最终安装包。

## 只生成本地安装包

执行：

```powershell
npm run build:win
```

产物位于 `dist_electron`。此命令不会把新版本发布给已安装用户。

## 验证更新

保留一台机器上的旧版安装包，发布更高版本后启动旧版：

1. 应用会自动检查更新。
2. 顶栏显示可更新版本。
3. 下载完成后点击安装，应用退出并打开安装向导。
4. 安装完成后确认应用版本已经升级，用户画布数据仍然存在。

Electron 的这种“热更新”属于整包或差分下载后重启安装，不是在程序运行期间替换代码。若更新 Electron 主进程、后端或原生依赖，必须重启才能生效。
