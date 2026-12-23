import { useEffect, useRef, useState } from 'react'
import { Copy, Download, FilePlus2, Search, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { storageUsed, type HouseMeta, type PlanSketch } from '../store/houseStorage'
import { byDate, parseHouseFile, useLibrary } from '../store/useLibrary'
import { useStore } from '../store/useStore'
import { IconButton, Modal, NameInput, Segmented } from './controls'

type Order = 'date' | 'name'

/** Search only helps once the houses no longer fit on one screen. */
const SEARCH_FROM = 7

/** The saved houses: open, name, copy, delete, and move to and from files. */
export function HousesDialog() {
  const setDialog = useStore((s) => s.setDialog)
  const { houses, currentId, deleted, save, open, add, rename, duplicate, remove, restore, forgetDeleted, download } = useLibrary()
  const [order, setOrder] = useState<Order>('date')
  const [query, setQuery] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const close = () => setDialog(null)

  // The open house belongs in the list, also before its first edit.
  useEffect(() => {
    save()
    return forgetDeleted
  }, [save, forgetDeleted])

  const q = query.trim().toLowerCase()
  const shown = (order === 'date' ? byDate(houses) : [...houses].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))).filter((m) => m.name.toLowerCase().includes(q))

  const importFiles = async (files: File[]) => {
    const problems: string[] = []
    let opened = 0
    for (const f of files) {
      try {
        const house = parseHouseFile(await f.text())
        if (!add(house)) break
        opened++
      } catch (e) {
        problems.push(`Could not open ${f.name}: ${(e as Error).message}.`)
      }
    }
    setProblem(problems.join(' ') || null)
    // One file is opened to work on; after several, the list shows what came in.
    if (opened === 1 && files.length === 1 && useLibrary.getState().status !== 'failed') close()
  }

  return (
    <Modal
      wide
      title="My houses"
      onClose={close}
      actions={
        <>
          <button className="btn btn--with-icon" onClick={() => fileRef.current?.click()}>
            <Upload size={13} /> Open a file
          </button>
          <button className="btn btn--primary btn--with-icon" onClick={() => setDialog('start')}>
            <FilePlus2 size={13} /> New house
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])]
              e.target.value = ''
              if (files.length) importFiles(files)
            }}
          />
        </>
      }
    >
      <StorageNotice />
      {problem && <Notice>{problem}</Notice>}
      {houses.length > 1 && (
        <div className="houses__bar">
          {houses.length >= SEARCH_FROM && (
            <label className="houses__search">
              <Search size={13} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name" aria-label="Search by name" />
            </label>
          )}
          <Segmented
            size="sm"
            value={order}
            onChange={setOrder}
            options={[
              { value: 'date', label: 'Last edited' },
              { value: 'name', label: 'Name' },
            ]}
          />
        </div>
      )}
      {shown.length === 0 && q && <p className="muted">No house is called “{query.trim()}”.</p>}
      <ul className="houses">
        {shown.map((m) => (
          <HouseCard
            key={m.id}
            meta={m}
            current={m.id === currentId}
            onOpen={() => {
              if (open(m.id)) close()
              else if (useLibrary.getState().status !== 'failed') setProblem(`“${m.name}” is damaged and can't be opened.`)
            }}
            onRename={(name) => rename(m.id, name)}
            onDuplicate={() => {
              const ok = duplicate(m.id)
              setProblem(ok || useLibrary.getState().status === 'failed' ? null : `There is no room left in this browser for a copy of “${m.name}”. Delete a house you no longer need.`)
            }}
            onDownload={() => download(m.id)}
            onRemove={houses.length > 1 ? () => remove(m.id) : undefined}
          />
        ))}
      </ul>
      <footer className="houses__foot">
        {deleted ? (
          <span className="houses__deleted" role="status">
            Deleted “{deleted.meta.name}”
            <button className="btn btn--xs" onClick={restore}>
              Undo
            </button>
          </span>
        ) : (
          <span>Every edit is saved in this browser, on this device only. Save a house to a file to back it up or share it.</span>
        )}
        <StorageMeter />
      </footer>
    </Modal>
  )
}

