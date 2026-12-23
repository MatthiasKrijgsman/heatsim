import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sampleHouse } from '../src/model/defaults'

/** localStorage with a limit, as in a browser. */
class FakeStorage {
  data = new Map<string, string>()
  quota = Infinity
  get length() {
    return this.data.size
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    const rest = [...this.data].reduce((n, [key, x]) => n + (key === k ? 0 : key.length + x.length), 0)
    if (rest + k.length + v.length > this.quota) throw new Error('QuotaExceededError')
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

let local: FakeStorage
/** Load the app as a (new) browser tab would. */
async function start(session = new FakeStorage()) {
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('sessionStorage', session)
  vi.resetModules()
  const { useStore } = await import('../src/store/useStore')
  const { useLibrary, parseHouseFile } = await import('../src/store/useLibrary')
  const { useVariants } = await import('../src/store/useVariants')
  return { store: useStore.getState, lib: useLibrary.getState, variants: useVariants.getState, parseHouseFile }
}
const named = (name: string) => ({ ...sampleHouse(), name })
const names = (lib: { houses: { name: string }[] }) => lib.houses.map((m) => m.name).sort()

beforeEach(() => {
  local = new FakeStorage()
  // Most tests are about the user's own houses, without the one that comes with the app.
  local.setItem('heatsim.default-house', '1')
  // An autosave still waiting in one test must not land in the next.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

describe('saved houses', () => {
  it('a first visit saves nothing until there is something to keep', async () => {
    const { store, lib } = await start()
    expect(store().dialog).toBe('start')
    lib().add(named('Mine'))
    expect(names(lib())).toEqual(['Mine'])
  })
  it('comes with Taveernelaan 7, also next to houses that were there already', async () => {
    local.data.clear()
    const first = await start()
    expect(first.store().dialog).toBe('start')
    expect(first.store().house.name).toBe('Taveernelaan 7')
    local.data.clear()
    local.setItem('heatsim.house.v1', JSON.stringify(named('Mine')))
    const { store, lib } = await start()
    expect(store().dialog).toBe(null)
    expect(store().house.name).toBe('Mine')
    expect(names(lib())).toEqual(['Mine', 'Taveernelaan 7'])
    // Deleted is deleted.
    lib().remove('taveernelaan-7')
    expect(names((await start()).lib())).toEqual(['Mine'])
  })
  it('carries over the house and variants from before there were several', async () => {
    local.setItem('heatsim.house.v1', JSON.stringify(named('Old one')))
    local.setItem('heatsim.variants.v1', JSON.stringify([{ id: 'v', name: 'Better', house: sampleHouse() }]))
    // Too full to hold it twice.
    local.quota = [...local.data].reduce((n, [k, v]) => n + k.length + v.length, 0) + 4000
    const { store, lib, variants } = await start()
    expect(store().dialog).toBe(null)
    expect(store().house.name).toBe('Old one')
    expect(names(lib())).toEqual(['Old one'])
    expect(variants().variants.map((v) => v.name)).toEqual(['Better'])
    expect(local.getItem('heatsim.house.v1')).toBe(null)
  })
  it('switching keeps every edit, and undo never crosses into another house', async () => {
    const { store, lib } = await start()
    lib().add(named('A'))
    const a = lib().currentId
    store().rename('A2')
    lib().add(named('B'))
    expect(store().past.length).toBe(0)
    store().addBasement()
    lib().open(a)
    expect(store().house.name).toBe('A2')
    expect(store().past.length).toBe(0)
    expect(store().house.levels.length).toBe(2)
    const again = await start()
    expect(again.store().house.name).toBe('A2')
    expect(again.lib().houses.find((m) => m.name === 'B')!.floors).toBe(3)
  })
  it('saves by itself after an edit', async () => {
    const { store, lib } = await start()
    lib().add(named('A'))
    store().rename('A2')
    expect(lib().status).toBe('saving')
    vi.advanceTimersByTime(1000)
    expect(lib().status).toBe('saved')
    expect(names(lib())).toEqual(['A2'])
  })
  it('gives new houses and copies a name of their own', async () => {
    const { lib } = await start()
    lib().add(named('House'))
    lib().add(named('House'))
    lib().duplicate(lib().currentId)
    lib().duplicate(lib().houses.find((m) => m.name === 'House 2 copy')!.id)
    expect(names(lib())).toEqual(['House', 'House 2', 'House 2 copy', 'House 2 copy 2'])
  })
  it('renames a house that is not open', async () => {
    const { store, lib } = await start()
    lib().add(named('A'))
    const a = lib().currentId
    lib().add(named('B'))
    lib().rename(a, 'Z')
    expect(store().house.name).toBe('B')
    lib().open(a)
    expect(store().house.name).toBe('Z')
  })
  it('deleting the open house shows another; it can be put back', async () => {
    const { store, lib, variants } = await start()
    lib().add(named('A'))
    lib().add(named('B'))
    variants().add('Variant')
    const b = lib().currentId
    lib().remove(b)
    expect(store().house.name).toBe('A')
    expect(names(lib())).toEqual(['A'])
    lib().remove(lib().currentId)
    expect(names(lib())).toEqual(['A'])
    lib().restore()
    lib().open(b)
    expect(store().house.name).toBe('B')
    expect(variants().variants.length).toBe(1)
  })
  it('every house has its own variants, and opening one keeps the name', async () => {
    const { store, lib, variants } = await start()
    lib().add(named('A'))
    const a = lib().currentId
    variants().add('Before')
    store().rename('A2')
    lib().add(named('B'))
    expect(variants().variants).toEqual([])
    lib().open(a)
    variants().open(variants().variants[0].id)
    expect(store().house.name).toBe('A2')
  })
  it('a full browser never loses the open house', async () => {
    const { store, lib } = await start()
    lib().add(named('A'))
    const a = lib().currentId
    lib().add(named('B'))
    local.quota = 0
    store().rename('B2')
    expect(lib().save()).toBe(false)
    expect(lib().status).toBe('failed')
    expect(lib().open(a)).toBe(false)
    expect(lib().add(named('C'))).toBe(false)
    expect(store().house.name).toBe('B2')
    // Undoing back to what is saved is fine too.
    store().undo()
    expect(lib().status).toBe('saved')
    expect(lib().open(a)).toBe(true)
  })
  it('finds the houses again when the index is lost, and leaves damaged ones alone', async () => {
    const first = await start()
    first.lib().add(named('A'))
    first.lib().add(named('B'))
    local.setItem('heatsim.houses-index.v1', '{')
    local.setItem('heatsim.houses.broken', '{')
    const { lib } = await start()
    expect(names(lib())).toEqual(['A', 'B'])
    expect(local.getItem('heatsim.houses.broken')).toBe('{')
  })
  it('each tab reopens its own house', async () => {
    const tab = new FakeStorage()
    const first = await start(tab)
    first.lib().add(named('A'))
    const second = await start()
    second.lib().add(named('B'))
    expect((await start()).store().house.name).toBe('B')
    expect((await start(tab)).store().house.name).toBe('A')
  })
  it('only opens HeatSim files', async () => {
    const { parseHouseFile } = await start()
    expect(parseHouseFile(JSON.stringify(named('File'))).name).toBe('File')
    for (const bad of ['', 'null', '[]', '{"walls":1}']) expect(() => parseHouseFile(bad)).toThrow('not a HeatSim file')
    expect(() => parseHouseFile(JSON.stringify({ ...sampleHouse(), version: 99 }))).toThrow('newer version')
  })
})
