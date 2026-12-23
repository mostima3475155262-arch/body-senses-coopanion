import type { WebUiClientBundle, WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts'
import { mountBodyPanel } from '../four-clocks/body-panel.mjs'
const panel: WebUiPanel = {
  async mount(ctx: WebUiPanelContext): Promise<void> {
    const page = mountBodyPanel(ctx.root, {
      owner: (args: Record<string, unknown>) => ctx.invoke('owner',[args]),
      saveSources: (sources:unknown,expectedRevision:number) => ctx.invoke('sources',[{sources,expectedRevision}]),
      reviewIsland: (args:Record<string,unknown>)=>ctx.invoke('island.review',[args]),
      importIsland: (args:Record<string,unknown>)=>ctx.invoke('island.import',[args]),
      read: () => ctx.invoke('status',[]),
      save: (patch: unknown, expectedRevision: number) => ctx.invoke('settings.update', [{ patch, expectedRevision }]),
      act: (args: Record<string, unknown>) => ctx.invoke('reminder.action', [args]),
      queryAction: (args: Record<string, unknown>) => ctx.invoke('reminder.action.query', [args]),
    })
    ctx.own({ dispose: () => page.destroy() })
    await page.refresh()
    ctx.interval(() => void page.refresh(), 30_000)
  },
}
const bundle: WebUiClientBundle = { panels: { bowl: panel } }
export default bundle
