# 独立 SEO 落地页

此目录是一个可单独部署的中文静态落地页，主目标为“Claude API 中转接入”，帮助访客解决接口地址、密钥与模型参数配置问题；Token 与缓存计费作为辅助内容。它与 Sub2API 控制台分开部署，按钮链接到控制台；不修改 Go 后端、Vue 前端、数据库或现有构建输出。

使用 Node.js 20 或更高版本，只有 Node 内建模块，**无需安装依赖**。不要运行主项目的 frontend 构建来发布本页面。

## 先看预览

在本目录运行：

```bash
node scripts/preview.mjs
```

打开终端显示的 `http://127.0.0.1:4173/`。它会先重新生成预览文件，再启动只监听本机的静态服务；按 Ctrl+C 停止。换端口：

```bash
node scripts/preview.mjs --port 4174
```

只生成预览、不启动服务器：

```bash
node scripts/build.mjs --preview
```

预览产物写入独立的 `dist-preview/`，不会覆盖正式 `dist/`。预览允许 `siteUrl` 留空或占位，HTML 固定为 `noindex, nofollow`，不生成 canonical、og:url 和 sitemap。robots 允许抓取，以便爬虫读取 noindex。预览不是访问权限控制；不要把敏感资料放入静态页面。修改源文件后，重新构建并刷新浏览器。

可选命令别名（同样不需要 install）：`npm run preview`、`npm run build:preview`、`npm run build`、`npm run check`。现有 `frontend/` 继续遵守仓库的 pnpm 规范，本目录没有第三方依赖及 lock 文件。

## 替换占位配置

编辑 `site.config.json` 后重新构建。文本在构建时写入 HTML，正文不依赖 JavaScript 生成，浏览器禁用 JavaScript 仍能阅读。

| 字段 | 作用 |
| --- | --- |
| `brandName` | 品牌名称；当前为“API 接入站”，请替换为自己的名称 |
| `siteUrl` | 正式 HTTPS 域名，例如你的独立落地页域名；当前留空以防占位版本被误发布 |
| `consoleUrl` | “前往控制台”等按钮链接；当前为已有站点的 `/login` |
| `apiBaseUrl` | HTTPS API 基础地址，不包含 `/v1`、`/v1/messages`、query 或 hash；当前为空，参数对照和代码展示 `https://YOUR_API_HOST` 示例地址 |
| `pageTitle` | 完整搜索标题；修改品牌时同时更新这里 |
| `description` | 搜索描述和社交分享描述 |
| `googleSiteVerification` | 可选 Search Console HTML 验证 token，只填 content 值，不填整段 meta；为空则不输出验证标签 |
| `pricingNote` | 真实计费说明；有明确价格后再填写单价、单位及倍率 |
| `contact.label` | 联系方式显示文字；当前为“联系方式待补充” |
| `contact.href` | 联系链接，支持 HTTP/HTTPS、单个 `mailto:` 地址或 `tel:`；留空时仅显示文字，不制造虚假渠道 |

**不要在配置、模板或静态文件里填写真实 API 密钥。** 请求示例使用 `API_KEY` 和 `MODEL_ID` 环境变量，实际调用前需核对控制台的模型、接口支持与参数。`apiBaseUrl` 若以 `/v1` 或 `/v1/messages` 结尾，构建会报错并提示改填基础地址，不会偷偷裁剪路径。此约定只服务于本页直接 HTTP 示例；其他客户端是否自行追加路径，应查该客户端的文档。API 基础地址仅接受 HTTPS；空值只产生示例，不会发送请求。

当前控制台链接仍是用户提供的 HTTP IP 地址；正式运营前请为控制台配置域名和 HTTPS，然后更新 `consoleUrl`。落地页的 HTTPS 不会自动让另一个域名或 IP 上的控制台变成 HTTPS。

需要修改正文或设计时：

- `src/index.html`：静态正文、标题层级、FAQ、模板变量。
- `assets/styles.css`：响应式样式；白底、靛蓝文字、钴蓝操作色，正文使用中文系统字体。
- `assets/app.js`：复制请求示例与可访问反馈；无 API 请求和密钥输入表单。
- `assets/favicon.svg`：独立通用图标，不使用 Sub2API 或 Anthropic 官方标识。

## 正式构建

先填写真实 `siteUrl`，再运行：

```bash
node scripts/check.mjs
node scripts/build.mjs
```

正式构建拒绝空域名、示例域名、IP、HTTP、凭据、子路径、query 和 hash。**只支持独立域名的根路径部署**；不能直接把文件放到 `/seo/` 子路径，因为资源、canonical 和 sitemap 均按根路径生成。

正式构建会生成：

```text
dist/
  index.html
  robots.txt
  sitemap.xml
  assets/
    app.js
    styles.css
    favicon.svg
```

