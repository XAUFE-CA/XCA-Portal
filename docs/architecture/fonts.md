# 字体与资产维护

Status: adopted

本文面向维护者，记录字体角色、资产许可、加载与子集生成。字体配置见 [fonts.css](../../app/assets/css/fonts.css)，生成规则见 [build-font-subsets.py](../../scripts/build/fonts/build-font-subsets.py)，不在项目技术栈或产品介绍中列出维护细节。

## 字体角色

| 角色 | 字体 | 配置 |
| --- | --- | --- |
| 页面标题、正文、站点文字、导航与控件 | `Noto Sans SC Variable` | 公开的 `--neoverse-font-family-sans` |
| 终端与代码 | `Maple Mono NF CN` | 公开的 `code`、`mono` 字体角色 |
| 页脚引语 | `EB Garamond`（英文斜体）与 `LXGW WenKai TC`（中文楷体） | 按文案字符子集化的 Google Fonts 样式表 |

页脚引语使用衬线斜体与楷体：英文取自 EB Garamond 的 Italic，中文取自 LXGW WenKai。两款字体均为 SIL OFL 1.1。其余文字保持无衬线。

无衬线字体复用共享库的 OFL 字体声明，从 jsDelivr 加载 `@fontsource-variable/noto-sans-sc` 的子集与可变字重，失败时回退系统字体。具体版本由共享库的字体声明维护。

终端常规与 Italic 均使用自托管 WOFF2 子集，保留上游等宽度量。子集的内部家族名为 `XCA Code Subset`，不使用许可证中的保留名称。CSS 的 `Maple Mono NF CN` 是既有兼容别名，公共 code/mono 字体角色保持不变。补全提示使用真实 Italic 字形。子集外字符按共享回退栈尝试显示，覆盖范围以生成清单和实际字体为准。

「关于学社」的装饰编号使用 [Maple 子集的内嵌字形轮廓](../../app/components/about/AboutChapterNumeral.vue)，保留斜线零与原等宽度量，不等待字体下载。

字体不作为会话外观选项，不恢复字体选择器或替换为整包字体。终端的字宽测量见 [终端扩展接口](terminal-extending.md#背景与字体适配)。

## 加载与许可

[QQ 登录标识](../../public/brand/qq-login.png) 使用腾讯提供的原图，按 [QQ 互联网站前端页面规范](https://wiki.connect.qq.com/移动应用接入流程（改）test/) 与登录文字一同展示。标识版权归腾讯所有，不适用仓库的开源许可。门户从本站加载图片，不引入 QQ 登录脚本。

字体放在 `app/assets/fonts/`，由 Vite 输出到带内容哈希的 `/_nuxt/` 路径。首页通过 `useHead` 预加载常规字重。

Maple Mono NF CN 上游使用 SIL OFL 1.1，许可证随站点发布在 [public/fonts/OFL.txt](../../public/fonts/OFL.txt)。CA 图形标识来自 SVG，与字体资源分开维护。页脚联合标识中的 [neoverse-wordmark.svg](../../public/brand/neoverse-wordmark.svg) 取自共享库 `apps/playground/src/assets/neoverse-wordmark.svg`，上游为 MIT 许可；门户副本只把 `viewBox` 从 `0 0 2172 724` 裁剪为 `40 200 2100 300`，路径与填色不变。

浏览器标签页图标以 [ca-mark.svg](../../public/brand/ca-mark.svg) 为唯一图稿来源，不维护图标副本。源文件的 `viewBox` 裁剪为 `169 171 940 940`，保持 1:1 并去掉左右透明留白，路径坐标不变。顶栏与页脚直接使用该文件。

`nuxt.config.ts` 读取 SVG，将 favicon 内存副本的 `viewBox` 调整为 `176 178 928 928`，并在 SVG 内嵌 `@media (prefers-color-scheme: dark)` 样式：浅色填色为 `#161616`，系统深色下改为 `#e9e9e9`，再编码为单个 Data URL。标签页图标随 Windows 等系统配色渲染，不跟随站点内主题切换；Chromium 与 Firefox 支持 SVG favicon 的内嵌媒体查询。首页入场把导入的 SVG 还原为 `0 0 1254 1254` 并恢复 1254 的宽高，因为场景几何使用该坐标系，见 [入场场景](intro-scene.md#场景绘制)。

入场 [日景全景](../../public/intro/sky-day.webp) 采用 Poly Haven 的 [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)，原始摄影由 Greg Zaal 完成，纯天空编辑由 Jarod Guest 完成，使用 [CC0 许可](https://polyhaven.com/license)。源文件为上游 8192 × 4096 的色调映射 JPEG，本地保留原始云层细节并进行水平旋转、极点连续处理，输出 4096 × 2048 的 sRGB WebP，不把低分辨率图像放大为高分辨率资产。

[夜景全景](../../public/intro/sky-night.webp) 保留项目内图像模型生成的 2048 × 1024 WebP，经过接缝、极点及线性曝光处理，星点由天空着色器生成，不烘焙为模糊光斑。运行时不加载原始 HDR 或 EXR。楼体 LED 图案由源码绘制像素字形、电路与环线，不使用外部字体、广告图或商标资产。加载和反射用途见 [入场场景](intro-scene.md#场景绘制)。

## 子集生成

生成器使用上游 Maple Mono NF CN 7.900，覆盖应用可渲染字符、GB2312 一级常用字及终端符号，保留上游 1000 upem、600/1200 等宽度量。实际扫描目录与字符范围由生成脚本维护。预先裁剪属于修改版本，命名依据见 [OFL 官方说明](https://openfontlicense.org/webfonts-and-reserved-font-names/)，生成器默认使用非保留内部名称。

将上游 `maple-mono-nf-cn-{regular,italic}.woff` 放入被忽略的 `fonts-source/`，准备 Python 3.10+、`fonttools` 与 `brotli` 后运行：

```sh
python scripts/build/fonts/build-font-subsets.py
```

字体输出到 `app/assets/fonts/`，覆盖清单写入 `scripts/build/fonts/glyph-coverage.json`。新增可渲染中文时更新子集和清单，核对生成差异、字宽与 Italic 字形。工程文档不属于生成器的扫描范围，调整本文不触发字体重建。

页脚引语不走本地子集，而是在构建期读取两份 locale 的 `footer.tagline`，把两份文案的字符拼成 `text` 参数，向 Google Fonts 请求 `EB Garamond` 的 Italic 与 `LXGW WenKai TC`。返回的样式表按请求字符裁剪，每款字体只有一个数 KB 的 WOFF2 文件，请求地址由 [nuxt.config.ts](../../nuxt.config.ts) 的 `taglineFontHref` 生成，并在 `app.head.link` 中预连接与引入。

引语改词后无需重新生成字体，构建读取新文案即可；新字符若超出该字体覆盖范围，由回退的无衬线字体显示。两款字体均为 SIL OFL 1.1，不声明保留字体名，来源为 Google Fonts。
