export type Measure = 'reps' | 'time'
export type Kind = 'gym' | 'calisthenics'

export const MUSCLES = [
  'Petto',
  'Dorso',
  'Spalle',
  'Bicipiti',
  'Tricipiti',
  'Avambracci',
  'Quadricipiti',
  'Femorali',
  'Glutei',
  'Polpacci',
  'Addome',
  'Skill',
  'Full body',
  'Cardio',
] as const
export type Muscle = (typeof MUSCLES)[number]

export interface Exercise {
  id: string
  name: string
  muscle: Muscle
  kind: Kind
  measure: Measure
  equipment: string
  /** Creato dall'utente. */
  custom?: boolean
  /** Esercizio standard della libreria modificato dall'utente (stesso ID dell'originale). */
  edited?: boolean
}

/** Una serie: ripetizioni oppure tempo (in secondi), più il carico in kg (0 = corpo libero). */
export interface SetEntry {
  reps?: number
  seconds?: number
  weight: number
  /** Serie a ripetizioni (o tempo) massime, al cedimento. */
  max?: boolean
}

/** Un esercizio svolto in un certo giorno. */
export interface LogEntry {
  id?: number
  date: string // YYYY-MM-DD
  exerciseId: string
  measure: Measure
  sets: SetEntry[]
  note?: string
  /** Recupero previsto dalla scheda, in secondi. */
  rest?: number
  /** Esercizi consecutivi con lo stesso valore formano una superserie (creata dalla scheda). */
  superset?: string
  /** Creato dalla scheda e non ancora confermato: escluso dai progressi. */
  pending?: boolean
  createdAt: number
}

/** Gruppo di serie uguali previsto dalla scheda (es. 3 × 8 · 80 kg, oppure 1 × max · 60 kg). */
export interface PlanSetGroup {
  sets: number
  reps?: number
  repsMax?: number
  seconds?: number
  weight?: number
  /** Ripetizioni (o tempo) massime: niente numero prefissato. */
  max?: boolean
}

export interface PlanExercise extends PlanSetGroup {
  exerciseId: string
  measure: Measure
  /** Gruppi di serie successivi al primo, con valori diversi (es. ultima serie a max con carico ridotto). */
  extra?: PlanSetGroup[]
  rest?: number // secondi
  note?: string
  /** Esercizi consecutivi con lo stesso gruppo formano una superserie (o triserie/circuito). */
  group?: string
}

export interface PlanDay {
  id: string
  name: string
  exercises: PlanExercise[]
}

export interface Plan {
  id?: number
  name: string
  notes?: string
  active: number // 1 = scheda attiva (numero per poterlo indicizzare)
  days: PlanDay[]
  createdAt: number
}
