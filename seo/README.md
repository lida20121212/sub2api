# 桥路 API 独立静态站

本站向访客解释 Claude API 中转服务、Claude Code CLI 接入、Base URL 和 USDT TRC20 充值。正式域名为 `https://qiaoluapi.com`，注册与登录链接指向 `https://api.qiaoluapi.com`。公开文档无需登录，主程序与静态站独立部署。

构建仅使用 Node.js 20+ 内建模块，无需安装依赖。不要运行主项目 frontend 构建；不要修改主程序、数据库、pnpm lock 或 API 部署配置来发布本站。

## 预览、检查与正式构建

在 `seo/` 中运行：

```bash
node scripts/preview.mjs
```

打开输出的 `http://127.0.0.1:4173/`，Ctrl+C 停止。可用 `--port 4174` 更换端口。服务支持文章目录的 `index.html`、目录尾斜线跳转及真实 404，仅监听本机。

```bash
node scripts/build.mjs --preview
node scripts/check.mjs
node scripts/build.mjs
```

预览写入 `dist-preview/`，所有页面固定 `noindex, nofollow`，不生成 canonical、og:url、JSON-LD 或 sitemap，robots 允许抓取以便读取 noindex。即使配置了正式域名，预览规则也不变，不会覆盖 `dist/`。预览不是权限控制，禁止存入真实密钥或私密信息。

正式构建拒绝空域名、示例域名、IP、HTTP、凭据、子路径、query 和 hash，只支持独立 HTTPS 域名根路径部署。确认终端显示“正式构建完成”，再上传整个 `dist/` 的内容；构建失败后不要把旧文件当成本次成功产物。

检查使用系统临时目录，不调用真实 API、不操作账号或付款。覆盖四页独立标题/描述/H1、canonical 与 og:url、精确 sitemap、首页与文章互链、跨页锚点、全部预览页隔离、注册与接口 URL 校验、HTML/JSON-LD/shell 转义、资源内容版本、代码复制面板及 JS 语法。命令别名为 `npm run preview`、`npm run build:preview`、`npm run check`、`npm run build`，均无需 install。

## 配置与内容来源

编辑 `site.config.json` 后重新构建：

| 字段 | 当前用途 |
| --- | --- |
| `brandName` | 桥路 API，显示于导航、页脚和站点结构数据 |
| `siteUrl` | `https://qiaoluapi.com`，生成规范 URL 和 sitemap |
| `consoleUrl` | `https://api.qiaoluapi.com/login`，登录与控制台 CTA |
| `registerUrl` | `https://api.qiaoluapi.com/register`，必须为无 query/hash 的 HTTPS URL；省略时从 console 的 origin 安全推导 `/register` |
| `apiBaseUrl` | `https://api.qiaoluapi.com`，不带 `/v1`、`/v1/messages`、query 或 hash；不允许 HTTP |
| `pageTitle` / `description` | 首页搜索及分享标题、描述；文章元信息在生成器页面清单中分别定义 |
| `pricingNote` | 真实计费说明，不填未经确认的单价或倍率 |
| `googleSiteVerification` | 可选 HTML 验证 token，只填 content 值；当前为空，可继续使用已验证的 Search Console 域名属性 |
| `contact.label` / `contact.href` | href 为空时整项隐藏，不显示“待补充”；保留空 href，专属客服由充值后的控制台展示 |

API 基础地址为空只会生成示例地址，不会发送请求；正式运营应配置真实地址。以 `/v1` 或 `/v1/messages` 结尾会明确报错，不会偷偷裁剪。PowerShell 与 bash 示例分别按 shell 字面量规则引用地址。CMD 仅直接插入由安全字符组成的 HTTPS 地址；遇可能特殊处理的字符时，会显示安全占位及解释，建议使用 PowerShell/bash。当前正式根地址可直接使用。

