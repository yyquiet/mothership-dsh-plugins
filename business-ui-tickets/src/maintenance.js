// Display-only enrichment of the stock demo rows. Never infer permissions or people from a ticket number.
const cases = {
  'TKT-1001': {
    customer:'customer-a', original:'Sample equipment inspection', site:'华东精工 · 苏州工厂',
    title:'3 号加工中心主轴温升异常', priority:'P1 · 紧急', area:'机加一车间 · A 线', asset:'CNC-A03',
    reporter:'王海峰 · 早班', reported:'12 月 22 日  14:18', deadline:'12 月 22 日  16:30',
    note:'连续加工 40 分钟后，主轴温度从 56°C 升至 82°C，触发高温报警。现场已停机，待维修班组排查冷却回路。',
  },
  'TKT-1002': {
    customer:'customer-a', original:'Sample maintenance follow-up', site:'华东精工 · 苏州工厂',
    title:'装配线 2 号拧紧枪扭矩复核', priority:'P2 · 高', area:'总装车间 · B 线', asset:'TQ-B02',
    reporter:'林珊 · 质检', reported:'12 月 22 日  10:35', deadline:'12 月 22 日  17:00',
    note:'抽检 20 件，发现 2 件扭矩低于工艺下限。已启用备用工具，原枪待计量室复校。',
  },
  'TKT-2001': {
    customer:'customer-b', original:'Sample materials review', site:'远川机电 · 宁波工厂',
    title:'6205 轴承来料批次复检', priority:'P2 · 高', area:'原料仓 · 待检区', asset:'LOT-1222-06',
    reporter:'宋瑶 · 来料检验', reported:'12 月 22 日  09:12', deadline:'12 月 23 日  10:00',
    note:'抽检发现 3 件轴承外圈有磕痕，整批 480 件已隔离。请复核同批物料并登记处置结论。',
  },
}
const members = { alice:'陈佳宁', bob:'周明远', carol:'梁晓雯', dave:'沈浩' }

export function maintenanceCase(origin, id, customer, title) {
  const host = new URL(origin).hostname
  if (!(host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost') || host === 'tickets.bui.test')) return
  const item = cases[id]
  return item?.customer === customer && title === item.original ? item : undefined
}

export function demoName(person) {
  const alias = Object.hasOwn(members, person.id) && members[person.id]
  return alias && person.name === person.id[0].toUpperCase() + person.id.slice(1) ? alias : person.name
}
