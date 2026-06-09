import { useEffect, useState } from 'react'

const STEPS = [
  'INITIALIZING SUBSYSTEMS…',
  'MOUNTING TELEMETRY BUS…',
  'LINKING WATCHER DAEMON…',
  'SYSTEMS NOMINAL',
]

// Power-on overlay. Steps through the boot lines, greets the operator, then
// removes the `booting` class from <body> so the staggered panel power-on
// animation runs and the console becomes interactive.
export function Boot() {
  const [status, setStatus] = useState(STEPS[0])
  const [hello, setHello] = useState(false)

  useEffect(() => {
    let i = 0
    const iv = setInterval(() => {
      i++
      if (i < STEPS.length) {
        setStatus(STEPS[i])
      } else {
        clearInterval(iv)
        setHello(true)
        window.setTimeout(() => document.body.classList.remove('booting'), 950)
      }
    }, 480)
    return () => clearInterval(iv)
  }, [])

  return (
    <div id="boot">
      <div className="boot-inner">
        <div className="boot-line">RESSNIPER CONTROL SYSTEM v2.6</div>
        <div className="boot-line">(C) GILLER INSTRUMENTS — NEW YORK</div>
        <div className="boot-bar">
          <span />
        </div>
        {hello ? (
          <div className="boot-hello">HELLO, OPERATOR</div>
        ) : (
          <div className="boot-status">{status}</div>
        )}
      </div>
    </div>
  )
}
