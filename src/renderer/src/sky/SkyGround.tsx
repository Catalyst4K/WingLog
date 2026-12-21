/** The sky behind every page (docs glass-shell.md, step 2). */

import { useEffect, useState } from 'react'
import type { Background } from '@shared/ipc'
import { plainSky, skyColours, skyGradient, type SkyColours } from './sky-colours'

/** How often the time-of-day sky is worked out again. The sky moves over hours, so once a minute is smooth and costs nothing. */
const REFRESH_MS = 60_000

/**
 * The sky as a gradient, taking no clicks and hidden from assistive technology: it is decoration.
 *
 * @param props The sky's colours.
 * @returns The element.
 */
function Sky(props: { sky: SkyColours }): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      data-testid="sky-ground"
      className="pointer-events-none absolute inset-0 -z-10"
      style={{ background: skyGradient(props.sky) }}
    />
  )
}

/**
 * The sky that follows this computer's clock. It reads the time when it appears (so choosing Time of day again starts from now) and
 * once a minute after that.
 *
 * @param props Whether the dark theme is on.
 * @returns The element.
 */
function TimeOfDaySky(props: { dark: boolean }): React.JSX.Element {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return <Sky sky={skyColours(now, props.dark)} />
}

/**
 * The gradient that sits behind the header and every panel. Time of day follows this computer's clock, never the sim's; Plain holds the
 * 08:00 sky in light and the 22:00 sky in dark and never moves, so it has no timer.
 *
 * @param props What is under the page, and whether the dark theme is on.
 * @returns The element.
 */
export function SkyGround(props: { background: Background; dark: boolean }): React.JSX.Element {
  return props.background === 'timeOfDay' ? (
    <TimeOfDaySky dark={props.dark} />
  ) : (
    <Sky sky={plainSky(props.dark)} />
  )
}
