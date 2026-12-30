import { Fragment, useCallback, useRef, useState } from 'react'
import { Sheet } from './Sheet'
import { Icon } from './Icon'
import { RestCard, SetsBlock, type SetsBlockHandle } from './SetsBlock'
import type { ExerciseLookup } from '../hooks'
import type { LogEntry } from '../types'
import { supersetName } from '../planUtils'
import { toast } from '../toast'

interface Props {
  lookup: ExerciseLookup
  entries: LogEntry[]
  /** Prefisso delle etichette (es. «3» per 3A, 3B). */
  label: string
  onClose: () => void
}

/** Compila insieme tutti gli esercizi di una superserie, giro dopo giro. */
export function SupersetEditor({ lookup, entries, label, onClose }: Props) {
  const blocks = useRef<(SetsBlockHandle | null)[]>([])
  const [counts, setCounts] = useState<number[]>(() => entries.map(() => 0))
  const [valid, setValid] = useState<boolean[]>(() => entries.map(() => false))
  const name = supersetName(entries.length)
  const last = entries[entries.length - 1]
  const total = counts.reduce((a, b) => a + b, 0)
  const pending = entries.some((e) => e.pending)

  const setCount = useCallback((i: number, n: number, ok: boolean) => {
    setCounts((cs) => (cs[i] === n ? cs : cs.map((c, j) => (j === i ? n : c))))
    setValid((vs) => (vs[i] === ok ? vs : vs.map((v, j) => (j === i ? ok : v))))
  }, [])
  const countSetters = useRef(entries.map((_, i) => (n: number, ok: boolean) => setCount(i, n, ok)))
  // Si salva quando nessun blocco ha serie a max lasciate vuote e almeno uno ha serie valide.
  const canSave = total > 0 && !blocksMissing(valid, counts)

  async function save() {
    let record: string | undefined
    let saved = 0
    for (const [i, e] of entries.entries()) {
      const r = await blocks.current[i]?.save(e.date)
      if (r?.saved) saved++
      record ??= r?.record
    }
    if (!saved) return
    toast(record ?? `${name} salvata`)
    onClose()
  }

  return (
    <Sheet
      title={name}
      closeLabel="Annulla"
      onClose={onClose}
      footer={
        <button className="btn primary block" disabled={!canSave} onClick={save}>
          <Icon name="check" /> {pending ? 'Conferma' : 'Salva'} {name.toLowerCase()} · {total} serie
        </button>
      }
    >
      <div className="stack">
        <div className="hint">
          Fai una serie di ogni esercizio senza pausa, poi recupera e ripeti il giro. Compila qui le serie man mano: i
          valori in grigio sono quelli {pending ? 'della scheda' : "dell'ultima volta"} e vengono usati se lasci il campo
          vuoto.
        </div>
        {entries.map((e, i) => {
          const ex = lookup.get(e.exerciseId)
          return (
            <Fragment key={e.id ?? i}>
              {i > 0 && (
                <div className="superset-next">
                  <Icon name="chevronDown" /> poi subito
                </div>
              )}
              <div className="card">
                <SetsBlock
                  ref={(h) => {
                    blocks.current[i] = h
                  }}
                  lookup={lookup}
                  entry={e}
                  date={e.date}
                  onCountChange={countSetters.current[i]}
                  header={
                    <div className="row">
                      <span className="superset-badge">
                        {label}
                        {String.fromCharCode(65 + i)}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="entry-name">{ex.name}</div>
                        <div className="small muted">{ex.muscle}</div>
                      </div>
                    </div>
                  }
                />
              </div>
            </Fragment>
          )
        })}
        <RestCard exerciseId={last.exerciseId} planRest={last.rest} title="Recupero dopo il giro" />
      </div>
    </Sheet>
  )
}

/** Un blocco con serie valide ma non salvabile ha una serie a max senza valore. */
function blocksMissing(valid: boolean[], counts: number[]): boolean {
  return valid.some((v, i) => !v && counts[i] > 0)
}
