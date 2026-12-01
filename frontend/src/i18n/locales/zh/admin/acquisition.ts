export default {
  acquisition: {
    title: '来源转化',
    description: '按首访日期查看落地页访问、邮箱注册与已完成余额充值。',
    startDate: '开始日期', endDate: '结束日期', apply: '查询', timezone: '浏览器时区',
    source: '来源', landing: '首访落地页', visits: '访问记录', registerClicks: '点击注册记录',
    registrations: '注册账号', payingUsers: '充值人数', completedOrders: '完成订单', creditedBalance: '到账余额 USD',
    registrationRate: '注册转化率', payingRate: '充值转化率',
    registrationFormula: '有注册的访问记录 / 访问记录', payingFormula: '有完成充值的访问记录 / 访问记录',
    breakdown: '来源与落地页明细', empty: '这个首访日期范围内暂无来源记录。',
    invalidRange: '请选择有效日期范围，开始日期不能晚于结束日期。', loadError: '来源统计加载失败，请重试。',
    unattributed: '所选日期内无有效来源归因的新注册账号：{count}',
    unattributedNote: '无来源账号按注册日期统计，包含历史未知来源，与首访队列不是同一分母，不参与上方转化率。',
    cohortNote: '采用浏览器首次接触、{days} 天归因。日期筛选的是首访日期，注册及充值按该队列截至当前的累计结果展示；访问记录不是独立访客 UV。同一条访问记录产生多个账号时，转化率仍按产生转化的访问记录计算。',
    amountNote: '到账余额含适用倍率和赠金，不是原始充值面额、链上实收或净收入。只统计当前状态为 COMPLETED 的有效余额充值；退款后订单离开该状态，会退出本报表，因此这不是净退款或财务流水报表。',
    coverageNote: '数据自本功能上线后累积，Google 搜索关键词不可见。仅普通邮箱注册可归因；JavaScript、DNT 或浏览器存储限制会造成漏计，不会给已登录旧账号补绑来源。',
    sources: { google_organic: 'Google 自然搜索', other_search: '其他搜索', referral: '外部引荐', direct: '直接访问' }
  }
}