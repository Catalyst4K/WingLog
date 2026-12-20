/** The desktop background's current local minute. Plain and the phone have no clock. */

import { createContext } from 'react'

export const BackgroundMinute = createContext<number | null>(null)
