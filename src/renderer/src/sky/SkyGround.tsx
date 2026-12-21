/** The desktop page frame, with a shared clock for the sky and basemap. */

import { useEffect, useState, type ReactNode } from 'react'
import type { Background } from '@shared/ipc'
import { plainSky, skyAtMinute, skyGradient, type SkyColours } from './sky-colours'
import { BackgroundMinute } from './background-minute'
import { localMinute } from './day-colours'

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
 * Draws the sky and supplies the same clock to the desktop maps.
 *
 * @param props The background mode, theme and desktop pages.
 * @returns The desktop page frame.
 */
export function SkyGround(props: {
  background: Background
  dark: boolean
  children?: ReactNode
}): React.JSX.Element {
  const followsTime = props.background === 'timeOfDay'
  const [minute, setMinute] = useState(() => localMinute(new Date()))
  // Choosing Time of day starts from now, not from the minute WingLog opened, so the first sky drawn is already right.
  const [wasFollowing, setWasFollowing] = useState(followsTime)
  if (wasFollowing !== followsTime) {
    setWasFollowing(followsTime)
    setMinute(localMinute(new Date()))
  }
  useEffect(() => {
    if (!followsTime) return
    const timer = setInterval(() => setMinute(localMinute(new Date())), REFRESH_MS)
    return () => clearInterval(timer)
  }, [followsTime])

  return (
    <main className="relative isolate flex h-screen flex-col">
      <Sky sky={followsTime ? skyAtMinute(minute, props.dark) : plainSky(props.dark)} />
      <BackgroundMinute.Provider value={followsTime ? minute : null}>
        {props.children}
      </BackgroundMinute.Provider>
    </main>
  )
}
