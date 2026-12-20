/**
 * The PC map's Layers button and the panel it opens: one row per layer, each with Off and On (glass-map-pages.md step 1, board 09). The
 * phone keeps its own row of icon buttons (MapOverlays' LayersMenu).
 */

import { Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { NetworkAtc, NetworkTraffic, TrafficLayers } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SegmentButton, SegmentedGroup } from '../settings/ui/SettingsCard'
import { NETWORK_NAMES } from './network-names'

/** What the layer controls need: whether the map is live, and each layer's state and switch. */
export interface LayerControlProps {
  live: boolean
  vfrEnabled: boolean
  onToggleVfr: () => void
  networkTraffic?: {
    layers: TrafficLayers | null
    traffic: NetworkTraffic | null
    atc: NetworkAtc | null
    onToggle: () => void
    onToggleSim: () => void
    onToggleAtc: () => void
    /** Whether this screen shows the whole network. */
    whole: boolean
    onToggleWhole: () => void
  }
  taxiChartEnabled: boolean
  onToggleTaxiChart: () => void
}

/**
 * One layer: its name, a quiet line under it when there is one, and Off and On. Pressing the side already chosen does nothing.
 *
 * @param props The layer's name, its hint, whether it is on, whether it can be switched, and the switch.
 * @returns The element.
 */
function LayerRow(props: {
  label: string
  hint?: string
  on: boolean
  disabled?: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const choose = (next: boolean): void => {
    if (next !== props.on) props.onToggle()
  }
  return (
    <li className="flex items-center justify-between gap-4 border-t border-border py-1.5 first:border-t-0">
      <span className="flex min-w-0 flex-col">
        <span className="text-sm text-foreground">{props.label}</span>
        {props.hint && <span className="text-xs text-muted-foreground">{props.hint}</span>}
      </span>
      <SegmentedGroup label={props.label}>
        <SegmentButton small pressed={!props.on} disabled={props.disabled} onClick={() => choose(false)}>
          {t('flightMap.layer.off')}
        </SegmentButton>
        <SegmentButton small pressed={props.on} disabled={props.disabled} onClick={() => choose(true)}>
          {t('flightMap.layer.on')}
        </SegmentButton>
      </SegmentedGroup>
    </li>
  )
}

/**
 * The row of a network layer that IVAO shows only to members: its traffic, or its ATC. It can't be switched on without a VID, and says
 * why.
 *
 * @param props The row's name, whether the switch is on, whether a VID is needed and what to say then, and the switch.
 * @returns The element.
 */
function MemberLayerRow(props: {
  label: string
  on: boolean
  needsVid: boolean
  needsVidText: string
  onToggle: () => void
}): React.JSX.Element {
  return (
    <LayerRow
      label={props.label}
      hint={props.needsVid ? props.needsVidText : undefined}
      on={props.on && !props.needsVid}
      disabled={props.needsVid}
      onToggle={props.onToggle}
    />
  )
}

/**
 * The rows of the network's layers: its traffic, the whole network or only nearby, the sim's own traffic, and its ATC. Each shows only
 * where its button did: the network's rows while a network is chosen, the area while its traffic draws, sim traffic unless switched off
 * in Settings.
 *
 * @param props The network layers' state and switches.
 * @returns The rows.
 */
function NetworkRows(props: NonNullable<LayerControlProps['networkTraffic']>): React.JSX.Element {
  const { t } = useTranslation()
  const { layers } = props
  const trafficNetwork = props.traffic?.network
  const atcNetwork = props.atc?.network
  return (
    <>
      {trafficNetwork && (
        <MemberLayerRow
          label={t('flightMap.layer.networkTraffic', { network: NETWORK_NAMES[trafficNetwork] })}
          on={layers?.networkOn === true}
          needsVid={props.traffic?.state === 'needsVid'}
          needsVidText={t('flightMap.networkTrafficNeedsVid')}
          onToggle={props.onToggle}
        />
      )}
      {layers?.drawNetwork === true && (
        <LayerRow
          label={t('flightMap.layer.wholeNetwork')}
          hint={t('flightMap.layer.wholeNetworkHint')}
          on={props.whole}
          onToggle={props.onToggleWhole}
        />
      )}
      {layers?.simOffered && (
        <LayerRow label={t('flightMap.layer.simTraffic')} on={layers.simOn} onToggle={props.onToggleSim} />
      )}
      {atcNetwork && (
        <MemberLayerRow
          label={t('flightMap.layer.atc', { network: NETWORK_NAMES[atcNetwork] })}
          on={layers?.atcOn === true}
          needsVid={props.atc?.state === 'needsVid'}
          needsVidText={t('flightMap.atcNeedsVid')}
          onToggle={props.onToggleAtc}
        />
      )}
    </>
  )
}

/**
 * The Layers button; open, a glass panel to its left listing every layer this map offers: on the live map the VFR overlay and the
 * network's and the sim's layers, on every map the taxi chart.
 *
 * @param props The layers' state and switches, and the class for the button.
 * @returns The element.
 */
export function LayersPanel(props: LayerControlProps & { buttonClassName?: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={props.buttonClassName}
          aria-label={t('flightMap.layers')}
          title={t('flightMap.layers')}
        >
          <Layers />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" className="w-80 p-3">
        <h2 className="border-t-[3px] border-foreground pt-2 font-display text-[15px] font-bold">
          {t('flightMap.layers')}
        </h2>
        <ul className="mt-1 flex flex-col">
          {props.live && (
            <LayerRow
              label={t('flightMap.layer.vfr')}
              hint={t('flightMap.layer.vfrHint')}
              on={props.vfrEnabled}
              onToggle={props.onToggleVfr}
            />
          )}
          {props.live && props.networkTraffic && <NetworkRows {...props.networkTraffic} />}
          <LayerRow
            label={t('flightMap.layer.taxiChart')}
            on={props.taxiChartEnabled}
            onToggle={props.onToggleTaxiChart}
          />
        </ul>
      </PopoverContent>
    </Popover>
  )
}
