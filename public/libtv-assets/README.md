# libtv-assets

本目录存放从 **LibTV（www.liblib.tv）** 抓取的视觉素材，用于复刻其剧本 Copilot 的 UI。

## 来源

| 子目录 | 内容 | 来源 |
|---|---|---|
| `genre/` | 15 个题材的方形插画（压到 256×256 webp） | `libtv-res.liblib.art/upload-images/...` |
| `director/` | 7 个导演角色的头像（压到 512×512 webp） | `liblibai-online.liblib.cloud/skill/cover/...` |
| `welcome/` | 改编态欢迎区的 logo 与箭头 | `www.liblib.tv/assets/agent/welcome/...` |

### `welcome/` 的三个文件

| 文件 | 体积 | 用途 |
|---|---|---|
| `pencil-ai-gradient.png` | 4.5KB | 渐变填充图，作为 `background-image` 铺在最底层 |
| `pencil-ai-filled.svg` | 1.4KB | 铅笔轮廓，作为 `mask` 把渐变裁成铅笔形状 |
| `arrow.svg` | 0.7KB | 指令行右侧箭头，原图 `fill: black / 0.3`，暗色底要加 `invert` |

logo 用的是站点的「渐变 + mask」组合，而不是一张裁好的图——好处是换主色只要换 PNG，
轮廓仍锐利。指令行那 4 个图标（魔法棒 / 内收 / 外扩 / 钩子）**没有落成文件**，
因为它们是 iconify `libtv` 图标集的内联 SVG，`<path d>` 原值直接写在
`src/components/ScriptAdaptWelcome.tsx` 的 `ICON_PATHS` 里。

## ⚠️ 使用边界（重要）

这些**不是**通用素材，是 LibTV 平台用 AI 生成的原创运营素材。项目约定里写着
「视觉层可以复刻设计语言，但不动资产」，本目录是对该约定的**明确例外**，
出于本地自用与开发对照的需要而引入。

因此：

- ✅ 本地开发、内部演示、自己使用 —— 可以
- ❌ 对外分发、商业发布、作为产品卖点 —— 不可，需替换
- 替换方式见下

## 如何替换成自有素材

所有引用都集中在三个地方，且数据层每个引用都带 `source:` 字段便于追溯：

- `src/data/scriptPreset.ts` → `GENRES[].icon` / `HOT_PRESETS[].thumb`
- `src/data/scriptDirector.ts` → `DIRECTOR_ROLES[].coverUrl`
- `src/components/ScriptAdaptWelcome.tsx` → `/libtv-assets/welcome/*`（3 处）+ `ICON_PATHS`（4 个图标）

把这几处换成自己的素材即可，UI 布局代码不需要改。建议规格：

- 题材图：正方形，≥256×256，人像/场景为主，深色底更贴合弹窗
- 导演头像：正方形，≥512×512，圆形裁切后仍好看（人物居中）

## 落盘清单

- `genre-manifest.json` —— 题材图：key / 中文名 / 文件 / 体积 / 原始 URL
- `director-manifest.json` —— 导演头像：序号 / 名称 / 文件 / 体积 / 原始 URL
