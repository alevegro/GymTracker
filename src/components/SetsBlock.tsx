import { Fragment, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { Icon } from './Icon'
import { db } from '../db'
import type { ExerciseLookup } from '../hooks'
import type { LogEntry, Measure, SetEntry } from '../types'
import { entryStats, fmtNum, formatDateShort, formatDuration, parseNum, summarizeSets } from '../utils'
import { preferredRest, savePreferredRest, startRest } from '../restTimer'

interface Row {
  reps: string
  min: string
  sec: string
  weight: string
  max?: boolean
}

const emptyRow = (s?: SetEntry): Row => ({ reps: '', min: '', sec: '', weight: '', max: s?.max })

function toRow(s: SetEntry): Row {
  const sec = s.seconds ?? 0
  return {
    reps: s.reps != null ? String(s.reps) : '',
    min: sec >= 60 ? String(Math.floor(sec / 60)) : '',
    sec: sec ? String(sec % 60) : '',
    weight: s.weight ? fmtNum(s.weight) : '',
    max: s.max,
  }
}

export interface SetsBlockHandle {
  /** Salva la voce nel diario. Restituisce false se non c'è nessuna serie valida. */
  save(date: string): Promise<{ saved: boolean; record?: string }>
}

interface Props {
  lookup: ExerciseLookup
  entry: LogEntry
  date: string
  /** Intestazione mostrata sopra al blocco (usata nelle superserie). */
  header?: ReactNode
  /** Serie valide e se il blocco si può salvare (false se manca il valore di una serie a max). */
  onCountChange?: (n: number, ok: boolean) => void
  ref?: Ref<SetsBlockHandle>
}

/** Serie di un esercizio: storico, record, tabella delle serie e note. */
export function SetsBlock({ lookup, entry, date, header, onCountChange, ref }: Props) {
  const ex = lookup.get(entry.exerciseId)
  const isNew = entry.id == null
  const [measure, setMeasure] = useState<Measure>(entry.measure)
  const [note, setNote] = useState(entry.note ?? '')
  const [rows, setRows] = useState<Row[]>(() =>
    entry.pending || isNew
      ? (entry.sets.length ? entry.sets : [{ weight: 0 }, { weight: 0 }, { weight: 0 }]).map((s) => emptyRow(s))
      : entry.sets.map(toRow),
  )
  const touched = useRef(!isNew && !entry.pending)

  // Tutte le sessioni precedenti di questo esercizio (escluse quelle da confermare).
  const history = useLiveQuery(
    () =>
      db.logs
        .where('[exerciseId+date]')
        .between([entry.exerciseId, Dexie.minKey], [entry.exerciseId, Dexie.maxKey])
        .filter((l) => l.id !== entry.id && !l.pending)
        .toArray(),
    [entry.exerciseId, entry.id],
  )

  const last = useMemo(() => {
    const prev = (history ?? []).filter((l) => l.date <= date)
    prev.sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1))
    return prev[prev.length - 1]
  }, [history, date])

  const record = useMemo(() => {
    const r = { maxWeight: 0, best1RM: 0, maxReps: 0, maxSeconds: 0 }
    for (const l of history ?? []) {
      const s = entryStats(l)
      r.maxWeight = Math.max(r.maxWeight, s.maxWeight)
      r.best1RM = Math.max(r.best1RM, s.best1RM)
      r.maxReps = Math.max(r.maxReps, s.maxReps)
      r.maxSeconds = Math.max(r.maxSeconds, s.maxSeconds)
    }
    return r
  }, [history])

  // Valori suggeriti (in grigio): i target della scheda o l'ultima sessione.
  const placeholders: SetEntry[] = entry.pending
    ? entry.sets
    : isNew && last && last.measure === measure
      ? last.sets
      : []

  // Per un nuovo inserimento, adegua il numero di serie a quelle dell'ultima volta.
  useEffect(() => {
    if (!touched.current && isNew && last && last.measure === measure && last.sets.length) {
      setRows(last.sets.map((s) => emptyRow(s)))
    }
  }, [last, isNew, measure])

  const ph = (i: number): SetEntry | undefined => placeholders[i] ?? placeholders[placeholders.length - 1]

  function update(i: number, patch: Partial<Row>) {
    touched.current = true
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }

  function addSet() {
    touched.current = true
    setRows((rs) => [...rs, rs.length ? { ...rs[rs.length - 1] } : emptyRow()])
  }

  function removeSet(i: number) {
    touched.current = true
    setRows((rs) => rs.filter((_, j) => j !== i))
  }

  function copyLast() {
    if (!last) return
    touched.current = true
    setMeasure(last.measure)
    setRows(last.sets.map(toRow))
  }

  /** Serie da salvare, più quante serie a max sono ancora senza valore. */
  function resolve(): { sets: SetEntry[]; missing: number } {
    const out: SetEntry[] = []
    let missing = 0
    rows.forEach((r, i) => {
      const p = ph(i)
      const weight = parseNum(r.weight) ?? p?.weight ?? 0
      // Nelle serie a max il valore va inserito: non si usa quello suggerito.
      const fallback = r.max ? undefined : p
      const flag = r.max ? { max: true } : {}
      if (measure === 'reps') {
        const reps = parseNum(r.reps) ?? fallback?.reps
        if (reps && reps > 0) out.push({ reps: Math.round(reps), weight, ...flag })
        else if (r.max) missing++
      } else {
        const m = parseNum(r.min)
        const s = parseNum(r.sec)
        const seconds = m == null && s == null ? fallback?.seconds : (m ?? 0) * 60 + (s ?? 0)
        if (seconds && seconds > 0) out.push({ seconds: Math.round(seconds), weight, ...flag })
        else if (r.max) missing++
      }
    })
    return { sets: out, missing }
  }

  const resolved = resolve()

  useEffect(() => {
    onCountChange?.(resolved.sets.length, resolved.missing === 0 && resolved.sets.length > 0)
  }, [resolved.sets.length, resolved.missing, onCountChange])

  useImperativeHandle(ref, () => ({
    async save(saveDate: string) {
      const { sets, missing } = resolve()
      if (!sets.length || missing) return { saved: false }
      const data: LogEntry = {
        date: saveDate,
        exerciseId: entry.exerciseId,
        measure,
        sets,
        note: note.trim() || undefined,
        rest: entry.rest,
        superset: entry.superset,
        createdAt: entry.createdAt || Date.now(),
      }
      if (isNew) await db.logs.add(data)
      else await db.logs.put({ ...data, id: entry.id })

      let msg: string | undefined
      if ((history?.length ?? 0) > 0) {
        const s = entryStats(data)
        if (s.maxWeight > record.maxWeight && s.maxWeight > 0) msg = `🏆 Nuovo record di carico: ${fmtNum(s.maxWeight)} kg`
        else if (measure === 'reps' && s.maxWeight === 0 && s.maxReps > record.maxReps) msg = `🏆 Nuovo record: ${s.maxReps} ripetizioni`
        else if (measure === 'time' && s.maxSeconds > record.maxSeconds) msg = `🏆 Nuovo record: ${formatDuration(s.maxSeconds)}`
        if (msg && header) msg = `${msg} (${ex.name})`
      }
      return { saved: true, record: msg }
    },
  }))

  const hasRecord = record.maxWeight > 0 || record.maxReps > 0 || record.maxSeconds > 0

  return (
    <div className="stack">
      {header}
      {last && (
        <div className="prev-box">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small muted">Ultima volta · {formatDateShort(last.date, true)}</div>
            <div style={{ fontWeight: 650 }}>{summarizeSets(last.sets, last.measure)}</div>
          </div>
          <button className="btn soft" style={{ minHeight: 38, padding: '0 12px' }} onClick={copyLast}>
            <Icon name="copy" /> Copia
          </button>
        </div>
      )}
      {hasRecord && (
        <div className="small muted row" style={{ gap: 6 }}>
          <Icon name="trophy" className="chev" />
          Record:{' '}
          {[
            record.maxWeight > 0 && `${fmtNum(record.maxWeight)} kg`,
            record.best1RM > 0 && `1RM stimato ${fmtNum(Math.round(record.best1RM))} kg`,
            measure === 'reps' && record.maxReps > 0 && `${record.maxReps} rip.`,
            measure === 'time' && record.maxSeconds > 0 && formatDuration(record.maxSeconds),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}

      <div className="segmented">
        <button className={measure === 'reps' ? 'active' : ''} onClick={() => setMeasure('reps')}>
          Ripetizioni
        </button>
        <button className={measure === 'time' ? 'active' : ''} onClick={() => setMeasure('time')}>
          Tempo
        </button>
      </div>

      <div className={`sets-table ${measure === 'time' ? 'time' : ''}`}>
        <div className="th">#</div>
        <div className="th">{measure === 'reps' ? 'Ripetizioni' : 'Tempo (min : sec)'}</div>
        <div className="th">Carico kg</div>
        <div />
        {rows.map((r, i) => {
          const p = ph(i)
          const pSec = p?.seconds ?? 0
          return (
            <Fragment key={i}>
              <div className="set-num">{i + 1}</div>
              {measure === 'reps' ? (
                <input
                  className={`num-input ${r.max ? 'max-set' : ''}`}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  aria-label={`${ex.name}: ripetizioni serie ${i + 1}${r.max ? ' (max)' : ''}`}
                  placeholder={r.max ? 'max' : p?.reps != null ? String(p.reps) : '–'}
                  value={r.reps}
                  onChange={(e) => update(i, { reps: e.target.value.replace(/[^0-9]/g, '') })}
                />
              ) : (
                <div className="time-input">
                  <input
                    className={`num-input ${r.max ? 'max-set' : ''}`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    aria-label={`${ex.name}: minuti serie ${i + 1}`}
                    placeholder={r.max ? '–' : pSec ? String(Math.floor(pSec / 60)) : '0'}
                    value={r.min}
                    onChange={(e) => update(i, { min: e.target.value.replace(/[^0-9]/g, '') })}
                  />
                  <span className="sep">:</span>
                  <input
                    className={`num-input ${r.max ? 'max-set' : ''}`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    aria-label={`${ex.name}: secondi serie ${i + 1}`}
                    placeholder={r.max ? 'max' : pSec ? String(pSec % 60).padStart(2, '0') : '00'}
                    value={r.sec}
                    onChange={(e) => update(i, { sec: e.target.value.replace(/[^0-9]/g, '') })}
                  />
                </div>
              )}
              <input
                className="num-input"
                inputMode="decimal"
                aria-label={`${ex.name}: carico serie ${i + 1}`}
                placeholder={p?.weight ? fmtNum(p.weight) : '0'}
                value={r.weight}
                onChange={(e) => update(i, { weight: e.target.value.replace(/[^0-9.,-]/g, '') })}
              />
              <button
                className="icon-btn"
                aria-label={`Elimina serie ${i + 1}`}
                disabled={rows.length <= 1}
                style={{ opacity: rows.length <= 1 ? 0.3 : 1 }}
                onClick={() => removeSet(i)}
              >
                <Icon name="close" />
              </button>
            </Fragment>
          )
        })}
      </div>

      <button className="btn block" onClick={addSet}>
        <Icon name="plus" /> Aggiungi serie
      </button>

      {resolved.missing > 0 && (
        <div className="hint warn">
          {measure === 'reps'
            ? 'Scrivi quante ripetizioni hai fatto nella serie a max'
            : 'Scrivi quanto hai tenuto nella serie a max'}{' '}
          (o eliminala con ✕).
        </div>
      )}

      {!header &&
        (placeholders.length > 0 ? (
          <div className="hint">
            I valori in grigio sono {entry.pending ? 'quelli della scheda' : "quelli dell'ultima volta"}: se lasci un campo
            vuoto viene usato quel valore. Carico 0 = corpo libero.
          </div>
        ) : (
          <div className="hint">Carico 0 (o vuoto) = corpo libero. Per la zavorra indica i kg aggiunti.</div>
        ))}

      <label className="field">
        <span>Note{header ? ` · ${ex.name}` : ''}</span>
        <textarea
          className="input"
          style={header ? { minHeight: 48 } : undefined}
          placeholder="Sensazioni, RPE, tempo di recupero…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
    </div>
  )
}

const REST_OPTIONS = [30, 60, 90, 120, 180]

/** Scelta della durata e avvio del cronometro di recupero. */
export function RestCard({ exerciseId, planRest, title = 'Recupero' }: { exerciseId: string; planRest?: number; title?: string }) {
  const [rest, setRest] = useState(() => planRest ?? preferredRest(exerciseId) ?? 90)
  return (
    <div className="card stack">
      <div className="row">
        <Icon name="timer" className="chev" />
        <b style={{ flex: 1 }}>{title}</b>
        {planRest != null && <span className="small muted">da scheda: {formatDuration(planRest)}</span>}
      </div>
      <div className="rest-picker">
        <div className="segmented">
          {(REST_OPTIONS.includes(rest) ? REST_OPTIONS : [...REST_OPTIONS, rest].sort((a, b) => a - b)).map((r) => (
            <button key={r} className={rest === r ? 'active' : ''} onClick={() => setRest(r)}>
              {formatDuration(r)}
            </button>
          ))}
        </div>
      </div>
      <button
        className="btn primary block"
        onClick={() => {
          savePreferredRest(exerciseId, rest)
          startRest(rest)
        }}
      >
        <Icon name="play" /> Avvia recupero {formatDuration(rest)}
      </button>
    </div>
  )
}
