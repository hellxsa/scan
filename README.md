# 二维码显露 · QR Reveal

一个 Chrome 扩展（Manifest V3）：**自动扫描网页里的二维码，把二维码原地替换成它实际指向的内容**，支持一键复制、一键还原。

不用再掏手机扫 —— 链接、Wi-Fi 密码、微信号、纯文本，直接在网页上摊开给你看。

![效果对比](preview/page.png)

<p align="center"><img src="preview/popup.png" width="420" alt="扩展弹窗"></p>

---

## 解决什么问题

| 场景 | 没有本扩展 | 有了本扩展 |
|---|---|---|
| 网页上的百度网盘分享码 | 截图 → 手机扫 → 回电脑粘贴 | 二维码直接变成可点的链接 |
| 微信群 / 公众号二维码 | 手机扫 → 还得自己转回电脑 | 直接显示 `weixin://` 或 `https://` 原文 |
| 网页里的 Wi-Fi 二维码 | 手机扫了才知道密码 | 直接显示 `WIFI:S:...` 原文 |
| 一张图里藏着一长串文本 | 只能一行行核对 | 完整文本卡片，可全选复制 |
| 需要批量提取页面所有码 | 一个个扫 | 弹窗里列出全部，一次复制 |

---

## 核心特性

| 特性 | 说明 |
|---|---|
| 原地替换 | 不弹窗、不遮罩，二维码的位置直接变成一张内容卡片，页面布局基本不变 |
| 自动扫描 | 打开网页后自动识别（`requestIdleCallback` 空闲时执行，不抢页面首屏） |
| 跟随页面变化 | `MutationObserver` 监听懒加载 / 翻页 / 弹窗里新出现的二维码（600ms 防抖） |
| 内容分类 | 自动判定 `链接 / APP 链接 / Wi-Fi / 联系方式 / 文本`，卡片上带类型徽标 |
| 一键复制 | 卡片内「复制」按钮，含 `clipboard API` 失败时的 `execCommand` 兜底 |
| 单条还原 | 每张卡片右上角有还原按钮，可把二维码单独换回来 |
| 全部还原 | 弹窗里的「全部还原」，一键恢复页面原貌 |
| 深色适配 | 自动探测页面背景亮度（luma 加权），卡片配色跟随站点深浅色 |
| 本地解码 | 全程在本机完成，图片不上传任何服务器 |

---

## 安装

### 方式一：加载已解压的扩展（当前唯一方式）

```bash
git clone https://github.com/hellxsa/scan.git
```

1. 打开 `chrome://extensions/`
2. 右上角开启 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择 `scan`（即本项目根目录）
4. 建议把扩展图标固定到工具栏

Edge / Brave / 其他 Chromium 内核浏览器同理，入口分别是 `edge://extensions/` 等。

> 未上架扩展商店，因此需要开发者模式加载。加载后每次 `git pull` 都要点一次扩展页的刷新按钮才会生效。

---

## 使用方法

默认**开箱即用**：装好扩展后直接打开含二维码的网页，等一两秒，二维码就变成了内容卡片。

### 弹窗控制面板

点击工具栏图标打开：

| 控件 | 作用 |
|---|---|
| **自动扫描本页** | 总开关。关闭后会立即把所有卡片还原成二维码 |
| **跟随页面变化** | 是否监听后续 DOM 变化。不影响首次扫描，只管「新出现的」 |
| **重新扫描** | 清空解码缓存与「已处理」记录，整页重扫一遍（内容动态变化后用） |
| **全部还原** | 撤销本页所有替换 |
| **本页识别结果** | 列出识别到的每一条内容，`点击任意一行即复制` |
| **复制全部** | 条目 ≥ 2 时出现，一次性复制所有内容（换行分隔） |
| **右上角计数** | 当前页面已替换的二维码数量 |

### 卡片上的操作

- **复制**：把内容写入剪贴板，1.4 秒后按钮恢复
- **还原**（↺）：把这张卡片换回原二维码
- **点击链接**：`链接` 类型的卡片内容可直接点击，新标签页打开（`rel="noopener noreferrer"`）
- **选中文本**：卡片正文是可选中的，长文本可手动划选

---

## 工作原理

```
┌─────────────┐   扫描 img / canvas   ┌──────────────┐
│ Content     │ ────────────────────▶ │ 候选过滤      │  边长≥40px、长宽比 0.62~1.6
│ Script      │                       └──────────────┘
│ (页面内)     │                               │
└─────────────┘                               ▼
       │                              ┌──────────────┐
       │ sendMessage(qrrev:decode)    │ 并发队列      │  并发 3，单批上限 200
       ▼                              └──────────────┘
┌─────────────┐   fetch(credentials:include)
│ Service     │ ──────────────────────────────▶ 图片二进制
│ Worker      │                                       │
│ (扩展后台)   │  BarcodeDetector ──失败──▶ jsQR 原图 ──失败──▶ jsQR 对比度增强
└─────────────┘                                       │
       │ 返回解码文本                                   │
       ▼                                             ▼
  替换 <img> 为卡片                          命中即缓存（后台 500 条 FIFO）
```