正式 HTML 使用 `index, follow` 并包含与 `siteUrl` 一致的 canonical / og:url；robots 引用正式 sitemap。仅正式版本生成 WebSite JSON-LD，名称与可见品牌一致、URL 与 canonical 一致；不添加虚构产品、价格、评分或 FAQ 富摘要。预览不生成站点结构数据。预览写入 `dist-preview/`，仅清理预览目录中残留的 sitemap，不会修改正式 `dist/` 的 HTML、canonical 或 sitemap。构建只覆盖本工具的已知文件，不触碰主项目构建目录。

若正式构建失败，之前的 `dist/` 不会被当作新的成功产物。请确认终端显示“正式构建完成”，再部署整个 `dist/`。不要把预览版直接当正式版上传。

`node scripts/check.mjs` 使用临时目录验证正式与预览的索引差异、URL 验证、文本转义、shell URL 转义、静态资源、锚点及 JavaScript 语法；不修改你的配置，不调用上游 API，也不要求安装依赖。

## 单独部署

### 静态托管或 Nginx

把正式构建后的 **`dist/` 内容**上传到站点根目录。只上传生成文件，不上传配置、脚本或仓库源码。

`deploy/nginx.example.conf` 是独立 HTTPS 虚拟主机示例，需替换域名、证书路径和静态目录。先按你的运维流程签发证书，再检查并加载配置。本目录不自动申请证书或更改服务器。

没有的路径必须返回真实 404。不要使用 `try_files $uri /index.html` 的 SPA 回退规则，否则不存在的 `sitemap.xml` 和页面也会返回首页。

### Docker

先填写正式配置，从 **seo 目录**构建镜像：

```bash
docker build -t sub2api-seo .
docker run --rm -p 127.0.0.1:8081:80 sub2api-seo
```

Dockerfile 在 Node 阶段生成正式页面，然后只把产物复制进 Nginx 镜像。默认占位配置会使镜像构建失败，需要先补正式域名。容器监听 HTTP 80；由你已有的 HTTPS 反向代理接入并绑定与 `siteUrl` 一致的公开域名，不要把 API 或控制台反向代理规则塞进这个静态容器。

容器配置 `deploy/nginx-container.conf` 仅服务静态文件和真实 404，不使用 SPA 回退。

## 关键词目标与页面位置

以下是根据本页能够实际回答的问题选出的候选目标，不是已经验证的“容易上首页”关键词。尚无 Keyword Planner 或 Google Search Console 的搜索量、竞争度与转化数据；搜索结果中仍可能有官方文档、教程平台与成熟站点参与竞争。

| 类别 | 候选搜索意图 | 当前承接位置 |
| --- | --- | --- |
| 主目标 | Claude API 中转接入 | title、H1 与接入正文，保持一个明确主题 |
| 支持长尾 | Claude API 中转地址怎么填、地址是否带 /v1 | `/#access` 参数对照、`/#faq` 地址问题 |
| 支持长尾 | API Key / Base URL 配置、服务密钥与模型 ID | `/#access` 参数说明、`/#example` cURL 示例 |
| 辅助问题 | Claude API Token 计费、缓存费用怎么核对 | `/#pricing`、`/#faq` 计量核对，不虚构公开单价 |
| 后续独立文章 | 某个实际客户端的 Base URL 差异、具体请求报错与排查记录 | 有真实版本、复现步骤和验证结果后再写；当前不批量新建近义页面 |
| 暂不重点争取 | Claude、Claude 官网、登录、免费、最低价等泛词或承诺词 | 不能依赖品牌导航流量证明获客；价格词需先有真实公开价格和条件 |

页面以可读的静态内容覆盖意图，不设置 `meta keywords`，不使用关键词密度公式、隐藏文字或重复关键词页。标题不等于排名承诺；不因没有验证过的客户端兼容性而扩展对应流量词。
## Google 上线检查

1. 确认正式域名公开可访问，无需登录，首页响应为 HTTP 200，移动端能正常阅读。
2. 核对 HTML 中唯一 H1、title、description、canonical，以及 `/robots.txt`、`/sitemap.xml` 的域名一致；确认正式版没有 noindex 或响应头 `X-Robots-Tag: noindex`。
3. 在 Google Search Console 验证正式域名。可使用 DNS 验证；若选 HTML 标签方式，把 token 填入 `googleSiteVerification` 并重新正式构建。提交 `/sitemap.xml`，使用网址检查查看抓取与索引状态。
4. 在 Search Console 的搜索效果中查看本页的查询词、展示、点击和平均排名，区分品牌词与非品牌问题词；结合实际控制台跳转和付费情况判断内容是否带来有效访客。获得真实查询数据后再调整文案，或扩充有实际内容的接入文档与故障说明。

页面不承诺收录、排名时间或获客量。独立落地页只能让服务信息更清楚，无法改变上游订阅授权、额度或可用性。当前正文如实保留“Pro/Max 订阅账号转接”和独立第三方关系；请勿改写成未获得的“官方授权”“永久可用”或未经验证的兼容性承诺。

## 目录边界

此实现只写入 `seo/`。构建与预览不会调用 `frontend/` 的 Vite、不会清空 `backend/internal/web/dist/`、不会修改主项目 lock 文件。生成目录 `dist/` 与 `dist-preview/` 不提交仓库，部署前按实际配置重新生成即可。