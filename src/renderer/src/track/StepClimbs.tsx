/** The route profile's step climbs (v2-polish step 5): an arrow on the chart where each starts, and its fix and planned level above. */

import { ArrowUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AltitudeUnit } from '@shared/ipc'
import type { StepClimb } from '@shared/route-profile'
import { formatAltitude } from '../units'
import { labelsOverlap, placeStepLabels } from './step-labels'

/** A step climb and where its arrow goes on the chart, as shares (0 to 1) of the chart's width and height. */
export interface PlacedStep {
  step: StepClimb
  atX: number
  atY: number
}

/**
 * Follows an element's width.
 *
 * @param unmeasured The width to assume until it is measured, and where there is no ResizeObserver.
 * @returns The element's ref callback and its width in px.
 */
function useWidth(unmeasured: number): [(element: HTMLElement | null) => void, number] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setWidth(element.offsetWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width || unmeasured]
}

/**
 * The row of labels and the chart the arrows sit on. A label reads "DAGGA ↑ 37,000 ft": the last fix flown level and the plan's next
 * level (never an ATC clearance); the level alone for an unnamed fix. A label with no room is shown while its arrow is pointed at,
 * focused or tapped, over whatever it would cover.
 *
 * @param props The steps in route order, the altitude unit, the chart's width to assume until measured, and the chart.
 * @returns The element.
 */
export function StepClimbs(props: {
  steps: PlacedStep[]
  altitudeUnit: AltitudeUnit
  unmeasuredPx: number
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const [rowRef, rowPx] = useWidth(props.unmeasuredPx)
  const [revealed, setRevealed] = useState<number | null>(null)
  const labels = props.steps.map(({ step, atX }) => ({
    text: [step.ident, '↑', formatAltitude(step.toFt, props.altitudeUnit)].filter(Boolean).join(' '),
    at: atX
  }))
  const places = placeStepLabels(labels, rowPx)
  const shown = places[props.steps.findIndex(({ step }) => step.atNm === revealed)]
  return (
    <>
      {props.steps.length > 0 && (
        <div
          ref={rowRef}
          aria-hidden="true"
          className="relative -mt-1.5 h-4 font-mono text-[11px] text-foreground"
        >
          {props.steps.map(({ step }, index) => {
            const place = places[index]
            const label = labels[index]
            if (!place || !label) return null
            const visible =
              step.atNm === revealed || (place.inline && !(shown && labelsOverlap(place, shown)))
            return visible ? (
              <span
                key={step.atNm}
                data-testid="route-profile-step-label"
                className="absolute top-0 leading-4 whitespace-nowrap"
                style={{ left: place.leftPx }}
              >
                {label.text}
              </span>
            ) : null
          })}
        </div>
      )}
      <div className="relative">
        {props.children}
        {props.steps.map(({ step, atX, atY }) => {
          const altitude = formatAltitude(step.toFt, props.altitudeUnit)
          return (
            // An HTML arrow over the chart: the chart is stretched to its width, which would squash a drawn one.
            <button
              key={step.atNm}
              type="button"
              aria-label={
                step.ident
                  ? t('trackView.profile.stepClimbAt', { fix: step.ident, altitude })
                  : t('trackView.profile.stepClimb', { altitude })
              }
              data-testid="route-profile-step"
              className="absolute -translate-x-1/2 -translate-y-full cursor-default rounded-sm border-0 bg-transparent p-0.5 text-plan after:absolute after:-inset-1"
              style={{ left: `${atX * 100}%`, top: `${atY * 100}%` }}
              onMouseEnter={() => setRevealed(step.atNm)}
              onMouseLeave={() => setRevealed(null)}
              onFocus={() => setRevealed(step.atNm)}
              onBlur={() => setRevealed(null)}
              onClick={() => setRevealed(step.atNm)}
            >
              <ArrowUp aria-hidden="true" strokeWidth={2.5} className="block size-3" />
            </button>
          )
        })}
      </div>
    </>
  )
}