function HouseCard({
  meta,
  current,
  onOpen,
  onRename,
  onDuplicate,
  onDownload,
  onRemove,
}: {
  meta: HouseMeta
  current: boolean
  onOpen: () => void
  onRename: (name: string) => void
  onDuplicate: () => void
  onDownload: () => void
  /** missing for the only house: something has to be open */
  onRemove?: () => void
}) {
  return (
    <li className={`house-card ${current ? 'is-current' : ''}`}>
      <button className="house-card__plan" onClick={onOpen} aria-label={current ? `Go on with ${meta.name}` : `Open ${meta.name}`}>
        <PlanThumb plan={meta.plan} />
      </button>
      <NameInput className="house-card__name" value={meta.name} onChange={onRename} label="House name" />
      <div className="house-card__row">
        <small>
          {meta.floors} {meta.floors === 1 ? 'floor' : 'floors'}
          {meta.area > 0 && ` · ${meta.area} m²`}
          <br />
          {current ? <strong>Open now</strong> : <>Edited <Ago time={meta.updated} /></>}
        </small>
        <span className="house-card__actions">
          <IconButton icon={<Copy size={13} />} label="Make a copy" onClick={onDuplicate} variant="ghost" />
          <IconButton icon={<Download size={13} />} label="Save to a file" onClick={onDownload} variant="ghost" />
          <IconButton icon={<Trash2 size={13} />} label={onRemove ? 'Delete' : 'Your only house'} onClick={onRemove} disabled={!onRemove} variant="ghost" />
        </span>
      </div>
    </li>
  )
}

function PlanThumb({ plan }: { plan: PlanSketch }) {
  if (!plan.walls.length) return <span className="house-card__blank">Nothing drawn yet</span>
  const xs = plan.walls.flatMap((l) => [l[0], l[2]])
  const ys = plan.walls.flatMap((l) => [l[1], l[3]])
  // Small plans keep some space around them, so a shed doesn't look like a villa.
  const w = Math.max(700, Math.max(...xs) - Math.min(...xs)) + 60
  const h = Math.max(700, Math.max(...ys) - Math.min(...ys)) + 60
  const x = (Math.max(...xs) + Math.min(...xs) - w) / 2
  const y = (Math.max(...ys) + Math.min(...ys) - h) / 2
  const lines = (list: number[][], stroke: string, f: number) =>
    list.map(([x1, y1, x2, y2, t], i) => <line key={`${stroke}${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={Math.max(12, t * f)} strokeLinecap={f === 1 ? 'square' : 'butt'} />)
  return (
    <svg viewBox={`${x} ${y} ${w} ${h}`} aria-hidden>
      {lines(plan.walls, '#374151', 1)}
      {lines(plan.glass, '#9cc7f2', 0.8)}
    </svg>
  )
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

function Ago({ time }: { time: number }) {
  const minutes = (time - Date.now()) / 60_000
  const text =
    minutes > -1
      ? 'just now'
      : minutes > -60
        ? relative.format(Math.round(minutes), 'minute')
        : minutes > -24 * 60
          ? relative.format(Math.round(minutes / 60), 'hour')
          : minutes > -30 * 24 * 60
            ? relative.format(Math.round(minutes / 60 / 24), 'day')
            : new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return <time dateTime={new Date(time).toISOString()} title={new Date(time).toLocaleString()}>{text}</time>
}

function StorageMeter() {
  // Measured again whenever the list changes.
  useLibrary((s) => s.houses)
  const used = storageUsed()
  return (
    <span className={`houses__meter ${used > 0.8 ? 'is-high' : ''}`} title="Plan images, loaded weather and market prices take the most room">
      {used < 0.01 ? 'Under 1' : Math.round(used * 100)}% of storage used
    </span>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="houses__notice" role="alert">
      <TriangleAlert size={14} />
      <span>{children}</span>
    </div>
  )
}

/** Shown in every dialog that can leave the open house, when it could not be saved. */
export function StorageNotice() {
  const failed = useLibrary((s) => s.status === 'failed')
  const id = useLibrary((s) => s.currentId)
  const download = useLibrary((s) => s.download)
  const name = useStore((s) => s.house.name)
  if (!failed) return null
  return (
    <Notice>
      “{name}” does not fit in this browser's storage. Delete a house you no longer need, or save this one to a file before you open another.
      <button className="btn btn--xs" onClick={() => download(id)}>
        <Download size={12} /> Save to a file
      </button>
    </Notice>
  )
}