### 为什么解码要放在 Service Worker 里做

这是本项目最关键的一个设计决定。

Content Script 运行在页面的**执行上下文**中，`fetch` 一张图片会受页面自身的 CORS 策略约束 —— 遇到没开 `Access-Control-Allow-Origin` 的图床直接失败，而网页上的二维码图片十有八九是第三方图床。

Service Worker 属于扩展自身上下文，凭 `host_permissions: ["<all_urls>"]` 可以**跨域取任意图片**，还能带 `credentials: 'include'` 复用当前登录态。所以流程是：

1. Content Script 只负责「找图」和「替换 DOM」
2. Service Worker 负责「取图」和「解码」
3. 两者通过 `chrome.runtime.sendMessage` 通信

### 三级解码兜底

| 顺序 | 手段 | 说明 |
|---|---|---|
| 1 | `BarcodeDetector` | Chromium 内置原生能力，速度最快。不支持时静默跳过 |
| 2 | `jsQR`（原图） | 纯 JS 解码（`vendor/jsQR.js`，本地内置，无远程依赖），`inversionAttempts: 'attemptBoth'` 同时兼容反色码 |
| 3 | `jsQR`（增强后） | 灰度归一化拉伸：按全图平均亮度取 `[0.72×avg, 1.28×avg]` 为映射区间重映射到 0~255，对低清、低对比度二维码识别率提升明显 |

此外 Content Script 侧还有一层兜底 `rasterize()`：把图片在页面里重绘到 canvas 再转 dataURL 送去解码，用于应对**防盗链、`blob:` 地址、需要鉴权的图片**。

### 候选图过滤（避免白干活）

| 规则 | 阈值 | 位置 |
|---|---|---|
| 最小边长 | 40px（按渲染尺寸或 `naturalWidth` 取大者） | Content Script |
| 长宽比 | 0.62 ~ 1.6（二维码近似正方形，宽横图直接跳过） | Content Script |
| 单批上限 | 200 个候选 | Content Script |
| 解码前缩放 | 最长边 ≤ 1000px | Service Worker |
| 过小直接放弃 | 缩放后 < 24px | Service Worker |

### 缓存策略

- **Service Worker**：`Map` 缓存 `url → 解码结果`，容量 500 条，超出按插入顺序（FIFO）淘汰；解码失败也缓存为 `null`，避免同一张坏图被反复重试
- **Content Script**：`state.results` 记录 `url → text | null`。同一张二维码图在页面出现多次时（列表页常见），**只解码一次，但每处都替换**
- 弹窗的「重新扫描」会清空 Content Script 侧的 `seen` 与 `results`（后台缓存保留，同一张图仍命中，避免重复解码）

---

## 目录结构

| 路径 | 作用 | 关键点 |
|---|---|---|
| `manifest.json` | 扩展清单 | MV3；`permissions: storage / activeTab / scripting`；`host_permissions: <all_urls>` |
| `background.js` | Service Worker | `importScripts('vendor/jsQR.js')`；取图 + 三级解码 + 结果缓存 |
| `content.js` | 页面注入脚本 | 扫描、候选过滤、替换卡片、还原、监听 DOM 变化（约 460 行，逻辑主体） |
| `content.css` | 卡片样式 | 全部 `.qrrev-*` 前缀，根节点 `all: initial` 做样式隔离，配色走 CSS 变量 |
| `popup.html` | 弹窗界面 | 单文件内联样式，320px 宽，零构建 |
| `popup.js` | 弹窗逻辑 | 与该页面 tab 通信取状态、渲染列表、复制、开关读写 `chrome.storage.local` |
| `vendor/jsQR.js` | 二维码解码库 | 第三方开源库，本地内置（保证离线可用、不受 CDN 影响） |
| `tools/gen-icons.js` | 图标生成脚本 | 纯 Node 手写 PNG 编码器（CRC32 + zlib deflate），4 倍超采样抗锯齿，产出 16/32/48/128 四档 |
| `icons/` | 图标产物 | 圆角渐变底 + 二维码三个定位块图案 |
| `preview/` | 效果截图 | `page.png` / `popup.png` |

### 消息协议速查

