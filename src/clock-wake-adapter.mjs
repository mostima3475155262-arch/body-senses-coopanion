import {createPreview,PREVIEW_TYPE} from './four-clocks/preview.mjs'
/** Durable Coopanion event adapter. No session id is selected here: the host owns
 * the current main session and its final delivery guard. senderKey is a lookup
 * key, never assumed to be a host idempotency guarantee.
 */
export const CLOCK_WAKE_EVENT_TYPE = 'body.clock-reminder'
const cursorOk = value => Number.isSafeInteger(value) && value >= 0

export function createClockWakeAdapter({ service, host, worldId = 'body', assertBinding, now }) {
  let stopped = false, tail = Promise.resolve()
  const active = () => { if (stopped) throw Error('clock_adapter_stopped'); assertBinding() }
  const queue = work => { const task = tail.then(work); tail = task.catch(() => {}); return task }
  const own = (event, key) => event?.source === worldId && event.type === CLOCK_WAKE_EVENT_TYPE && event.senderKey === key && event.meta?.eventKey === key
  const stamp = () => { const value = Number(now()); if (!Number.isFinite(value)) throw Error('time_unconfirmed'); return new Date(value).toISOString() }
  const preview=createPreview({host,service,active,worldId})
  function canDeliver(event) {
    if(event.type===PREVIEW_TYPE)return preview.allow(event)
    try {
      active()
      const pending = service.getPendingReminder()
      return Boolean(pending && own(event, pending.eventKey) &&
        (pending.hostMessageId === null || pending.hostMessageId === String(event.cursor)) && service.canDeliver(pending.eventKey))
    } catch { return false }
  }
  async function confirm(key, at) { active(); return service.confirmDelivery(key, at) }
  async function discard(key) { active(); return service.discardDelivery(key) }
  async function lookup(pending) {
    let rows
    try { rows = host.store.range({ source: worldId, senderKey: pending.eventKey, limit: 2 }) } catch { return { state: 'unknown' } }
    if (!Array.isArray(rows) || rows.length > 1) return { state: 'unknown' }
    if (!rows.length) return { state: pending.phase === 'prepared' && pending.hostMessageId === null ? 'absent' : 'unknown' }
    const event = rows[0]
    if (!own(event, pending.eventKey) || !cursorOk(event.cursor) || pending.hostMessageId !== null && pending.hostMessageId !== String(event.cursor)) return { state: 'unknown' }
    active()
    if (pending.hostMessageId === null) await service.bindDelivery(pending.eventKey, String(event.cursor))
    let state = 'unknown'
    try { state = await host.eventDeliveryStatus(event.cursor) } catch { /* keep pending */ }
    return { state, event }
  }
  async function checkOnce() {
    active()
    let pending = service.getPendingReminder()
    if (pending) {
      const found = await lookup(pending)
      active()
      if (found.state === 'delivered') {
        // A persisted outcome proves consumption but exposes no original delivery
        // timestamp. null means historical consumption without a new repeat timer.
        await confirm(pending.eventKey, null)
        return { state: 'consumed-restored' }
      }
      if (found.state === 'discarded' || found.state === 'withdrawn') {
        await discard(pending.eventKey)
        return { state: 'discarded-restored' }
      }
      if (!service.canDeliver(pending.eventKey)) {
        if (found.state === 'absent') { await discard(pending.eventKey); return { state: 'stale-absent' } }
        if (found.state === 'pending' && typeof host.withdrawPending === 'function') {
          active()
          const removed = await host.withdrawPending(found.event.cursor)
          if (removed === true) { await discard(pending.eventKey); return { state: 'stale-withdrawn' } }
        }
        // Claimed/uncertain messages remain tracked; the final delivery guard
        // rejects them. Only a real discard/withdraw receipt clears their state.
        return { state: 'stale-held' }
      }
      if (found.state !== 'absent') return { state: found.state === 'pending' ? 'queued' : 'delivery-unknown' }
    } else {
      // A real host delivery guard is required before persisting a send plan.
      if (host.eventDeliveryGuardVersion !== 1) return { state: 'delivery-guard-unavailable' }
      stamp()
      pending = await service.planReminders()
      if (!pending) return { state: 'not-due' }
      // Recheck the durable store even for a freshly prepared plan.
      const found = await lookup(pending)
      if (found.state !== 'absent') return { state: 'delivery-unknown' }
    }
    active()
    if (host.eventDeliveryGuardVersion !== 1 || !service.canDeliver(pending.eventKey)) return { state: 'paused-before-send' }
    const event = await host.pushEvent({ type: CLOCK_WAKE_EVENT_TYPE, ts: pending.createdAt, source: worldId,
      senderKey: pending.eventKey, text: pending.text, value: null,
      meta: { eventKey: pending.eventKey, deliveryStatus: true, deliveryGuardRequired: true, sourceKind: 'schedule' },
    }, { trigger: ['preempt','debounce'].includes(pending.trigger)?pending.trigger:'flush' })
    active()
    if (!cursorOk(event?.cursor) || !own(event, pending.eventKey)) throw Error('invalid_host_event_identity')
    if (service.getPendingReminder()?.eventKey === pending.eventKey) await service.bindDelivery(pending.eventKey, String(event.cursor))
    return { state: 'queued', eventKey: pending.eventKey, cursor: event.cursor }
  }
  return {
    check: () => queue(async()=>{
      const result=await checkOnce()
      active()
      if(result.state==='not-due')preview.check()
      return result
    }), canDeliver,
    settled: (events, outcome) => queue(async () => {
      active()
      preview.settled(events,outcome)
      const pending = service.getPendingReminder()
      if (!pending) return false
      const event = events.find(event => own(event, pending.eventKey) &&
        (pending.hostMessageId === null || pending.hostMessageId === String(event.cursor)))
      if (!event) return false
      if (outcome === 'discarded') return discard(pending.eventKey)
      if (outcome !== 'delivered') return false
      let at = null
      try { at = stamp() } catch { /* consumed fact remains true, clock is not proven */ }
      return confirm(pending.eventKey, at)
    }),
    stop() { stopped = true },
  }
}
