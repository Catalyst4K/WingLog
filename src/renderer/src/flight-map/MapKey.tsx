/** The map key: what the lines and fix symbols on the map mean. Closed to a small button by default; the choice is remembered. */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { uiMemory } from '../ui-memory'

/**
 * A 28 by 12 sample of a line, drawn with the theme's colours (the classes set the stroke through `currentColor`).
 *
 * @param props The line's colour class, width, dashes and whether it has a dark edge.
 * @returns The element.
 */
function LineSample(props: {
  className: string
  width: number
  dash?: string
  edge?: boolean
}): React.JSX.Element {
  return (
    <svg width="28" height="12" viewBox="0 0 28 12" aria-hidden="true" className={props.className}>
      {props.edge && (
        <line x1="1" y1="6" x2="27" y2="6" stroke="var(--foreground)" strokeWidth="6" opacity="0.7" />
      )}
      <line
        x1="1"
        y1="6"
        x2="27"
        y2="6"
        stroke="currentColor"
        strokeWidth={props.width}
        strokeDasharray={props.dash}
      />
    </svg>
  )
}

/**
 * A sample of an ATC area or an airport marker, drawn as the map draws it: a centre is an outline with a tint, an approach area the
 * same with a lighter one, a tower's zone a dashed ring, an airport a small ring.
 *
 * @param props Which one.
 * @returns The element.
 */
function AtcSample(props: { shape: 'centre' | 'approach' | 'tower' | 'airport' }): React.JSX.Element {
  return (
    <svg
      width="28"
      height="14"
      viewBox="0 0 28 14"
      aria-hidden="true"
      className="text-[#2a62a3] dark:text-[#7fb0e8]"
    >
      {props.shape === 'airport' ? (
        <circle cx="14" cy="7" r="4.5" fill="var(--popover)" stroke="currentColor" strokeWidth="1.5" />
      ) : props.shape === 'tower' ? (
        <circle
          cx="14"
          cy="7"
          r="5.6"
          fill="currentColor"
          fillOpacity={0.05}
          stroke="currentColor"
          strokeWidth="1.4"
          strokeDasharray="3 2"
        />
      ) : (
        <rect
          x="2"
          y="2"
          width="24"
          height="10"
          rx="2"
          fill="currentColor"
          fillOpacity={props.shape === 'centre' ? 0.28 : 0.08}
          stroke="currentColor"
          strokeWidth="1.2"
          strokeDasharray={props.shape === 'approach' ? '3 2' : undefined}
        />
      )}
    </svg>
  )
}

/**
 * A hollow fix symbol, drawn as the map draws it.
 *
 * @param props Which symbol.
 * @returns The element.
 */
