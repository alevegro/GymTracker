import { useCallback, useRef, useState } from 'react'
import { Sheet } from './Sheet'
import { Icon } from './Icon'
import { RestCard, SetsBlock, type SetsBlockHandle } from './SetsBlock'
import { db } from '../db'
import type { ExerciseLookup } from '../hooks'
import type { LogEntry } from '../types'
import { toast } from '../toast'

interface Props {
  lookup: ExerciseLookup
  entry: LogEntry
  onClose: () => void
}

export function LogEditor({ lookup, entry, onClose }: Props) {
  const ex = lookup.get(entry.exerciseId)
  const isNew = entry.id == null
  const [date, setDate] = useState(entry.date)
  const [count, setCount] = useState(0)
  const [ok, setOk] = useState(false)
  const block = useRef<SetsBlockHandle>(null)

  const onCount = useCallback((n: number, valid: boolean) => {
    setCount(n)
    setOk(valid)
  }, [])

  async function save() {
    const r = await block.current?.save(date)
    if (!r?.saved) return
    toast(r.record ?? 'Salvato')
    onClose()
  }

  async function remove() {
    if (entry.id == null) return
    if (!confirm(`Eliminare ${ex.name} da questo giorno?`)) return
    await db.logs.delete(entry.id)
    toast('Eliminato')
    onClose()
  }

  return (
    <Sheet
      title={ex.name}
      closeLabel="Annulla"
      onClose={onClose}
      footer={
        <button className="btn primary block" disabled={!ok} onClick={save}>
          <Icon name="check" /> {entry.pending ? 'Conferma' : 'Salva'}
          {count > 0 && ` · ${count} serie`}
        </button>
      }
    >
      <div className="stack">
        <div className="row">
          <span className="tag">{ex.muscle}</span>
          <span className="tag">{ex.kind === 'gym' ? 'Palestra' : 'Corpo libero'}</span>
          <span className="spacer" />
          <input
            type="date"
            className="input"
            style={{ width: 'auto', minHeight: 36, padding: '4px 10px', fontSize: 15 }}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
        </div>

        <SetsBlock ref={block} lookup={lookup} entry={entry} date={date} onCountChange={onCount} />

        <RestCard exerciseId={entry.exerciseId} planRest={entry.rest} />

        {!isNew && (
          <button className="btn danger block" onClick={remove}>
            <Icon name="trash" /> Elimina dal giorno
          </button>
        )}
      </div>
    </Sheet>
  )
}
