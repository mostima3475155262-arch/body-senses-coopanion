// Only the latest volatile hint can render. No receipt, wake-up or durable retry.
import {randomUUID} from 'node:crypto'
export const PREVIEW_TYPE='body.awareness'

export function createPreview({host, service, active, worldId}) {
  let queued=null, rendered=null, seen=new Set()
  function fresh() {
    active()
    return service.previewSignals().filter(signal=>!seen.has(signal.key))
  }
  function check() {
    if (typeof host.pushDeferred!=='function' ||
        host.eventDeliveryGuardVersion!==1 || !service.previewSignals) return
    const current=service.previewSignals()
    seen=new Set(current.filter(x=>seen.has(x.key)).map(x=>x.key))
    const keys=current.filter(x=>!seen.has(x.key)).map(x=>x.key)
    // Hidden Worlds can silently lose a deferred item. Release its slot once
    // the underlying facts change; an old renderer can never emit a new fact.
    if (queued && !queued.keys.some(k=>keys.includes(k))) queued=null
    if (rendered && !rendered.items.some(x=>keys.includes(x.key))) rendered=null
    if (queued || rendered || !keys.length) return
    const token=randomUUID()
    queued={keys,token}
    try {
      host.pushDeferred({
        type:PREVIEW_TYPE, meta:{deliveryGuardRequired:true,previewToken:token},
        render() {
          if (queued?.token!==token) return null
          queued=null
          try {
            const items=fresh().filter(x=>keys.includes(x.key))
            if (!items.length) return null
            const text='身体近况（无需专门回应）：'+items.map(x=>x.text).join('；')+'。'
            rendered={items,text,token}
            return text
          } catch { return null }
        },
      },{trigger:'piggyback'})
    } catch (error) { queued=null; throw error }
  }
  function matches(event) {
    return rendered && event.type===PREVIEW_TYPE && event.source===worldId &&
      event.meta?.previewToken===rendered.token && event.text===rendered.text
  }
  function allow(event) {
    if (!matches(event)) return false
    try {
      const items=fresh()
      return rendered.items.every(item=>items.some(x=>x.key===item.key && x.text===item.text))
    } catch { return false }
  }
  function settled(events,outcome) {
    if (!events.some(matches)) return
    if (outcome==='delivered') for (const item of rendered.items) seen.add(item.key)
    rendered=null
  }
  return {check,allow,settled}
}
