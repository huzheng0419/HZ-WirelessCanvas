# data/ 增量备份

`data/` 是这台机器上唯一不可再生的状态：画布、导演项目、主题解锁标记。它没有版本历史 —— 画布 2 曾经被清空过一次，当时没有任何东西可以回滚。`Canvas.tsx` 里的 auto-save 会往 `D:\zhenzhen\T8-penguin-canvas\canvases\` 写一份副本，但那是「每次保存覆盖」的镜像，不是备份：下一次保存就把它冲掉了，而空数据覆盖空数据等于没有。

`scripts/backup-data.cjs` 补的就是这一层。

## 为什么是增量，而不是每次存一份

`data/` 共 81MB，其中约 78MB 是两张带 base64 媒体的巨型画布：

| 文件 | 大小 | 最后修改 |
| --- | --- | --- |
| `canvas_canvas-1787735262776-yswcu1.json` | 55MB | 2026-08-29 |
| `canvas_canvas-1786507356118-x13xnu.json` | 23MB | 2026-08-31 |

实测 gzip 压缩率只有 **72%**（80MB → 57.3MB），因为体积几乎全是已压缩的 base64 图像。每次全量存一份，一周就上 GB，而且 96% 的字节永远不变。

所以按 **内容 sha256** 做增量：只有内容变了的文件才写进新快照，恢复时从新到旧逐层取每个文件的最新版本。

实际的收益：两张巨型画布自 8 月起就没被动过，只在首份快照里打包一次；之后每次启动只哈希比对（81MB 约 0.7–1 秒），真正打包的通常只有几十字节到几百 KB。

## 数据布局

```
backups/data/
  state.json                      # files[rel] = {hash, snap}；snapshots[] 列表
  2026-11-04_105213/
    manifest.json                 # {files:[{path,hash,bytes,packed}], removed:[...]}
    canvas_xxx.json.<hash8>.gz    # 路径压平，尾部挂 rel 的短哈希
    director-projects__a.json.<hash8>.gz
```

两个细节值得记下来：

- **文件名尾部挂短哈希**。最初是把路径里的 `/` 换成 `__`，结果 `a/b` 和顶层文件 `a__b` 会压成同一个名字，静默互相覆盖。备份工具最不能犯的就是这种错。
- **`removed` 记录删除**。不记删除的话，恢复会把用户几个月前删掉的垃圾文件一起捞回来；那份目录一旦被拷回 `data/`，就真的诈尸了。

## 命令

```bash
node scripts/backup-data.cjs                    # 有变化才建快照，无变化只更新 lastCheck
node scripts/backup-data.cjs --quiet --keep 30  # 启动脚本用：安静模式 + 只保留 30 份
node scripts/backup-data.cjs --list             # 看已有快照与占用
node scripts/backup-data.cjs --prune 20         # 手工清理，只留最近 20 份
node scripts/backup-data.cjs --restore <id> --to D:/tmp/restore
```

## 恢复

**恢复永远写到 `--to` 指定的目录，绝不覆盖 `data/`。** 误恢复比不恢复更可怕：一个写错方向的恢复会把你仅有的两份数据一起毁掉。

正确的流程：

1. `--list` 找到目标快照 id。
2. `--restore <id> --to D:/tmp/restore`，写一份副本出来。
3. **先关掉后端**，再逐文件核对。`scripts/verify-data-restore.cjs` 会把两个目录逐文件比 sha256：

   ```bash
   node scripts/verify-data-restore.cjs "D:/软件更新版本/data" "D:/tmp/restore"
   # 一致 69 个，共 81.0MB
   # PASS 逐字节一致
   ```

   注意它只回答「这两份内容是不是逐字节相同」。用它验证**刚建完的快照**能完整还原（此时应当 PASS）；如果恢复的是旧快照，出现差异是正常的，那份差异正是你要找回的东西。
4. 确认无误后，把需要的那几个文件手工拷回 `data/`。不要整目录替换 —— 快照可能不含你后来新增的文件。

## 剪枝（prune）的语义

这一块是整套工具里最容易出错的地方，单独说明。

快照是增量的：某个快照可能只记了「这个文件变了」或「这个文件被删了」，它自己并不完整。直接把老快照删掉，剩下的快照就缺依赖 —— **恢复出来是残的，而且不报错**。

所以 `prune` 删之前会先做一次「抢救」：

- 被剪快照里独有的文件，把它的 `.gz` 直接**拷贝**进最老的保留快照（拷的是压缩后的字节，不重新压缩）。
- 锚点自己记录的删除会挡住抢救：如果锚点 manifest 里写着「此刻已删」，就不再把它补回去，否则同一条记录里既写有又写删，恢复时文件会冒出来。

代价是最老的那个保留快照从此代表「剪枝时刻」而不是「它原本的时刻」。这是有意的取舍：灾难恢复只需要「最新的完整状态」。

被剪掉的历史是**永久丢失**的，只能恢复到最老保留快照之后的状态。`--keep 30` 就是「能往回退 30 次启动」的意思。

## 接入启动流程

`scripts/run-canvas.ps1` 在**释放端口之后、构建之前**调用一次：

```powershell
Invoke-DataBackup   # node scripts/backup-data.cjs --quiet --keep 30
```

选这个时点是因为：此刻 `data/` 里还是上一轮会话留下的状态，界面一打开 autosave 就开始改写文件了。放在构建之后虽然也能跑，但已经晚了一步。

这里的失败**不阻断启动**：备份挂了只打 WARNING。反过来（备份失败就不让开画布）会让一个次要问题变成主要问题。

还有一个控制台编码的坑：node 输出 UTF-8，而这个控制台默认 GBK（代码页 936），中文会全变成 `蹇収 2026-...`，看起来像报错而实际上备份是成功的。`Invoke-DataBackup` 在调用期间把 `[Console]::OutputEncoding` 切到 UTF-8，结束后还原。

## 已知边界

- **只在同一块盘上**。备份目录 `backups/data/` 和 `data/` 都在 D 盘，防得住误删、误覆盖、逻辑损坏，防不住硬盘挂掉。真要异地容灾得手工把 `backups/data/` 拷到别的盘或网盘。
- **不做压缩优化**。gzip level 6，没试 `--level 9`；对 base64 内容提升有限。
- **node 删不掉目录**。这台机器上 `fs.rmSync(dir, {recursive:true})` 会 EPERM（vite 的 `emptyDir` 也栽在这），`prune` 里有 `cmd /c rmdir /s /q` 兜底。
- **不备份 `dist/`、`node_modules/`**。这些可以重建。
