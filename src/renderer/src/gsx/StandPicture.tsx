/** Ground services apron, drawn from cached stand geometry and live sim and GSX state. */
import { useEffect, useState } from 'react'
import type { GsxRemoteServiceStatus, NavdataStand } from '@shared/ipc'
import { buildStandPicture, type StandPicture as Geometry } from '@shared/stand-picture'
import { nearestStand } from '@shared/stands'
import { winglogApi } from '../data/winglog-api'
import { useLiveClient, useLiveTopic } from '../live/LiveClient'
import { serviceLight } from '../gsx-remote-format'
import { ServiceLight } from '../GsxServices'

type Service = GsxRemoteServiceStatus
const pins: Record<string, [number, number]> = {
  Boarding: [-1, -12],
  Deboarding: [-1, -12],
  Catering: [1, -14],
  Refueling: [1, 2],
  Departure: [-1, 19],
  GPU: [1, -21],
  OperateStairs: [-1, 10],
  Lavatory: [1, 15],
  Water: [1, 10],
  Cleaning: [-1, -5],
  DeIce: [-1, 2]
}
const aircraft =
  'M0,-20 C1.6,-20 2.2,-17 2.2,-14 L2.2,-5 L19,3 L19,5.6 L2.2,1.6 L1.6,11 L7,14.6 L7,16.6 L0.8,15.4 L0,17.5 L-0.8,15.4 L-7,16.6 L-7,14.6 L-1.6,11 L-2.2,1.6 L-19,5.6 L-19,3 L-2.2,-5 L-2.2,-14 C-2.2,-17 -1.6,-20 0,-20 Z'

/**
 * A fixed bridge to the round pivot and a moving tube ending at the L1 cabin.
 * @param props Terminal edge, stand offset and GSX docking state in the nose-up frame.
 * @returns The two sections, pivot and door cabin.
 */
function Jetway(props: { edge: number; ahead: number; docked: boolean }): React.JSX.Element {
  const pivot = props.edge + 4
  const x = props.docked ? -2.8 : -21
  const y = props.docked ? -16.6 - props.ahead : pivot + 5
  return (
    <g
      data-jetway={props.docked ? 'docked' : 'folded'}
      stroke="var(--stand-line)"
      fill="var(--terminal)"
      strokeWidth=".3"
      strokeLinecap="round"
    >
      <path d={`M-13 ${props.edge}V${pivot}`} strokeWidth="2.2" />
      <path d={`M-13 ${props.edge}V${pivot}`} stroke="var(--terminal)" strokeWidth="1.55" />
      <path d={`M-13 ${pivot}L${x} ${y}`} strokeWidth="1.95" />
      <path d={`M-13 ${pivot}L${x} ${y}`} stroke="var(--terminal)" strokeWidth="1.3" />
      <circle cx="-13" cy={pivot} r="1.35" />
      <circle cx="-13" cy={pivot} r=".43" fill="var(--stand-line)" stroke="none" />
      <rect x={x - 1.15} y={y - 1.15} width="2.3" height="2.3" rx=".35" />
      <path d={`M${x + 0.85} ${y - 0.78}v1.56`} stroke="currentColor" opacity=".55" />
    </g>
  )
}

/** A nose-up apron in metres. The service list provides the accessible text for the pins.
 * @param props Stand geometry, live services and occupied neighbours.
 * @returns A decorative background on desktop or an inline picture in narrow windows.
 */
