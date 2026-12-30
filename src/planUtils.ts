import Dexie from 'dexie'
import { db } from './db'
import type { LogEntry, Plan, PlanDay, PlanExercise, PlanSetGroup, SetEntry } from './types'
import { formatDuration, fmtNum, uid } from './utils'

/** Tutti i gruppi di serie di un esercizio della scheda: il principale e gli eventuali successivi. */
export function setGroups(pe: PlanExercise): PlanSetGroup[] {
  const { sets, reps, repsMax, seconds, weight, max } = pe
  return [{ sets, reps, repsMax, seconds, weight, max }, ...(pe.extra ?? [])]
}

function formatGroup(g: PlanSetGroup, measure: PlanExercise['measure']): string {
  const amount = g.max
    ? 'max'
    : measure === 'time'
      ? formatDuration(g.seconds ?? 0)
      : g.repsMax && g.repsMax !== g.reps
        ? `${g.reps ?? '?'}–${g.repsMax}`
        : String(g.reps ?? '?')
  const base = `${g.sets} × ${amount}`
  return g.weight ? `${base} · ${fmtNum(g.weight)} kg` : base
}

export function formatTarget(pe: PlanExercise): string {
  return setGroups(pe)
    .map((g) => formatGroup(g, pe.measure))
    .join(' + ')
}

/** Carico usato nell'ultima sessione confermata di un esercizio (serie più pesante). */
async function lastWeight(exerciseId: string): Promise<number | undefined> {
  const last = await db.logs
    .where('[exerciseId+date]')
    .between([exerciseId, Dexie.minKey], [exerciseId, Dexie.maxKey])
    .reverse()
    .filter((l) => !l.pending)
    .first()
  if (!last) return undefined
  return Math.max(...last.sets.map((s) => s.weight || 0))
}

/** Crea nel diario gli esercizi di un giorno della scheda, da confermare/compilare. */
export async function startPlanDay(day: PlanDay, date: string): Promise<number> {
  const now = Date.now()
  const entries: LogEntry[] = []
  for (const [i, pe] of day.exercises.entries()) {
    const mainWeight = pe.weight ?? (await lastWeight(pe.exerciseId)) ?? 0
    const sets: SetEntry[] = []
    for (const g of setGroups(pe)) {
      const weight = g.weight ?? mainWeight
      const set: SetEntry = g.max
        ? { weight, max: true }
        : pe.measure === 'time'
          ? { seconds: g.seconds ?? 30, weight }
          : { reps: g.reps ?? 10, weight }
      for (let k = 0; k < Math.max(1, g.sets); k++) sets.push({ ...set })
    }
    entries.push({
      date,
      exerciseId: pe.exerciseId,
      measure: pe.measure,
      sets,
      note: pe.note,
      rest: pe.rest,
      // ID nuovo a ogni avvio: superserie di giorni diversi non si mescolano.
      superset: pe.group ? `${pe.group}-${now}` : undefined,
      pending: true,
      createdAt: now + i,
    })
  }
  await db.logs.bulkAdd(entries)
  return entries.length
}

export async function setActivePlan(id: number) {
  await db.transaction('rw', db.plans, async () => {
    await db.plans.toCollection().modify({ active: 0 })
    await db.plans.update(id, { active: 1 })
  })
}

export function sortPlans(plans: Plan[]): Plan[] {
  return [...plans].sort((a, b) => b.active - a.active || b.createdAt - a.createdAt)
}

// ---------- Superserie ----------

/** Blocco di esercizi consecutivi: singolo, oppure superserie se ne contiene più di uno. */
export interface Block {
  group?: string
  indices: number[]
}

/** Raggruppa gli elementi consecutivi con lo stesso gruppo. */
export function blocksOf<T>(items: T[], groupOf: (t: T) => string | undefined): Block[] {
  const out: Block[] = []
  items.forEach((it, i) => {
    const g = groupOf(it)
    const last = out[out.length - 1]
    if (g && last && last.group === g) last.indices.push(i)
    else out.push({ group: g, indices: [i] })
  })
  return out.map((b) => (b.indices.length > 1 ? b : { indices: b.indices }))
}

export function supersetName(size: number): string {
  return size <= 2 ? 'Superserie' : size === 3 ? 'Triserie' : 'Circuito'
}

/** Etichette tipo «1», «2», «3A», «3B» per gli esercizi di un giorno. */
export function blockLabels<T>(items: T[], groupOf: (t: T) => string | undefined): string[] {
  const labels: string[] = []
  blocksOf(items, groupOf).forEach((b, n) => {
    b.indices.forEach((i, k) => {
      labels[i] = b.group ? `${n + 1}${String.fromCharCode(65 + k)}` : String(n + 1)
    })
  })
  return labels
}

/** Toglie il gruppo agli esercizi rimasti soli e separa gruppi omonimi non contigui. */
export function normalizeGroups(exs: PlanExercise[]): PlanExercise[] {
  const res = exs.map((e) => ({ ...e }))
  const seen = new Set<string>()
  for (const b of blocksOf(res, (e) => e.group)) {
    if (!b.group) {
      for (const i of b.indices) delete res[i].group
      continue
    }
    let g = b.group
    if (seen.has(g)) {
      g = uid()
      for (const i of b.indices) res[i].group = g
    }
    seen.add(g)
  }
  return res
}

/** Collega (o scollega) l'esercizio i con il successivo. */
export function toggleLink(exs: PlanExercise[], i: number): PlanExercise[] {
  const a = exs[i]
  const b = exs[i + 1]
  if (!a || !b) return exs
  const res = exs.map((e) => ({ ...e }))
  if (a.group && a.group === b.group) {
    // Scollega: gli esercizi dopo il punto di taglio formano un gruppo a parte.
    const g = uid()
    for (let j = i + 1; j < res.length && exs[j].group === a.group; j++) res[j].group = g
  } else {
    // Collega: il successivo (con tutto il suo eventuale gruppo) entra nel gruppo di a.
    const g = a.group ?? uid()
    res[i].group = g
    const old = b.group
    for (let j = i + 1; j < res.length && (j === i + 1 || (old != null && exs[j].group === old)); j++) res[j].group = g
  }
  return normalizeGroups(res)
}

/**
 * Sposta un esercizio su o giù. Dentro una superserie scambia di posto con l'altro membro;
 * altrimenti sposta l'intero blocco (esercizio singolo o superserie) oltre al blocco vicino.
 */
export function moveItem(exs: PlanExercise[], i: number, dir: -1 | 1): PlanExercise[] {
  const blocks = blocksOf(exs, (e) => e.group)
  const bi = blocks.findIndex((b) => b.indices.includes(i))
  const b = blocks[bi]
  if (!b) return exs
  const j = i + dir
  if (b.group && b.indices.includes(j)) {
    const res = [...exs]
    ;[res[i], res[j]] = [res[j], res[i]]
    return res
  }
  const bj = bi + dir
  if (bj < 0 || bj >= blocks.length) return exs
  const order = blocks.map((x) => x.indices)
  ;[order[bi], order[bj]] = [order[bj], order[bi]]
  return normalizeGroups(order.flat().map((k) => exs[k]))
}

/** Una voce da compilare ha serie a max ancora senza valore: va aperta, non confermata così com'è. */
export function needsInput(l: LogEntry): boolean {
  return l.sets.some((s) => s.max && !(l.measure === 'time' ? s.seconds : s.reps))
}
