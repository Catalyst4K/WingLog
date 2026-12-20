/** Ground services apron, drawn from cached stand geometry and live sim and GSX state. */
import { useEffect, useState } from 'react'
import type { GsxRemoteServiceStatus, NavdataStand } from '@shared/ipc'
import { buildStandPicture, type StandPicture as Geometry } from '@shared/stand-picture'
import { nearestStand } from '@shared/stands'
import { winglogApi } from '../data/winglog-api'
import { useLiveClient, useLiveTopic } from '../live/LiveClient'
import { serviceLight } from '../gsx-remote-format'
import { StatusLight } from '../components/StatusLight'

type Service = GsxRemoteServiceStatus
const pins: Record<string, [number, number]> = {
  Boarding: [-1, -12],
  Deboarding: [-1, -12],
  Catering: [1, -14],
  Refueling: [1, 2],
  Departure: [-1, 19],
  OperateJetways: [-1, -22],
  GPU: [1, -21],
  OperateStairs: [-1, 10],
  Lavatory: [1, 15],
  Water: [1, 10],
  Cleaning: [-1, -5],
  DeIce: [-1, 2]
}
const aircraft =
  'M0 -20 Q2 -19 2 -14 L2 -5 18 4 18 6 2 1 1 13 7 17 7 18 1 17 0 20 -1 17 -7 18 -7 17 -1 13 -2 1 -18 6 -18 4 -2 -5 -2 -14 Q-2 -19 0 -20Z'

/** A nose-up apron in metres. The service list provides the accessible text for the pins.
 * @param props Stand geometry, live services and occupied neighbours.
 * @returns A decorative background on desktop or an inline picture in narrow windows.
 */
export function StandPicture(props: {
  geometry: Geometry
  services: Service[]
  occupied?: string[]
}): React.JSX.Element {
  const { geometry: g, services, occupied = [] } = props
  const edge = -(g.terminalAheadM ?? 28)
  const docked = services.some((s) => s.id === 'OperateJetways' && s.detail?.phase === 'docked')
  const cargo = services.flatMap((service) => service.detail?.cargo ?? [])
  const active = services.filter(
    (s) => Object.hasOwn(pins, s.id) && serviceLight(s) !== 'off' && !(g.remote && s.id === 'OperateJetways')
  )
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative isolate order-2 h-80 overflow-hidden rounded-xl bg-[#e4e0d5] text-[#15171a] dark:bg-[#242424] dark:text-[#f3f0e9] @3xl:absolute @3xl:inset-0 @3xl:h-auto"
    >
      <svg
        className="absolute inset-0 size-full"
        viewBox="-60 -45 120 90"
        preserveAspectRatio="xMidYMid meet"
        overflow="visible"
      >
        <path d="M-300 34H300" stroke="#d7a638" strokeWidth=".23" />
        {!g.remote && (
          <rect x="-300" y={edge - 80} width="600" height="80" fill="currentColor" opacity=".11" />
        )}
        {[g.mine, ...g.row].map((s) => (
          <g key={s.name} transform={`translate(${s.rightM} 0)`}>
            <path
              d={`M0 ${-s.aheadM - 21} V28 Q0 34 6 34 M0 28 Q0 34 -6 34`}
              fill="none"
              stroke="#d7a638"
              strokeWidth=".24"
            />
            <text y={edge - 1.6} fontSize="3.3" fontWeight="600" textAnchor="middle" fill="currentColor">
              {s.name}
            </text>
            {occupied.includes(s.name) && s !== g.mine && (
              <path d={aircraft} transform={`translate(0 ${-s.aheadM})`} fill="currentColor" opacity=".2" />
            )}
          </g>
        ))}
        {!g.remote && (
          <path
            data-jetway={docked ? 'docked' : 'folded'}
            d={`M-14 ${edge} v5 l${docked ? '12 ' + (-19 - edge) : '-6 3'}`}
            stroke="currentColor"
            opacity=".26"
            strokeWidth="2.5"
            strokeLinejoin="round"
            fill="none"
          />
        )}
        <path fill="currentColor" d={aircraft} />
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
            className="glass-panel absolute flex max-w-[42%] @3xl:max-w-[12%] -translate-y-1/2 items-center gap-1.5 px-2 py-1 text-xs"
            style={{ top: `${50 + (y * 100) / 90}%`, [side < 0 ? 'right' : 'left']: '54%' }}
          >
            <StatusLight state={serviceLight(s)} />
            <span className="truncate">{s.displayName}</span>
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
export function LiveStand(props: { icao: string; services: Service[] }): React.JSX.Element | null {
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
  return <StandPicture geometry={geometry} services={services} occupied={occupied} />
}