export function StandPicture(props: {
  geometry: Geometry
  services: Service[]
  occupied?: string[]
  area?: string | null
}): React.JSX.Element {
  const { geometry: g, services, occupied = [] } = props
  const edge = -(g.terminalAheadM ?? 28)
  const docked = services.some((s) => s.id === 'OperateJetways' && s.detail?.phase === 'docked')
  const cargo = services.flatMap((service) => service.detail?.cargo ?? [])
  const active = services.filter((s) => Object.hasOwn(pins, s.id) && serviceLight(s) !== 'off')
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative isolate order-2 h-80 overflow-hidden rounded-xl bg-[#e4e0d4] [--stand-line:#aea693] [--terminal:#d6d0c0] dark:[--stand-line:#68665e] dark:[--terminal:#383733] text-[#15171a] dark:bg-[#2a2a27] dark:text-[#f3f0e9] @3xl:absolute @3xl:inset-0 @3xl:h-auto"
    >
      <svg
        className="absolute inset-0 size-full"
        viewBox="-60 -45 120 90"
        preserveAspectRatio="xMidYMid meet"
        overflow="visible"
      >
        <rect x="-300" y="27.5" width="600" height="13" fill="currentColor" opacity=".045" />
        <path d="M-300 34H300" stroke="#e5b611" strokeWidth=".3" />
        <path d="M-300 21H300" stroke="var(--stand-line)" strokeWidth=".21" strokeDasharray="1.25 1" />
        {!g.remote && (
          <g>
            <rect
              x="-300"
              y={edge - 80}
              width="600"
              height="80"
              fill="var(--terminal)"
              stroke="var(--stand-line)"
              strokeWidth=".28"
            />
            {props.area && (
              <text
                y={edge - 6}
                fontSize="2.1"
                letterSpacing=".32"
                textAnchor="middle"
                fill="currentColor"
                opacity=".72"
              >
                {props.area.toUpperCase()}
              </text>
            )}
          </g>
        )}
        {[g.mine, ...g.row].map((s) => (
          <g key={s.name} transform={`translate(${s.rightM} 0)`}>
            <path
              d={`M0 ${g.remote ? -s.aheadM - 20 : edge + 0.4} V27 Q0 34 ${s.rightM < 0 ? 7 : -7} 34`}
              fill="none"
              stroke="#e5b611"
              strokeWidth=".24"
            />
            <path d={`M-2 ${-s.aheadM - 20}h4`} stroke="var(--stand-line)" strokeWidth=".48" />
            <text
              y={g.remote ? -s.aheadM - 23 : edge - 1.6}
              fontSize="3.3"
              fontWeight="600"
              textAnchor="middle"
              fill="currentColor"
            >
              {s.name}
            </text>
            {occupied.includes(s.name) && s !== g.mine && (
              <path d={aircraft} transform={`translate(0 ${-s.aheadM})`} fill="currentColor" opacity=".2" />
            )}
            {!g.remote && s !== g.mine && <Jetway edge={edge} ahead={s.aheadM} docked={false} />}
          </g>
        ))}
        <path fill="currentColor" d={aircraft} />
        {!g.remote && <Jetway edge={edge} ahead={0} docked={docked} />}
      </svg>
      {cargo.map((hold, index) => (
        <span
          key={hold.hold}
          className="glass-panel absolute left-[54%] max-w-[40%] truncate px-2 py-1 text-xs @3xl:max-w-[12%]"
          style={{ top: index === 0 ? '39%' : '56%' }}
        >
          {hold.hold} {hold.done}/{hold.total}
        </span>
      ))}
      {active.map((s) => {
        const [side, y] = pins[s.id]
        return (
          <span
            key={s.id}
            className="glass-panel absolute flex rounded-full font-medium max-w-[42%] @3xl:max-w-[12%] -translate-y-1/2 items-center gap-1.5 px-2 py-1 text-xs"
            style={{ top: `${50 + (y * 100) / 90}%`, [side < 0 ? 'right' : 'left']: '54%' }}
          >
            <ServiceLight state={serviceLight(s)} />
            <span className="truncate">
              {s.displayName}
              {s.id === 'Boarding' || s.id === 'Deboarding' ? ' · L1' : s.id === 'Catering' ? ' · R1' : ''}
            </span>
          </span>
        )
      })}
    </div>
  )
}

/** Load cached scenery only for the current airport and discard late replies on airport changes.
 * @param props Airport identifier and live services.
 * @returns The picture at a known stand, otherwise nothing.
 */
export function LiveStand(props: {
  icao: string
  services: Service[]
  area: string | null
}): React.JSX.Element | null {
  const { icao, services } = props
  const [stands, setStands] = useState<NavdataStand[]>([])
  const [mine, setMine] = useState<NavdataStand | null>(null)
  const live = useLiveClient()
  const traffic = useLiveTopic('simTraffic', { state: 'off', aircraft: [] })
  useEffect(() => {
    let current = true
    winglogApi()
      .navdataGetStands(icao)
      .then(
        (rows) => {
          if (current) setStands(rows)
        },
        () => {
          if (current) setStands([])
        }
      )
    return () => {
      current = false
    }
  }, [icao])
  useEffect(
    () =>
      live.subscribe('simTelemetry', (p) =>
        setMine(p.onGround ? nearestStand(stands, { lat: p.latitude, lon: p.longitude }) : null)
      ),
    [live, stands]
  )
  if (!mine) return null
  const geometry = buildStandPicture(mine, stands)
  const occupied = traffic.aircraft.flatMap((a) =>
    a.onGround ? (nearestStand(stands, { lat: a.latitude, lon: a.longitude })?.name ?? []) : []
  )
  return <StandPicture geometry={geometry} area={props.area} services={services} occupied={occupied} />
}
