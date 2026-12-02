# public/pdfjs/cmaps

这些 `.bcmap` 文件是 **pdfjs-dist 随包发布**的资源（Apache-2.0），不是自己画的，
也不是平台资产 —— 与 `public/libtv-assets/` 里那批 AI 原创题材图的性质不同，
可以随仓库一起分发。

## 它们为什么必须在这里

中文 PDF 绝大多数用 CID 字体。字体里带 ToUnicode 表时，pdfjs 能直接把字形编号
映射回 Unicode；**不带**的时候，只能靠 CMap 查表。缺 CMap 的表现是：文字提取
「成功」了，但取出来是一片乱码，没有任何报错。

因此 `src/utils/scriptFileText.ts` 里给 pdfjs 传了：

```ts
cMapUrl: `${import.meta.env.BASE_URL}pdfjs/cmaps/`
cMapPacked: true
```

pdfjs 按需请求其中的单个 `.bcmap`（不会一次拉全部），所以这里放 169 个文件
并不影响首屏。

## 怎么更新

```bash
npm install pdfjs-dist@<新版本>
node scripts/sync-pdfjs-assets.cjs
```

脚本会按文件大小增量拷贝、删掉新版已不存在的 CMap，并打印版本号与总量。

## 为什么不挂 prebuild 钩子

`scripts/run-canvas.ps1` 直接调用 `vite build`，不走 `npm run build`，
npm 的 `prebuild` 钩子不会触发。靠钩子生成的话，构建产物会静默缺文件 ——
本地开发有、打包出来没有，等到线上传中文 PDF 才发现。