| 消息 | 方向 | 作用 |
|---|---|---|
| `qrrev:decode` | content → background | 传入图片 URL，返回 `{ ok, text }` |
| `qrrev:clearCache` | — → background | 清空后台解码缓存。已实现，但当前弹窗未调用它 |
| `qrrev:rescan` | popup → content | 清缓存并整页重扫 |
| `qrrev:restore` | popup → content | 撤销本页所有替换 |
| `qrrev:stats` | popup → content | 返回 `{ enabled, autoScan, pending, items[] }` |

### 样式隔离

网页的 CSS 很容易污染注入的 UI（尤其 `button`、`div` 的全局样式）。这里的做法是：

1. 根节点 `.qrrev-box { all: initial; }` 抹掉所有继承样式
2. 所有类名带 `qrrev-` 前缀
3. 配色不写死，由 JS 按页面深浅色计算后以 CSS 变量 `--qrrev-*` 注入
4. `isolation: isolate` 创建独立层叠上下文

---

## 权限说明

| 权限 | 为什么需要 |
|---|---|
| `host_permissions: <all_urls>` | ① 在所有网站注入内容脚本；② 后台跨域取二维码图片。**这是核心能力，无法收窄** |
| `storage` | 保存两个开关状态（`enabled` / `autoScan`） |
| `activeTab` | 弹窗读取当前标签页，向其发送消息 |
| `scripting` | 已声明，当前代码未直接调用 `chrome.scripting`（现有注入走 `content_scripts` 静态声明）；保留声明以便后续做按需注入 |

不需要 `tabs` 全量权限 —— 只在用户点击图标时读取当前活动标签，用完即弃。

---

## 隐私

- **图片不上传**：解码在本地 Service Worker 内完成，全程无外部服务
- **无统计埋点**：不加载任何远程脚本、不发送任何数据
- **唯一网络请求**：`fetch` 页面自己已经显示的二维码图片（为了取到像素）
- **配置只存本地**：`chrome.storage.local`，两个布尔值

---

## 已知限制

| 限制 | 原因 / 表现 |
|---|---|
| 受保护页面无效 | `chrome://`、扩展页、应用商店等禁止注入；弹窗会提示「当前页面不支持扫描」 |
| 只支持二维码 | jsQR 与 `BarcodeDetector` 均只声明 `qr_code`，一维条形码（EAN/Code128）不会被处理 |
| 尺寸门槛 | 渲染边长 < 40px 的图直接跳过 —— 太小的图解码耗时高、成功率低 |
| 长宽比门槛 | 宽高比超过 1.6 的图不尝试，避免对大图做无用解码 |
| Canvas 污染 | 跨域图片绘制的 canvas 无法 `toDataURL`，此时该 canvas 上的码无解 |
| 极端难识别 | 艺术二维码、大面积遮盖、极低分辨率、强透视变形，可能识别不出 |
| 严重定制站点 | 少数站点用背景图 / 伪元素 / SVG 呈现二维码，当前不扫描 `background-image` 与 `<svg>` |
| 首屏时机 | 依赖 `document_idle` + 空闲回调，极慢的页面可能晚一两秒才替换 |

---

## 开发

无需构建步骤，改完文件在 `chrome://extensions/` 点扩展卡片上的刷新按钮即可。

```bash
# 重新生成图标（16/32/48/128）
node tools/gen-icons.js

# 快速语法自检
node --check content.js && node --check background.js && node --check popup.js
```

调试入口：

- **Content Script**：页面 DevTools → Console，过滤 `qrrev`，卡片节点带 `data-qrrev="box"` 属性
- **Service Worker**：`chrome://extensions/` → 本扩展 → 点击「Service Worker」链接单独开 DevTools
- **弹窗**：右键扩展图标 → 检查弹出内容

### 调参位置

| 想改什么 | 改哪里 |
|---|---|
| 最小尺寸 / 长宽比 / 并发数 / 单批上限 | `content.js` 顶部 `MIN_SIDE`、`MAX_SIDE`、`CONCURRENCY`、`BATCH_LIMIT` 及 `looksLikeQr()` |
| 卡片宽度上限 | `content.js` `buildCard()` 里的 `Math.min(Math.max(width, 150), 460)` |
| DOM 变化防抖 | `content.js` `scheduleScan()` 的 600ms |
| 后台解码缩放上限 / 缓存容量 | `background.js` 的 `maxSide = 1000`、`MAX_CACHE = 500` |
| 对比度增强强度 | `background.js` `sharpen()` 里的 `0.72` / `1.28` |
| 页面深色判定阈值 | `content.js` `pageIsDark()` 里的 `< 128` |

---

## 说明

- `vendor/jsQR.js` 为第三方开源库，版权归原作者所有；本项目仅作能力集成
- 扩展的行为边界是「把页面上已经可见的二维码内容显示出来」，不抓取、不批量爬取、不解密任何加密内容
- 请遵守目标网站的服务条款，勿用于绕过访问控制

## License

MIT