function FixSample(props: { shape: 'enroute' | 'procedure' | 'approach' }): React.JSX.Element {
  const triangle = (size: number): string => `${size / 2},1.4 ${size - 1.4},${size - 1.4} 1.4,${size - 1.4}`
  const hexagon = (cx: number, cy: number, radius: number): string =>
    Array.from({ length: 6 }, (_, corner) => {
      const angle = -Math.PI / 2 + (corner * Math.PI) / 3
      return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`
    }).join(' ')
  return (
    <svg width="28" height="14" viewBox="0 0 28 14" aria-hidden="true" className="text-muted-foreground">
      {props.shape === 'enroute' && (
        <circle cx="14" cy="7" r="3.3" fill="currentColor" stroke="currentColor" strokeWidth="1" />
      )}
      {props.shape === 'procedure' && (
        <polygon
          points={hexagon(14, 7, 5.2)}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="1"
          strokeLinejoin="round"
        />
      )}
      {props.shape === 'approach' && (
        <g transform="translate(8 1)">
          <polygon
            points={triangle(12)}
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </g>
      )}
    </svg>
  )
}

/**
 * The key's list: the lines and fix symbols, with a Hide button.
 *
 * @param props The class that places it, and the Hide handler.
 * @returns The element.
 */
function KeyPanel(props: { className: string; onHide: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const row = (sample: React.JSX.Element, label: string): React.JSX.Element => (
    <li className="flex items-center gap-2">
      {sample}
      <span>{label}</span>
    </li>
  )
  return (
    <section aria-label={t('flightMap.key.title')} className={props.className}>
      <div className="mb-1.5 flex items-center justify-between">
        <h2 className="text-sm font-medium">{t('flightMap.key.title')}</h2>
        <Button variant="ghost" size="xs" onClick={props.onHide}>
          {t('flightMap.key.hide')}
        </Button>
      </div>
      <ul className="flex flex-col gap-1.5">
        {row(<LineSample className="text-foreground" width={3} />, t('flightMap.key.flown'))}
        {row(<LineSample className="text-plan" width={1.5} dash="6 4" />, t('flightMap.key.plan'))}
        {row(<LineSample className="text-[#f2c200]" width={3.5} edge />, t('flightMap.key.taxiRoute'))}
        {row(<AtcSample shape="centre" />, t('flightMap.key.atcCentre'))}
        {row(<AtcSample shape="approach" />, t('flightMap.key.atcApproach'))}
        {row(<AtcSample shape="tower" />, t('flightMap.key.atcTower'))}
        {row(<AtcSample shape="airport" />, t('flightMap.key.atcAirport'))}
        {row(<FixSample shape="enroute" />, t('flightMap.key.fixEnroute'))}
        {row(<FixSample shape="procedure" />, t('flightMap.key.fixProcedure'))}
        {row(<FixSample shape="approach" />, t('flightMap.key.fixApproach'))}
      </ul>
    </section>
  )
}

/**
 * The key, closed by default (winglog-backend docs/plans/v2-design.md, "The map"); once opened or hidden the choice is remembered with
 * the other map settings. On the PC (`inCluster`) a Key button in the map's bottom-right buttons, with the list opening above them
 * (board 09); on the phone a Key button at the map's top left that the list replaces.
 *
 * @param props Whether it sits in the PC's bottom-right cluster, or heads the map's button column (a Logbook flight).
 * @returns The element.
 */
export function MapKey(props: { inCluster?: boolean; inColumn?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(uiMemory().mapKeyOpen)
  const choose = (next: boolean): void => {
    uiMemory().mapKeyOpen = next
    setOpen(next)
  }
  if (props.inColumn) {
    // A Logbook flight's map, whose bottom the sheet covers: Key heads the buttons' column, its list opening to the left (board 14).
    return (
      <>
        {open && (
          <KeyPanel
            className="glass-solid absolute top-0 right-full mr-2 w-60 rounded-[10px] p-2.5 text-xs text-popover-foreground"
            onHide={() => choose(false)}
          />
        )}
        <Button
          variant="ghost"
          className="h-9 px-1.5 text-xs font-semibold hover:bg-foreground/10"
          aria-expanded={open}
          onClick={() => choose(!open)}
        >
          {t('flightMap.key.show')}
        </Button>
      </>
    )
  }
  if (props.inCluster) {
    return (
      <>
        {open && (
          <KeyPanel
            className="glass-solid absolute right-0 bottom-full mb-2 w-60 rounded-[10px] p-2.5 text-xs text-popover-foreground"
            onHide={() => choose(false)}
          />
        )}
        <Button
          variant="ghost"
          className="glass-panel h-10 px-4 font-semibold"
          aria-expanded={open}
          onClick={() => choose(!open)}
        >
          {t('flightMap.key.show')}
        </Button>
      </>
    )
  }
  if (!open) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="absolute top-3 left-3 bg-popover/90 backdrop-blur-sm"
        onClick={() => choose(true)}
      >
        {t('flightMap.key.show')}
      </Button>
    )
  }
  return (
    <KeyPanel
      className="absolute top-3 left-3 w-56 rounded-md border border-border bg-popover/95 p-2.5 text-xs text-popover-foreground shadow-sm backdrop-blur-sm"
      onHide={() => choose(false)}
    />
  )
}
