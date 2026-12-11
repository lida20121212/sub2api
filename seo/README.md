# 桥路 API 独立静态站

本站向访客解释 Claude API 中转服务、Claude Code CLI 接入、Base URL、公开价格和 USDT TRC20 充值。正式域名为 `https://qiaoluapi.com`，注册与登录链接指向 `https://api.qiaoluapi.com`。公开文档无需登录，主程序与静态站独立部署。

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

检查使用系统临时目录，不调用真实 API、不操作账号或付款。覆盖五页独立标题/描述/H1、canonical 与 og:url、精确 sitemap、首页与文章互链、跨页锚点、全部预览页隔离、注册与接口 URL 校验、HTML/JSON-LD/shell 转义、资源内容版本、代码复制面板及 JS 语法；另用模拟浏览器检验来源域名、30 天有效期、DNT/停用、存储和网络失败、有限重试、注册 URL 及快速点击补发。命令别名为 `npm run preview`、`npm run build:preview`、`npm run check`、`npm run build`，均无需 install。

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
| `analytics.enabled` | 第一方来源计量开关；当前正式开启，缺省关闭，预览始终不加载 |
| `googleSiteVerification` | 可选 HTML 验证 token，只填 content 值；当前为空，可继续使用已验证的 Search Console 域名属性 |
| `contact.label` / `contact.href` | href 为空时整项隐藏，不显示“待补充”；保留空 href，专属客服由充值后的控制台展示 |

API 基础地址为空只会生成示例地址，不会发送请求；正式运营应配置真实地址。以 `/v1` 或 `/v1/messages` 结尾会明确报错，不会偷偷裁剪。PowerShell 与 bash 示例分别按 shell 字面量规则引用地址。CMD 仅直接插入由安全字符组成的 HTTPS 地址；遇可能特殊处理的字符时，会显示安全占位及解释，建议使用 PowerShell/bash。当前正式根地址可直接使用。

所有正文在构建时写入 HTML，无 JavaScript 也可阅读。`app.js` 只处理代码复制；启用的正式版另加载独立 `attribution.js` 进行固定字段的第一方来源计量，不读取密钥。CSS/JS URL 带源文件 SHA-256 前 12 位查询版本，内容变化会生成新 URL，避免有缓存的浏览器为新 HTML 加载旧资源。

- `src/layout.html`：共用 head、导航及页脚。
- `src/index.html`：首页服务来源、注册→充值→创建 Key→CLI 流程、计费与 HTTP 示例。
- `src/claude-code.html`：Windows / macOS / Linux 安装、版本与 doctor 检查、三种终端配置、用户 settings.json 合并、实际调用验证及登录/请求排错。
- `src/base-url.html`：根地址、请求路径、客户端差异，以及 PowerShell / bash 最小 HTTP 请求。
- `src/pricing.html`：选定公开分组的核价快照、请求模型 ID、完整 Token 档位与缓存类别。
- `scripts/pricing.mjs` / `scripts/sync-pricing.mjs`：报价白名单投影、校验、渲染与只读同步。
- `src/usdt-trc20-recharge.html`：充值面额、精确尾数、确认状态与异常处理。
- `scripts/build.mjs`：页面路由清单、独立元信息、安全模板渲染及资源版本。
- `assets/`：蓝白响应式样式、通用 favicon 和复制脚本。

