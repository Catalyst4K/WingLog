/**
 * Track's procedures row: the procedures chosen so far with a Change button (the Procedures dialog), and the Weather and online ATC
 * dialogs at its right. Inside the flight's card while one is tracked, its own glass card before (board 09).
 */

import { useTranslation } from 'react-i18next'
import type { ProcedureSelection, WindSpeedUnit } from '@shared/ipc'
import type { ProcedureAirports } from '@shared/procedure-selection'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { PlanMark } from '@/components/PlanMark'
import { realIcao } from '../display-icao'
import { MetarContent } from '../MetarPanel'
import { NavdataCycleNote } from '../navdata/NavdataCycle'
import { OnlineAtcButton } from '../online/OnlineAtc'
import { ProcedureSelector } from '../ProcedureSelector'

/**
 * The procedures, with Change, and the Weather and online ATC buttons.
 *
 * @param props The flight's airports, the procedure selection and its change handler, and the wind unit.
 * @returns The element.
 */
export function FlightToolbar(props: {
  airports: ProcedureAirports | null
  selection: ProcedureSelection
  onSelectionChange: (next: ProcedureSelection) => void
  /** The wind unit for the Weather dialog's METARs (knots unless given). */
  windSpeedUnit?: WindSpeedUnit
}): React.JSX.Element {
  const { t } = useTranslation()
  const { airports, selection } = props
  const chosen = [
    selection.arrivalIcao ? t('trackView.alternateIcao', { icao: selection.arrivalIcao }) : null,
    selection.sidIdent,
    selection.starIdent,
    selection.approachIdent
  ].filter((v): v is string => v !== null)
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {airports && !(airports.depIcao === 'ZZZZ' && airports.arrIcao === 'ZZZZ') && (
          <>
            <span className="text-sm text-muted-foreground">{t('trackView.procedures')}</span>
            {/* The chosen procedures are the plan: plain text with the plan's rule (winglog-backend docs/plans/v2-design.md); none chosen is quiet text. */}
            {chosen.length > 0 ? (
              <PlanMark>{chosen.join(' · ')}</PlanMark>
            ) : (
              <span className="text-sm text-muted-foreground">{t('trackView.nothingSelectedYet')}</span>
            )}
            <Dialog>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t('trackView.proceduresEllipsis')}
                >
                  {t('trackView.change')}
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                  <DialogTitle>{t('trackView.procedures')}</DialogTitle>
                </DialogHeader>
                <NavdataCycleNote />
                <ProcedureSelector
                  airports={airports}
                  selection={selection}
                  onSelectionChange={props.onSelectionChange}
                />
              </DialogContent>
            </Dialog>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* Weather for the departure, destination and alternate of whatever is being flown —
         *  for a free flight, whatever was set in the card above — plus a Custom airport. */}
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              {t('trackView.weatherEllipsis')}
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[calc(var(--below-buttons)-2rem)] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t('trackView.weather')}</DialogTitle>
            </DialogHeader>
            <MetarContent
              depIcao={realIcao(airports?.depIcao)}
              arrIcao={realIcao(airports?.arrIcao)}
              altnIcao={realIcao(airports?.altnIcao)}
              windSpeedUnit={props.windSpeedUnit ?? 'kt'}
            />
          </DialogContent>
        </Dialog>
        {/* Who is online at the flight's airports, while a network is chosen and a flight is tracked. */}
        <OnlineAtcButton />
      </div>
    </div>
  )
}
