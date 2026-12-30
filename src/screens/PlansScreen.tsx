import { Fragment, useMemo, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Sheet } from '../components/Sheet'
import { Icon } from '../components/Icon'
import { ExercisePicker } from '../components/ExercisePicker'
import { ExerciseForm } from '../components/ExerciseForm'
import { db } from '../db'
import type { ExerciseLookup } from '../hooks'
import type { Exercise, LogEntry, Measure, Plan, PlanDay, PlanExercise, PlanSetGroup } from '../types'
import { formatDateShort, formatDuration, parseNum, summarizeSets, todayISO, uid, fmtNum } from '../utils'
import {
  blockLabels,
  blocksOf,
  formatTarget,
  setGroups as setGroupsOf,
  moveItem,
  normalizeGroups,
  setActivePlan,
  sortPlans,
  startPlanDay,
  supersetName,
  toggleLink,
} from '../planUtils'
import { toast } from '../toast'

interface Props {
  lookup: ExerciseLookup
  onStarted: (date: string) => void
}

const DAY_NAMES = ['Giorno A', 'Giorno B', 'Giorno C', 'Giorno D', 'Giorno E', 'Giorno F', 'Giorno G']

export function PlansScreen({ lookup, onStarted }: Props) {
  const plans = useLiveQuery(() => db.plans.toArray(), [])
  const [openId, setOpenId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)

  const open = plans?.find((p) => p.id === openId)
  if (open) return <PlanDetail plan={open} lookup={lookup} onBack={() => setOpenId(null)} onStarted={onStarted} />

  return (
    <div className="screen">
      <div className="title-row">
        <h1 className="large-title">Schede</h1>
        <button className="btn soft" style={{ minHeight: 38 }} onClick={() => setCreating(true)}>
          <Icon name="plus" /> Nuova
        </button>
      </div>

      {plans && !plans.length && (
        <div className="card empty">
          <strong>Nessuna scheda</strong>
          Crea la tua scheda divisa in giorni (es. A, B, C): potrai consultarla in palestra e caricarla nel diario con un
          tocco.
          <div style={{ marginTop: 14 }}>
            <button className="btn primary" onClick={() => setCreating(true)}>
              Crea la prima scheda
            </button>
          </div>
        </div>
      )}

      <div className="stack">
        {sortPlans(plans ?? []).map((p) => (
          <button key={p.id} className="entry" onClick={() => setOpenId(p.id!)}>
            <div className="row">
              <div className="entry-name" style={{ flex: 1 }}>
                {p.name}
              </div>
              {p.active ? <span className="tag accent">Attiva</span> : null}
              <Icon name="chevronRight" className="chev" />
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>
              {p.days.length} {p.days.length === 1 ? 'giorno' : 'giorni'} ·{' '}
              {p.days.reduce((n, d) => n + d.exercises.length, 0)} esercizi
            </div>
            <div className="entry-sets">
              {p.days.map((d) => (
                <span key={d.id} className="set-pill">
                  {d.name} <small>{d.exercises.length}</small>
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>

      {creating && (
        <NewPlanSheet
          hasPlans={!!plans?.length}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false)
            setOpenId(id)
          }}
        />
      )}
    </div>
  )
}

function NewPlanSheet({
  hasPlans,
  onClose,
  onCreated,
}: {
  hasPlans: boolean
  onClose: () => void
  onCreated: (id: number) => void
}) {
  const [name, setName] = useState('')
  const [days, setDays] = useState(3)

  async function create() {
    const plan: Plan = {
      name: name.trim() || 'La mia scheda',
      active: hasPlans ? 0 : 1,
      days: Array.from({ length: days }, (_, i) => ({ id: uid(), name: DAY_NAMES[i], exercises: [] })),
      createdAt: Date.now(),
    }
    const id = await db.plans.add(plan)
    onCreated(id)
  }

  return (
    <Sheet
      title="Nuova scheda"
      closeLabel="Annulla"
      onClose={onClose}
      footer={
        <button className="btn primary block" onClick={create}>
          Crea scheda
        </button>
      }
    >
      <div className="stack">
        <label className="field">
          <span>Nome</span>
          <input
            className="input"
            placeholder="es. Scheda autunno, Push/Pull/Legs"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        <div className="field">
          <span>Quanti giorni di allenamento?</span>
          <div className="segmented">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <button key={n} className={days === n ? 'active' : ''} onClick={() => setDays(n)}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="hint">Potrai rinominare i giorni (es. «Push», «Gambe») e aggiungerne altri in seguito.</div>
      </div>
    </Sheet>
  )
}

function PlanDetail({
  plan,
  lookup,
  onBack,
  onStarted,
}: {
  plan: Plan
  lookup: ExerciseLookup
  onBack: () => void
  onStarted: (date: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [dayId, setDayId] = useState(plan.days[0]?.id)
  const [picking, setPicking] = useState(false)
  const [editEx, setEditEx] = useState<{ index: number; pe: PlanExercise } | null>(null)
  const [editExercise, setEditExercise] = useState<Exercise | null>(null)

  const day = plan.days.find((d) => d.id === dayId) ?? plan.days[0]

  const ids = useMemo(() => [...new Set(plan.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)))], [plan])
  const lastById = useLiveQuery(async () => {
    const logs = await db.logs.where('exerciseId').anyOf(ids).filter((l) => !l.pending).toArray()
    const m = new Map<string, LogEntry>()
    for (const l of logs) {
      const prev = m.get(l.exerciseId)
      if (!prev || l.date > prev.date || (l.date === prev.date && l.createdAt > prev.createdAt)) m.set(l.exerciseId, l)
    }
    return m
  }, [ids.join('|')])

  const save = (p: Plan) => db.plans.put(p)

  function updateDay(patch: Partial<PlanDay>) {
    if (!day) return
    save({ ...plan, days: plan.days.map((d) => (d.id === day.id ? { ...d, ...patch } : d)) })
  }

  function addDay() {
    const d: PlanDay = { id: uid(), name: DAY_NAMES[plan.days.length] ?? `Giorno ${plan.days.length + 1}`, exercises: [] }
    save({ ...plan, days: [...plan.days, d] })
    setDayId(d.id)
  }

  function deleteDay() {
    if (!day || plan.days.length <= 1) return
    if (!confirm(`Eliminare «${day.name}» dalla scheda?`)) return
    const days = plan.days.filter((d) => d.id !== day.id)
    save({ ...plan, days })
    setDayId(days[0].id)
  }

  function move(i: number, dir: -1 | 1) {
    if (!day) return
    updateDay({ exercises: moveItem(day.exercises, i, dir) })
  }

  function link(i: number) {
    if (!day) return
    updateDay({ exercises: toggleLink(day.exercises, i) })
  }

  const blocks = day ? blocksOf(day.exercises, (e) => e.group) : []
  const labels = day ? blockLabels(day.exercises, (e) => e.group) : []
  const roleOf = (i: number): 'member' | 'last' | undefined => {
    const b = blocks.find((x) => x.indices.includes(i))
    if (!b?.group) return undefined
    return b.indices[b.indices.length - 1] === i ? 'last' : 'member'
  }

  async function duplicate() {
    const { id: _id, ...rest } = plan
    await db.plans.add({
      ...rest,
      name: `${plan.name} (copia)`,
      active: 0,
      createdAt: Date.now(),
      days: plan.days.map((d) => ({ ...d, id: uid() })),
    })
    toast('Scheda duplicata')
  }

  async function remove() {
    if (!confirm(`Eliminare la scheda «${plan.name}»? Gli allenamenti già registrati nel diario restano.`)) return
    await db.plans.delete(plan.id!)
    onBack()
  }

  async function start() {
    if (!day) return
    const date = todayISO()
    const n = await startPlanDay(day, date)
    toast(`${day.name}: ${n === 1 ? '1 esercizio aggiunto' : `${n} esercizi aggiunti`} a oggi`)
    onStarted(date)
  }

  return (
    <div className="screen">
      <div className="title-row" style={{ margin: '0 -4px' }}>
        <button className="link row" style={{ gap: 2 }} onClick={onBack}>
          <Icon name="chevronLeft" className="chev" /> Schede
        </button>
        <button className="link" onClick={() => setEditing(!editing)}>
          {editing ? 'Fine' : 'Modifica'}
        </button>
      </div>

      {editing ? (
        <input
          className="input"
          style={{ fontSize: 24, fontWeight: 800 }}
          value={plan.name}
          onChange={(e) => save({ ...plan, name: e.target.value })}
        />
      ) : (
        <h1 className="large-title">{plan.name}</h1>
      )}

      <div className="row" style={{ margin: '10px 0 4px' }}>
        {plan.active ? (
          <span className="tag accent">Scheda attiva</span>
        ) : (
          <button className="btn soft" style={{ minHeight: 34, fontSize: 14 }} onClick={() => setActivePlan(plan.id!)}>
            Imposta come attiva
          </button>
        )}
      </div>

      {editing ? (
        <textarea
          className="input"
          style={{ marginTop: 10 }}
          placeholder="Note sulla scheda (obiettivo, durata, progressione…)"
          value={plan.notes ?? ''}
          onChange={(e) => save({ ...plan, notes: e.target.value })}
        />
      ) : (
        plan.notes && <p className="muted" style={{ whiteSpace: 'pre-wrap', margin: '10px 2px' }}>{plan.notes}</p>
      )}

      <div className="day-tabs" style={{ marginTop: 16 }}>
        {plan.days.map((d) => (
          <button key={d.id} className={`chip ${d.id === day?.id ? 'active' : ''}`} onClick={() => setDayId(d.id)}>
            {d.name}
          </button>
        ))}
        {editing && (
          <button className="chip" onClick={addDay}>
            + Giorno
          </button>
        )}
      </div>

      {day && (
        <>
          {editing && (
            <div className="row" style={{ marginTop: 12 }}>
              <input
                className="input"
                value={day.name}
                aria-label="Nome del giorno"
                onChange={(e) => updateDay({ name: e.target.value })}
              />
              <button
                className="icon-btn"
                aria-label="Elimina giorno"
                disabled={plan.days.length <= 1}
                style={{ opacity: plan.days.length <= 1 ? 0.3 : 1 }}
                onClick={deleteDay}
              >
                <Icon name="trash" />
              </button>
            </div>
          )}

          <div className="list" style={{ marginTop: 12 }}>
            {blocks.map((b) => {
              const items = b.indices.map((i) => {
                const pe = day.exercises[i]
                const ex = lookup.get(pe.exerciseId)
                const last = lastById?.get(pe.exerciseId)
                const inSuperset = !!b.group
                const linked = i + 1 < day.exercises.length && pe.group != null && day.exercises[i + 1].group === pe.group
                return (
                  <Fragment key={`${pe.exerciseId}-${i}`}>
                    <div className="plan-ex">
                      <div className="idx">{labels[i]}</div>
                      <button style={{ flex: 1, textAlign: 'left', minWidth: 0 }} onClick={() => setEditEx({ index: i, pe })}>
                        <div className="name" style={{ fontWeight: 650 }}>
                          {ex.name}
                        </div>
                        <div className="target">{formatTarget(pe)}</div>
                        <div className="small muted">
                          {[!inSuperset && pe.rest ? `Recupero ${formatDuration(pe.rest)}` : '', pe.note ?? '']
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                        {!editing && last && (
                          <div className="small" style={{ color: 'var(--text-3)', marginTop: 2 }}>
                            Ultima ({formatDateShort(last.date)}): {summarizeSets(last.sets, last.measure)}
                          </div>
                        )}
                      </button>
                      {editing && (
                        <div className="controls">
                          <button className="icon-btn" aria-label="Sposta su" onClick={() => move(i, -1)}>
                            <Icon name="chevronUp" />
                          </button>
                          <button className="icon-btn" aria-label="Sposta giù" onClick={() => move(i, 1)}>
                            <Icon name="chevronDown" />
                          </button>
                        </div>
                      )}
                    </div>
                    {editing && i + 1 < day.exercises.length && (
                      <div className="link-toggle">
                        <button className={linked ? 'on' : ''} onClick={() => link(i)}>
                          <Icon name="link" />
                          {linked ? 'Scollega dalla superserie' : 'Collega in superserie'}
                        </button>
                      </div>
                    )}
                  </Fragment>
                )
              })
              if (!b.group) return <Fragment key={b.indices[0]}>{items}</Fragment>
              const lastPe = day.exercises[b.indices[b.indices.length - 1]]
              return (
                <div key={b.indices[0]} className="plan-superset">
                  <div className="superset-head">
                    <Icon name="link" />
                    <span style={{ flex: 1 }}>
                      {supersetName(b.indices.length)}{' '}
                      <span className="muted">
                        · {b.indices.length} esercizi senza pausa
                        {lastPe.rest ? `, poi recupero ${formatDuration(lastPe.rest)}` : ''}
                      </span>
                    </span>
                  </div>
                  {items}
                </div>
              )
            })}
            {!day.exercises.length && (
              <div className="empty">
                <strong>Giorno vuoto</strong>
                Aggiungi gli esercizi con serie, ripetizioni e carico previsti.
              </div>
            )}
          </div>

          <button className="btn soft block" style={{ marginTop: 12 }} onClick={() => setPicking(true)}>
            <Icon name="plus" /> Aggiungi esercizio
          </button>
          {!editing && day.exercises.length > 0 && (
            <button className="btn primary block" style={{ marginTop: 10 }} onClick={start}>
              <Icon name="play" /> Allenati oggi con «{day.name}»
            </button>
          )}
        </>
      )}

      {editing && (
        <div className="stack" style={{ marginTop: 28 }}>
          <button className="btn block" onClick={duplicate}>
            <Icon name="copy" /> Duplica scheda
          </button>
          <button className="btn danger block" onClick={remove}>
            <Icon name="trash" /> Elimina scheda
          </button>
        </div>
      )}

      {picking && (
        <ExercisePicker
          lookup={lookup}
          title="Aggiungi alla scheda"
          onClose={() => setPicking(false)}
          onPick={(ex) => {
            setPicking(false)
            setEditEx({
              index: -1,
              pe: ex.measure === 'time'
                ? { exerciseId: ex.id, measure: 'time', sets: 3, seconds: 30, rest: 60 }
                : { exerciseId: ex.id, measure: 'reps', sets: 3, reps: 10, rest: 90 },
            })
          }}
        />
      )}
      {editEx && day && (
        <PlanExerciseEditor
          name={lookup.get(editEx.pe.exerciseId).name}
          initial={editEx.pe}
          isNew={editEx.index < 0}
          supersetRole={editEx.index < 0 ? undefined : roleOf(editEx.index)}
          onClose={() => setEditEx(null)}
          onSave={(pe) => {
            const ex = [...day.exercises]
            if (editEx.index < 0) ex.push(pe)
            else ex[editEx.index] = { ...pe, group: day.exercises[editEx.index].group }
            updateDay({ exercises: ex })
            setEditEx(null)
          }}
          onDelete={() => {
            updateDay({ exercises: normalizeGroups(day.exercises.filter((_, j) => j !== editEx.index)) })
            setEditEx(null)
          }}
          onEditExercise={
            editEx.index < 0
              ? undefined
              : () => {
                  setEditEx(null)
                  setEditExercise(lookup.get(editEx.pe.exerciseId))
                }
          }
        />
      )}
      {editExercise && (
        <ExerciseForm
          initial={editExercise}
          lookup={lookup}
          onClose={() => setEditExercise(null)}
          onSaved={() => {
            setEditExercise(null)
            toast('Esercizio aggiornato')
          }}
          onDeleted={() => setEditExercise(null)}
        />
      )}
    </div>
  )
}

const REST_OPTIONS = [45, 60, 90, 120, 180]

interface GroupForm {
  sets: string
  reps: string
  repsMax: string
  min: string
  sec: string
  weight: string
  max: boolean
}

function toGroupForm(g: PlanSetGroup): GroupForm {
  const sec = g.seconds ?? 0
  return {
    sets: String(g.sets),
    reps: g.reps != null ? String(g.reps) : '',
    repsMax: g.repsMax != null ? String(g.repsMax) : '',
    min: sec >= 60 ? String(Math.floor(sec / 60)) : '',
    sec: sec ? String(sec % 60) : '',
    weight: g.weight ? fmtNum(g.weight) : '',
    max: !!g.max,
  }
}

function fromGroupForm(g: GroupForm, measure: Measure, defaultSets: number): PlanSetGroup {
  const seconds = (parseNum(g.min) ?? 0) * 60 + (parseNum(g.sec) ?? 0)
  return {
    sets: Math.max(1, Math.round(parseNum(g.sets) ?? defaultSets)),
    reps: !g.max && measure === 'reps' ? parseNum(g.reps) : undefined,
    repsMax: !g.max && measure === 'reps' ? parseNum(g.repsMax) : undefined,
    seconds: !g.max && measure === 'time' ? seconds || 30 : undefined,
    weight: parseNum(g.weight) || undefined,
    max: g.max || undefined,
  }
}

function PlanExerciseEditor({
  name,
  initial,
  isNew,
  onClose,
  onSave,
  onDelete,
  onEditExercise,
  supersetRole,
}: {
  name: string
  initial: PlanExercise
  isNew: boolean
  /** Posizione nella superserie: «member» = non l'ultimo (niente recupero), «last» = recupero dopo il giro. */
  supersetRole?: 'member' | 'last'
  onClose: () => void
  onSave: (pe: PlanExercise) => void
  onDelete: () => void
  onEditExercise?: () => void
}) {
  const [measure, setMeasure] = useState<Measure>(initial.measure)
  const [groups, setGroups] = useState<GroupForm[]>(() => setGroupsOf(initial).map(toGroupForm))
  const [rest, setRest] = useState(initial.rest != null ? String(initial.rest) : '')
  const [note, setNote] = useState(initial.note ?? '')

  function save() {
    const [main, ...extra] = groups.map((g, i) => fromGroupForm(g, measure, i === 0 ? 3 : 1))
    onSave({
      exerciseId: initial.exerciseId,
      measure,
      ...main,
      extra: extra.length ? extra : undefined,
      rest: parseNum(rest),
      note: note.trim() || undefined,
    })
  }

  const patchGroup = (i: number, patch: Partial<GroupForm>) =>
    setGroups((gs) => gs.map((g, j) => (j === i ? { ...g, ...patch } : g)))
  const digits = (i: number, key: keyof GroupForm) => (e: ChangeEvent<HTMLInputElement>) =>
    patchGroup(i, { [key]: e.target.value.replace(/[^0-9]/g, '') })

  return (
    <Sheet
      title={name}
      closeLabel="Annulla"
      onClose={onClose}
      footer={
        <button className="btn primary block" onClick={save}>
          {isNew ? 'Aggiungi alla scheda' : 'Salva'}
        </button>
      }
    >
      <div className="stack">
        <div className="segmented">
          <button className={measure === 'reps' ? 'active' : ''} onClick={() => setMeasure('reps')}>
            Ripetizioni
          </button>
          <button className={measure === 'time' ? 'active' : ''} onClick={() => setMeasure('time')}>
            Tempo
          </button>
        </div>
        {groups.map((g, i) => (
          <div key={i} className={groups.length > 1 ? 'card stack set-group' : 'stack'}>
            {groups.length > 1 && (
              <div className="row">
                <b style={{ flex: 1 }}>{i === 0 ? 'Prime serie' : 'Poi'}</b>
                {i > 0 && (
                  <button
                    className="icon-btn"
                    aria-label="Rimuovi questo gruppo di serie"
                    onClick={() => setGroups((gs) => gs.filter((_, j) => j !== i))}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </div>
            )}
            <div className="segmented small">
              <button className={!g.max ? 'active' : ''} onClick={() => patchGroup(i, { max: false })}>
                {measure === 'reps' ? 'Ripetizioni fisse' : 'Tempo fisso'}
              </button>
              <button className={g.max ? 'active' : ''} onClick={() => patchGroup(i, { max: true })}>
                Max (cedimento)
              </button>
            </div>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="field" style={{ flex: 1 }}>
                <span>Serie</span>
                <input className="num-input" inputMode="numeric" aria-label="Numero di serie" value={g.sets} onChange={digits(i, 'sets')} />
              </label>
              {g.max ? (
                <div className="field" style={{ flex: 2 }}>
                  <span>{measure === 'reps' ? 'Ripetizioni' : 'Tempo'}</span>
                  <div className="max-pill">{measure === 'reps' ? 'Max: più ripetizioni possibili' : 'Max: più a lungo possibile'}</div>
                </div>
              ) : measure === 'reps' ? (
                <>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Ripetizioni</span>
                    <input className="num-input" inputMode="numeric" value={g.reps} onChange={digits(i, 'reps')} />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span>fino a (facolt.)</span>
                    <input className="num-input" inputMode="numeric" placeholder="–" value={g.repsMax} onChange={digits(i, 'repsMax')} />
                  </label>
                </>
              ) : (
                <label className="field" style={{ flex: 2 }}>
                  <span>Tempo (min : sec)</span>
                  <div className="time-input">
                    <input className="num-input" inputMode="numeric" placeholder="0" value={g.min} onChange={digits(i, 'min')} />
                    <span className="sep">:</span>
                    <input className="num-input" inputMode="numeric" placeholder="00" value={g.sec} onChange={digits(i, 'sec')} />
                  </div>
                </label>
              )}
            </div>
            <label className="field">
              <span>
                {i === 0
                  ? "Carico in kg (vuoto = usa quello dell'ultima volta / corpo libero)"
                  : 'Carico in kg (vuoto = come le prime serie)'}
              </span>
              <input
                className="num-input"
                inputMode="decimal"
                placeholder="–"
                value={g.weight}
                onChange={(e) => patchGroup(i, { weight: e.target.value.replace(/[^0-9.,]/g, '') })}
              />
            </label>
          </div>
        ))}
        <button
          className="btn soft block"
          onClick={() => setGroups((gs) => [...gs, { sets: '1', reps: '', repsMax: '', min: '', sec: '', weight: '', max: true }])}
        >
          <Icon name="plus" /> Aggiungi serie con valori diversi
        </button>
        {groups.length === 1 && (
          <div className="hint" style={{ marginTop: -6 }}>
            Es. 3 × 8 con 80 kg e poi un'ultima serie a ripetizioni massime con carico ridotto.
          </div>
        )}
        {supersetRole === 'member' ? (
          <div className="hint">
            Questo esercizio è in superserie: dopo ogni serie passi subito al successivo, senza recupero. Il recupero si
            imposta sull'ultimo esercizio del gruppo e vale per l'intero giro.
          </div>
        ) : (
          <div className="field">
            <span>{supersetRole === 'last' ? 'Recupero dopo il giro della superserie' : 'Recupero tra le serie'}</span>
            <div className="segmented">
              {REST_OPTIONS.map((r) => (
                <button key={r} className={rest === String(r) ? 'active' : ''} onClick={() => setRest(String(r))}>
                  {formatDuration(r)}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="field">
          <span>Note</span>
          <input
            className="input"
            placeholder="es. tempo 3-1-1, presa larga, cedimento all'ultima"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {onEditExercise && (
          <button className="btn block" onClick={onEditExercise}>
            <Icon name="edit" /> Modifica esercizio (nome, muscolo…)
          </button>
        )}
        {!isNew && (
          <button className="btn danger block" onClick={onDelete}>
            <Icon name="trash" /> Rimuovi dalla scheda
          </button>
        )}
      </div>
    </Sheet>
  )
}
