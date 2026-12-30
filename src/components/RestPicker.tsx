import { useState } from 'react'
import { formatDuration, parseNum } from '../utils'

interface Props {
  value?: number
  onChange: (seconds: number | undefined) => void
  options: number[]
}

/** Durate rapide più «Altro», con minuti e secondi liberi. */
export function RestPicker({ value, onChange, options }: Props) {
  const [custom, setCustom] = useState(value != null && value > 0 && !options.includes(value))
  const [min, setMin] = useState(value && value >= 60 ? String(Math.floor(value / 60)) : '')
  const [sec, setSec] = useState(value ? String(value % 60) : '')

  function setTime(m: string, s: string) {
    setMin(m)
    setSec(s)
    const total = (parseNum(m) ?? 0) * 60 + (parseNum(s) ?? 0)
    onChange(total > 0 ? Math.round(total) : undefined)
  }

  function openCustom() {
    setCustom(true)
    // Parte dal valore attuale, così basta ritoccarlo.
    if (value) {
      setMin(value >= 60 ? String(Math.floor(value / 60)) : '')
      setSec(String(value % 60))
    }
  }

  const digits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 3)

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="rest-picker">
        <div className="segmented">
          {options.map((r) => (
            <button
              key={r}
              className={!custom && value === r ? 'active' : ''}
              onClick={() => {
                setCustom(false)
                onChange(r)
              }}
            >
              {formatDuration(r)}
            </button>
          ))}
          <button className={custom ? 'active' : ''} onClick={openCustom}>
            Altro
          </button>
        </div>
      </div>
      {custom && (
        <div className="row">
          <div className="time-input" style={{ flex: 1 }}>
            <input
              className="num-input"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Recupero: minuti"
              placeholder="min"
              value={min}
              onChange={(e) => setTime(digits(e.target.value), sec)}
            />
            <span className="sep">:</span>
            <input
              className="num-input"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Recupero: secondi"
              placeholder="sec"
              value={sec}
              onChange={(e) => setTime(min, digits(e.target.value))}
            />
          </div>
          <span className="small muted" style={{ minWidth: 70, textAlign: 'right' }}>
            {value ? `= ${formatDuration(value)}` : 'min : sec'}
          </span>
        </div>
      )}
    </div>
  )
}
