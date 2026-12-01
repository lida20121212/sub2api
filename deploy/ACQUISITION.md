# 来源转化统计

后台入口：`/admin/acquisition`（来源转化）。需要完整管理员权限；公开访问或普通用户不能读取统计，受限管理员 API Key 未授予此新报表权限。

## 口径

- SEO 正式页面开启 `seo/site.config.json` 的 `analytics.enabled`。预览不采集。
- 浏览器用随机标识记录首次触达，归因有效期 30 天；返回站点不覆盖初始来源。标识不是身份凭证，服务端仅保存其 SHA-256。
- 分类为 Google 自然搜索、其他搜索、外站引荐、直接访问。分类根据浏览器 referrer 的已知主机，不保存完整 referrer、搜索词、URL 查询、IP 或 User-Agent 到归因表。客户端信号不能证明真实访客或排除机器人。
- 一个匿名记录不是一个 UV 或一次 session。禁用 JS、浏览器存储、DNT、用户停用、跨设备或采集失败可能使归因缺失。
- 支持普通邮箱注册，包括邮箱验证码流程。注册成功在建用户/邀请码事务中关联；点击注册、发验证码、已有账号登录均不算注册成功。OAuth 注册和旧账号不追溯补标。
- 报表日期按首次访问时间划分 cohort，按所选浏览器时区、包含结束日期；默认近 30 天，最长 93 天。截至查看时累计下游结果。
- 注册转化率 = 有注册成功的访问记录数 / 访问记录数；充值转化率 = 有完成充值的访问记录数 / 访问记录数。同访客多账号、多订单不会把这两个转化率放大。账号数和订单数分别显示。
- 充值只统计真实 `balance` 订单，当前状态 `COMPLETED`，有 `paid_at` / `completed_at`，`pay_amount > 0`，完成时间不早于注册。重复回调不会重复统计订单。订阅、兑换码、人工赠款、处理中和退款状态排除。
- **到账余额 USD** 使用订单 `amount`，包含适用倍率及赠金；它不是原始充值面额、链上转账实收或净收入。不把混合币种的支付金额相加。退款后订单离开 COMPLETED，会退出当前报表。
- 无有效归因的新注册按注册日期单列，不属于首访 cohort 的分母。历史数据不会被标成 Google。
- 未转化匿名记录超过 180 天后，在新访问触发的每小时一次维护中分批清理；已关联账号的记录保留用于历史 cohort。删除账号会按外键删除映射。

## 部署

主程序与静态站均须发布本次版本；主程序启动时自动应用新增迁移 `254_acquisition_attribution.sql`，只增加独立归因表，不改变资金履约流程。先备份数据库、原二进制、服务设置与静态站；旧二进制可与新增表共存，回滚程序时无需还原整库。

为主程序设置精确的 SEO HTTPS 根 origin：

```ini
# /etc/systemd/system/sub2api.service.d/acquisition.conf
[Service]
Environment="ACQUISITION_SITE_ORIGIN=https://qiaoluapi.com"
```

未配置或配置非法时，匿名采集默认关闭；不能设为 `*`。保留原有服务环境及所有密钥，`systemctl daemon-reload` 后重启主程序加载。无需修改全局 CORS。

SEO 域名的 Caddy 配置只反代下面两个精确路径，保留原有 TLS、静态目录、响应头及其他规则：

```caddy
handle /_acquisition/visits {
    rewrite * /api/v1/acquisition/visits
    reverse_proxy 127.0.0.1:8080
}
handle /_acquisition/clicks {
    rewrite * /api/v1/acquisition/clicks
    reverse_proxy 127.0.0.1:8080
}
```

只接受 POST，原始 `Origin` 必须与配置相同；不要把 Origin 强行改为允许值。后端按 IP 限流、Redis 失效关闭采集，并限制请求体、字段及数据库执行时间。采集失败不会阻止静态页面阅读或注册跳转。不要反代整个 `/api/` 或放宽后台权限。

独立部署 `seo/` 使用同域两个代理入口；Nginx 示例在 `seo/deploy/`，纯静态文件托管需由外层入口提供代理。只上传正式 `dist/`，其中新增 `assets/attribution.js`。

## 验证

```bash
cd seo
node scripts/check.mjs
node scripts/build.mjs
cd ../backend
go test -tags=unit ./internal/service ./internal/handler ./internal/repository -run TestAcquisition
# 独立 PostgreSQL 测试环境；测试仅创建连接内临时表：
ACQUISITION_TEST_DSN='<test connection>' go test -tags=integration ./internal/service -run TestAcquisitionPostgres
```

上线后核对静态正文、robots/canonical、计量可停用、注册参数消费、匿名统计接口 401、后台空状态及真实订单口径。统计从上线起积累，不制造 Google 访问或测试充值来展示转化率。Search Console 仍用于搜索展示、查询词和排名；本报表用于站内归因，两者不应强行逐条对应。