CLI 使用 `ANTHROPIC_AUTH_TOKEN`（Bearer），直接 HTTP 示例使用自定义 `API_KEY` 变量配合 `x-api-key`。不要让新手同时设置 CLI 的两个鉴权变量。安装、终端语法与配置依据 Claude Code 官方[安装文档](https://code.claude.com/docs/zh-CN/setup)、[网关文档](https://code.claude.com/docs/zh-CN/llm-gateway-connect)和[设置文件文档](https://code.claude.com/docs/zh-CN/settings)；不声称测试了所有版本、扩展或客户端。指南中的模型 ID 为控制台取值占位；价格页仅列由公开报价接口核实的本站请求 ID，不据此声明官方命名或客户端兼容。

安装指南只展示官方安装与更新命令，不由本站构建或检查实际执行。原生安装默认后台自动更新；WinGet 默认手动升级，更新后需重新检查版本与诊断。Base URL 指南的 PowerShell 5.1 / 7 请求示例使用对象序列化、UTF-8 正文字节、完整请求头及 60 秒超时；不自动重试，也不以示例生成或语法检查代表真实收费调用成功。两页可见核对日期固定为 `2026-12-10`，由 `scripts/build.mjs` 手动维护，只在对应说明经过实际核对时更新，不随构建时间刷新；它不表示所有客户端版本实测或价格核价日期。原生 Windows 不要求 Node.js / WSL；PowerShell 与 WinGet 安装选一种。用户 settings.json 示例仅为 env 合并参考，保留已有配置，不将个人密钥放入共享项目设置或 Git。同名 settings env 值可覆盖 shell；修改后需重启核对。`/status` 只检查配置，实际回复与对应使用记录才验证接入；测试请求有用量费用，本地检查不发起收费调用。中文名称仅在首段和一处 FAQ 自然说明，不新建同义 URL 或 meta keywords。

正文保留独立第三方、与 Anthropic 无隶属关系及 Claude Pro / Max 订阅账号转接事实。注册无赠送，USDT TRC20 最低面额为 10 USDT，费用和随机尾数以订单页为准；订单 `COMPLETED` 才算充值成功。不要把过去的小额测试付款当成正式最低面额。不要加入 TG 地址、真实密钥、付款地址/二维码或用户截图。

## 公开价格快照与刷新

价格页只使用 `pricing.snapshot.json`，来源为配置的 HTTPS API 根地址下固定的 `/api/v1/public-pricing`。该只读接口按实际计费解析器返回已核验公开分组 #2 的标准时段报价，独立于模型广场；不读取登录态、JWT、账号密钥、内部渠道或官方参考价格。当前白名单请求 ID 为 `claude-haiku-4-5-20251001`、`claude-sonnet-5-5`、`claude-opus-5-5`，它们是本站请求 ID。

更新后必须重新构建和发布；静态价格不是实时健康或实时价格承诺：

```bash
node scripts/sync-pricing.mjs
node scripts/check.mjs
node scripts/build.mjs
```

同步只请求上述固定公开路径，不接受鉴权或额外 URL 参数；设置 10 秒超时、1 MiB 响应上限、拒绝重定向，并投影白名单字段。失败不会覆盖旧快照。成功后仍需确认核价时间与分组，再发布完整产物。同步别名为 `npm run sync:pricing`，无需安装依赖。

正式构建缺少或遇到无效快照会失败；预览允许明确显示“尚未核价”，不会生成测试价格。测试 fixture 只保存在测试代码和临时目录，绝不写入实际快照；检查命令也验证当前真实快照可用。Docker 正式构建同样要求根目录已有有效快照。

报价单位固定为 USD / 百万 Token，已含分组倍率，生成器不会再次乘倍率或乘百万。输入、输出报价必须完整，缓存的 `null` 显示“—”，表示未提供且不承诺免费；数值 0 与空值分别处理。档位按输入侧上下文（普通输入＋缓存创建＋缓存读取）选择一个 `(min, max]` 区间，并对整单适用，非分段累进；输出不参与门槛，不代表模型最大上下文能力。最后上限 `null` 表示该计价表无上限档位。5 分钟、1 小时、12 小时缓存创建与缓存读取分开显示。

所选公开标准分组、标准时段是适用边界；仅列标准 Token 单价，不含另行适用的工具、优先级或其他附加费用。个人倍率、模型权限、实际计费模型与后续可用性仍需在控制台核对。当前白名单由服务端和构建器共同约束；新增模型、分组或复杂定价规则须先实现并核验，不能手填估价。不要将公开报价当作赠金、退款、实收收入或固定调用次数说明。

## 产物与独立部署

```text
dist/
  index.html
  pricing/index.html
  guides/
    claude-code/index.html
    base-url/index.html
    usdt-trc20-recharge/index.html
  assets/{styles.css,app.js,favicon.svg,attribution.js}  # 最后一项仅正式开启时生成
  robots.txt
  sitemap.xml
```

五个规范 URL 均为 HTTPS 且带尾斜线，各自只有一个 title、description、H1、canonical 和 og:url。首页输出 WebSite JSON-LD，文章输出与可见面包屑一致的 BreadcrumbList；不加入虚构 FAQ、Product、Offer、作者、发布日期或评分。

仅上传正式 `dist/` 内容到独立静态根目录，不上传配置、脚本或仓库源码。部署必须保留文章目录结构。Caddy `file_server` 可直接服务目录 index；Nginx 使用 `deploy/nginx.example.conf`，先替换域名、证书路径与静态目录。规则 `try_files $uri $uri/ =404` 支持目录页面，未知路径返回真实 404，不能使用把所有 URL 回退首页的 SPA 规则。

部署时先保留上一版本备份，再发布完整产物并核对五页和资源。上线后检查随机不存在路径仍为 404、无尾斜线文章跳转到对应目录；HTTP 和 www 如启用，应跳转到同一个 HTTPS 主域。无需修改 API 或控制台路由来承载文章。

Docker 仍为完全独立的静态构建与 Nginx 容器，从 `seo/` 运行：

```bash
docker build -t sub2api-seo .
docker run --rm -p 127.0.0.1:8081:80 sub2api-seo
```

Dockerfile 在 Node 阶段生成正式产物，只把生成结果复制进 Nginx。`deploy/nginx-container.conf` 同样支持目录 index 和真实 404；容器 HTTP 80 由独立 HTTPS 入口代理，公开域名与 `siteUrl` 一致。不要将主程序代理或数据库配置放入静态容器。生成目录在 git 中忽略，发布前重新构建。

### 第一方计量的同域入口

`deploy/nginx.example.conf` 只将以下两个精确路径转发到 API，示例上游为当前 API 本机 `127.0.0.1:8080`；部署在其他主机时改为可达的 API 上游地址：

```text
/_acquisition/visits → /api/v1/acquisition/visits
/_acquisition/clicks → /api/v1/acquisition/clicks
```

保留浏览器原始 Origin 供服务端校验，不将任意请求伪装成固定许可来源；接口仅接受 POST，不携带登录凭据。X-Forwarded-For 与 X-Real-IP 使用入口可信的 $remote_addr，不透传来客伪造的 XFF；若前面还有代理，先正确配置可信 real_ip 来源。IP 可用于现有入口限流和访问日志，不进入新增归因请求 body 或归因表；这不表示全系统没有访问 IP 日志。后端需配置 `ACQUISITION_SITE_ORIGIN=https://qiaoluapi.com`。不增加全局 CORS，不将 `/api/` 或主应用页面整体反代到静态站。

Docker 静态镜像不提供上述后端接口。外层 HTTPS 代理（如现有 Caddy）必须先精确匹配这两条路径并转至 API，再把其余静态流量交给容器。容器中的 `127.0.0.1:8080` 不是宿主 API；仅运行静态镜像不能声称来源计量成功。预览服务仅为静态服务，不提供采集接口。

## 搜索意图与页面映射

以下是根据真实使用问题拟定的内容方向，没有 Keyword Planner 搜索量或已验证排名数据。三个指南分别解决终端、地址、付款问题，不批量生成同义关键词薄页。

| 页面 | 主要问题 / 候选查询 | 内容边界 / 访客下一步 |
| --- | --- | --- |
| `/` | Claude API 中转怎么注册和开通、Claude Code 平台 API Key 怎么获取、桥路 API 注册 | 邮箱注册与验证、平台 Key 获取及费用条件；用邮箱注册后按控制台准备账号 |
| `/pricing/` | Claude API 中转价格、输入输出和缓存计费、Token 档位 | 展示实际计费解析器返回的公开分组快照与适用边界，不使用官方参考价或最低价承诺 |
| `/guides/claude-code/` | Claude Code 安装教程、Windows 安装、中转 API 配置、API Key 配置、Not logged in | 官方原生安装入口、本地诊断、终端与用户配置、真实回复和使用记录验证、401/403/404/429 排错；已有密钥直接配置，新用户注册后充值并创建密钥 |
| `/guides/base-url/` | Claude API Base URL 怎么填、地址要不要带 /v1、/v1/messages | 根地址与完整路径、客户端差异、最小请求；已有账号核对参数，新用户注册获取平台密钥 |
| `/guides/usdt-trc20-recharge/` | 桥路 API USDT TRC20 充值、Claude API 中转充值、最低充值 10 USDT | 只解释本站订单；区分最低面额与转出金额、确认入账后准备平台 Key；已付用户先核验原付款 |

自然使用问题中的词语，不设置 meta keywords，不使用关键词密度公式、隐藏文字、站群或批量同义页面。标题和内容不能保证首页、收录时点或获客量。缺少公开真实价格时，不争取“最低价”“免费”等承诺词；不虚构速度、可用率、授权或全客户端兼容。

## 注册入口、来源与效果核对

首页首屏显示注册无赠送、最低充值面额 10 USDT，并链接精确金额说明；共享导航、指南末尾分别提供真实注册与登录链接。Claude Code 指南在导语与目录之间提供简短分流：已有 API Key 直接查看终端配置，准备使用本站的新用户先看模型与价格，再用邮箱注册，并就地说明注册无赠送、最低充值面额和实付金额条件。其余指南按当前任务说明下一步。注册点击不能当作注册成功或充值；终端选择使用静态锚点，无 JS 也可跳转。

本次正式配置显式开启 `analytics.enabled: true`。`assets/attribution.js` 使用第一方接口统计一个浏览器记录的首次来源与首次注册点击；未配置时默认关闭。设为 `false` 后重新构建即可撤下脚本和控件。正式构建的内容哈希随代码变化，预览无论配置值如何都不加载计量模块、不发送请求、不附 token。

首次触达使用浏览器 `crypto.getRandomValues` 生成 32 字节、64 位小写十六进制随机 token，并在本站 localStorage 保存 token、创建时间、来源分类、白名单落地路径及提交状态。归因有效期为 30 天；期间站内导航和返回沿用首次来源，成功提交后不重复提交 visit。失败至多后台重试一次，跨页也不无限重试。30 天到期后重新生成记录。这不是 UV、会话数或真实人数；不同设备、隐私窗口或清理存储会产生不同记录。

| 来源值 | 判定方式 |
| --- | --- |
| `google_organic` | referrer hostname 精确匹配脚本中明确列出的 Google 根域或其 `www`，不接受 `google.com.evil`、相似名称或任意子域 |
| `other_search` | 精确匹配明确列出的 Bing、DuckDuckGo、Yahoo、百度等搜索来源 hostname |
| `referral` | 其他外部 HTTP/HTTPS 来源 |
| `direct` | 空来源、本站来源或无法识别的来源；不会猜成 Google 流量 |

`google_organic` 是按来源域名进行的分类，不能据此推断搜索词、自然排名或排除所有广告点击。不读取当前页面的 query，也不使用 `aff`、`promo`、UTM、`gclid` 或外来 `acquisition_token` 作为来源。请求 body 不含 IP、User-Agent、搜索词、页面 query 或 referrer 全文，不使用 cookie 或第三方分析。

只有与配置 `registerUrl` 完全匹配的真实注册链接会通过 URL API 追加固定参数 `acquisition_token`，登录和其他链接保持原样。静态 HTML 中的 href 不变；禁用 JS 时可直接注册。Claude Code 导语后的分流卡复用同一注册 URL，点击位置按现有规则记为 `other`。DNT=1、缺少安全随机数/存储能力或停用时完全跳过采集与附参。页脚提供原生按钮停用/恢复；停用会保存选择、移除本机记录并还原注册目标，也会通知同源其他标签页。恢复后可开始新记录；停用不删除此前已提交的服务器统计。

客户端只发送固定字段：

```text
POST /_acquisition/visits
{token, source, landing_page}

POST /_acquisition/clicks
{token, position}
```

`landing_page` 仅允许五个规范 pathname；`position` 仅为 `header`、`hero`、`guide_next`、`steps`、`footer`、`closing` 或 `other`。请求使用 `credentials: omit`、keepalive、无 referrer 和 3 秒超时。注册点击不取消原生导航、不等待统计；visit 尚未确认时可在其成功后后台补一次 click。重复 click 使用相同 token，首次点击幂等由服务端保证，不能把前端请求次数当成点击人数。

服务端仅保存 token 的 SHA-256，要求 Origin 与 `ACQUISITION_SITE_ORIGIN=https://qiaoluapi.com` 一致；未知或过期 token 的 click 不创建记录。30 天是归因有效期，不是全部服务端记录的保存期限：未转化匿名记录按服务端规则在 180 天后批量清理，已关联账号记录保留供 cohort 报表。静态端开关和本地模拟测试不代表线上已成功采集；需要同域代理、后端接口及账号注册关联一并部署并验证，才能评估真实来源、注册和充值。当前没有由本轮本地测试得出的真实转化样本或转化率。

历史记录：2026-11-30 首次检查时，Claude Code 指南已编入索引，Base URL 与充值指南仍为“已找到 - 目前尚未建立索引”。2026-12-01 本轮整理时，四个规范 URL 已逐一通过网址检查确认收录，sitemap 处理成功并发现四页；索引汇总报告仍有处理延迟。此次新增的 `/pricing/` 不在该历史结果内，需发布后单独检查，不能把原四页状态当作新页已收录。

本轮没有可用于选定转化关键词的查询词明细，样本不足以评价排名或注册充值效果。上表是依据本站真实使用流程拟定的候选意图，不是已经带来搜索访问或付费的关键词清单。注册/API Key FAQ、地址速查及充值金额问答均复用既有页面，不新增同义 URL；Claude Code 页扩充安装与持久配置后同步调整标题和描述，保留既有规范 URL；标题变化不代表排名或重新收录保证。站内私有转化报表和 Google 账号信息不写入公开仓库。

## Google Search Console 上线检查

当前 `qiaoluapi.com` 的域名属性已验证；若账号或域名更换，再按 Search Console 指引验证，无需为了 DNS 验证填写 HTML token。

1. 发布后逐一打开五个规范 URL，确认 200、完整静态正文、移动端导航和代码横向滚动正常；禁用 JS 仍能阅读。检查随机不存在路径返回 404。
2. 对照源 HTML 的独立 title、description、H1、canonical、og:url。正式页面与响应头不能有 noindex；资源版本应与本次构建一致。
3. 检查 `https://qiaoluapi.com/robots.txt` 引用正式 sitemap，`https://qiaoluapi.com/sitemap.xml` 只列五个规范 URL。不要部署 `dist-preview/`，不要把后台登录或注册页面加入该 sitemap。
4. 在已验证的域名属性中提交 sitemap；若已提交，则重新查看读取状态。对首页、价格页和三篇文章分别使用网址检查，核对抓取、Google 选择的规范 URL 和索引状态；必要时按界面申请编入索引。这不是排名保证。
5. Search Console 数据尚在处理中时，不推断零展示或优化成效。后续查看页面与查询词的展示、点击、点击率和平均排名，区分品牌查询与非品牌问题查询；再根据实际问题完善正文。第一方来源计量与账号/付费关联需独立核查；Search Console 数据不能替代转化记录，也不能把已有充值自动归因于本轮 SEO。

本目录的工作不包含发送推广消息、自动发帖、外链购买或排名承诺。只有获得真实查询、明确新问题与可核查答案后，再增加有实质内容的新文档。
