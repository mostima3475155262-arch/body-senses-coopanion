import { CATEGORIES } from './four-clocks.mjs'
const labels = { meal: '吃饭', snack: '零食', beverage: '饮料', water: '喝水' }
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
function localDay(at, zone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at))
  const get = key => parts.find(part => part.type === key).value
  return `${get('year')}-${get('month')}-${get('day')}`
}
/** Pure display projection over ALL stored intake facts, never the status.recent tail.
 * Counts mean recorded intakes, not portions/meals. Units are never converted or mixed.
 */
export function buildTodaySummary({ events, settings, at, timeGate }) {
  if (!Array.isArray(events)) throw Error('events_required')
  if (!settings || typeof settings.zone !== 'string') throw Error('zone_required')
  let day
  try {
    if (typeof timeGate?.assertTrusted !== 'function') throw Error('time_unconfirmed')
    const result = timeGate.assertTrusted('read_today_summary')
    if (result === false || result?.then || !stamp(at)) throw Error('time_unconfirmed')
    day = localDay(at, settings.zone)
  } catch {
    return { day: null, zone: settings.zone, timeStatus: 'unconfirmed', observedAt: null, totalRecords: null, groups: [], coverage: 'stored-events-only' }
  }
  const groups = Object.entries(labels).map(([kind, label]) => ({ kind, label, recordCount: 0, items: [], amounts: [], foods: [] }))
  for (const event of events) {
    if (!event || !stamp(event.at) || !Object.hasOwn(CATEGORIES, event.category) || typeof event.name !== 'string' || !event.name.trim()) throw Error('invalid_summary_event')
    if (Date.parse(event.at) > Date.parse(at) || localDay(event.at, settings.zone) !== day) continue
    const group = groups.find(group => group.kind === CATEGORIES[event.category])
    if (!event.amount || !Number.isFinite(event.amount.value) || event.amount.value <= 0 || !['g','ml','bite','portion','sip'].includes(event.amount.unit)) throw Error('invalid_summary_amount')
    group.items.push(structuredClone(event))
    group.recordCount++
    let aggregate = group.amounts.find(row => row.unit === event.amount.unit)
    if (!aggregate) { aggregate = { unit: event.amount.unit, value: 0 }; group.amounts.push(aggregate) }
    aggregate.value += event.amount.value
    let food = group.foods.find(row => row.name === event.name)
    if (!food) { food = { name: event.name, recordCount: 0, firstAt: event.at, lastAt: event.at, amounts: [] }; group.foods.push(food) }
    food.recordCount++
    if (Date.parse(event.at) < Date.parse(food.firstAt)) food.firstAt = event.at
    if (Date.parse(event.at) > Date.parse(food.lastAt)) food.lastAt = event.at
    let foodAmount = food.amounts.find(row => row.unit === event.amount.unit)
    if (!foodAmount) { foodAmount = { unit: event.amount.unit, value: 0 }; food.amounts.push(foodAmount) }
    foodAmount.value += event.amount.value
    if (!Number.isFinite(aggregate.value) || !Number.isFinite(foodAmount.value)) throw Error('summary_amount_overflow')
  }
  for (const group of groups) group.items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return { day, zone: settings.zone, timeStatus: 'trusted', observedAt: at, totalRecords: groups.reduce((sum, group) => sum + group.recordCount, 0), groups, coverage: 'stored-events-only' }
}