所有正文在构建时写入 HTML，无 JavaScript 也可阅读。JS 只为每个代码块提供独立复制及状态反馈，不发 API 请求、不收集密钥。CSS/JS URL 带源文件 SHA-256 前 12 位查询版本，内容变化会生成新 URL，避免有缓存的浏览器为新 HTML 加载旧资源。

- `src/layout.html`：共用 head、导航及页脚。
- `src/index.html`：首页服务来源、注册→充值→创建 Key→CLI 流程、计费与 HTTP 示例。
- `src/claude-code.html`：三种终端配置、同窗口重启、`/status` 与登录提示排查。
- `src/base-url.html`：根地址、请求路径、客户端差异和最小 HTTP 请求。
- `src/usdt-trc20-recharge.html`：充值面额、精确尾数、确认状态与异常处理。
- `scripts/build.mjs`：页面路由清单、独立元信息、安全模板渲染及资源版本。
- `assets/`：蓝白响应式样式、通用 favicon 和复制脚本。

CLI 使用 `ANTHROPIC_AUTH_TOKEN`（Bearer），直接 HTTP 示例使用自定义 `API_KEY` 变量配合 `x-api-key`。不要让新手同时设置 CLI 的两个鉴权变量。终端语法与变量含义依据 Claude Code 官方[网关文档](https://code.claude.com/docs/en/llm-gateway-connect)和[环境变量文档](https://code.claude.com/docs/en/env-vars)；不声称测试了所有版本、扩展或客户端。模型 ID 始终为控制台取值占位，不编造模型名称。

正文保留独立第三方、与 Anthropic 无隶属关系及 Claude Pro / Max 订阅账号转接事实。注册无赠送，USDT TRC20 最低面额为 10 USDT，费用和随机尾数以订单页为准；订单 `COMPLETED` 才算充值成功。不要把过去的小额测试付款当成正式最低面额。不要加入 TG 地址、真实密钥、付款地址/二维码或用户截图。

## 产物与独立部署

```text
dist/
  index.html
  guides/
    claude-code/index.html
    base-url/index.html
    usdt-trc20-recharge/index.html
  assets/{styles.css,app.js,favicon.svg}
  robots.txt
  sitemap.xml
```

四个规范 URL 均为 HTTPS 且带尾斜线，各自只有一个 title、description、H1、canonical 和 og:url。首页输出 WebSite JSON-LD，文章输出与可见面包屑一致的 BreadcrumbList；不加入虚构 FAQ、Product、Offer、作者、发布日期或评分。

仅上传正式 `dist/` 内容到独立静态根目录，不上传配置、脚本或仓库源码。部署必须保留文章目录结构。Caddy `file_server` 可直接服务目录 index；Nginx 使用 `deploy/nginx.example.conf`，先替换域名、证书路径与静态目录。规则 `try_files $uri $uri/ =404` 支持目录页面，未知路径返回真实 404，不能使用把所有 URL 回退首页的 SPA 规则。

部署时先保留上一版本备份，再发布完整产物并核对四页和资源。上线后检查随机不存在路径仍为 404、无尾斜线文章跳转到对应目录；HTTP 和 www 如启用，应跳转到同一个 HTTPS 主域。无需修改 API 或控制台路由来承载文章。

Docker 仍为完全独立的静态构建与 Nginx 容器，从 `seo/` 运行：

```bash
docker build -t sub2api-seo .
docker run --rm -p 127.0.0.1:8081:80 sub2api-seo
```

Dockerfile 在 Node 阶段生成正式产物，只把生成结果复制进 Nginx。`deploy/nginx-container.conf` 同样支持目录 index 和真实 404；容器 HTTP 80 由独立 HTTPS 入口代理，公开域名与 `siteUrl` 一致。不要将主程序代理或数据库配置放入静态容器。生成目录在 git 中忽略，发布前重新构建。

## 搜索意图与页面映射

以下是根据真实使用问题拟定的内容方向，没有 Keyword Planner 搜索量或已验证排名数据。三个指南分别解决终端、地址、付款问题，不批量生成同义关键词薄页。

| 页面 | 主要问题 / 候选查询 | 内容边界 / 访客下一步 |
| --- | --- | --- |
| `/` | Claude API 中转、Claude Code 中转接入、桥路 API | 服务来源、首屏注册与最低面额说明；先看文档或用邮箱注册 |
| `/guides/claude-code/` | Claude Code 中转配置、PowerShell 环境变量、Not logged in | 终端跳转、继承与重启、`/status` 及登录排查；已有密钥直接配置，新用户注册后充值并创建密钥 |
| `/guides/base-url/` | Claude API Base URL 怎么填、地址要不要带 /v1、/v1/messages | 根地址与完整路径、客户端差异、最小请求；已有账号核对参数，新用户注册获取平台密钥 |
| `/guides/usdt-trc20-recharge/` | 桥路 API USDT TRC20 充值、随机尾数、充值未到账 | 本站订单要求、地址二维码、完成状态与异常处理；登录创建订单，已付用户先核验原付款 |

自然使用问题中的词语，不设置 meta keywords，不使用关键词密度公式、隐藏文字、站群或批量同义页面。标题和内容不能保证首页、收录时点或获客量。缺少公开真实价格时，不争取“最低价”“免费”等承诺词；不虚构速度、可用率、授权或全客户端兼容。

## 注册入口与效果核对

首页首屏显示注册无赠送、最低充值面额 10 USDT，并链接精确金额说明；共享导航、指南末尾分别提供真实注册与登录链接。指南先回答问题，再按当前任务说明下一步，不能把注册点击当作注册成功或充值。终端选择使用静态锚点，无 JS 也可直接跳转。

当前没有访问量、CTA 点击、注册成功或付费归因计量，`app.js` 仍仅处理复制。Search Console 的展示和点击只能说明搜索表现，无法证明站内转化。不要借用 `aff` 或 `promo` 业务参数归因，也不要在没有相应服务端支持时加入跟踪参数或宣称已配置漏斗。

2026-11-30 实查：Claude Code 指南已编入索引；Base URL 与充值指南为“已找到 - 目前尚未建立索引”；成效报表仍在处理，尚无可用查询/展示/点击数据。这是检查时的状态，不代表固定排名或首页承诺。

## Google Search Console 上线检查

当前 `qiaoluapi.com` 的域名属性已验证；若账号或域名更换，再按 Search Console 指引验证，无需为了 DNS 验证填写 HTML token。

1. 发布后逐一打开四个规范 URL，确认 200、完整静态正文、移动端导航和代码横向滚动正常；禁用 JS 仍能阅读。检查随机不存在路径返回 404。
2. 对照源 HTML 的独立 title、description、H1、canonical、og:url。正式页面与响应头不能有 noindex；资源版本应与本次构建一致。
3. 检查 `https://qiaoluapi.com/robots.txt` 引用正式 sitemap，`https://qiaoluapi.com/sitemap.xml` 只列四个规范 URL。不要部署 `dist-preview/`，不要把后台登录或注册页面加入该 sitemap。
4. 在已验证的域名属性中提交 sitemap；若已提交，则重新查看读取状态。对首页和三篇文章分别使用网址检查，核对抓取、Google 选择的规范 URL 和索引状态；必要时按界面申请编入索引。这不是排名保证。
5. Search Console 数据尚在处理中时，不推断零展示或优化成效。后续查看页面与查询词的展示、点击、点击率和平均排名，区分品牌查询与非品牌问题查询；再根据实际问题完善正文。点击控制台与真实付费可另行评估，但本站当前不内置追踪脚本，也不把充值视作 SEO 效果的既有数据。

本目录的工作不包含发送推广消息、自动发帖、外链购买或排名承诺。只有获得真实查询、明确新问题与可核查答案后，再增加有实质内容的新文档。
