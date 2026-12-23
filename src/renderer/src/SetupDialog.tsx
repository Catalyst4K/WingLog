/** The first-launch setup dialog. */

import { winglogApi } from './data/winglog-api'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AppCapabilities,
  BeyondAtcSettings,
  GsxRemoteSettings,
  GsxSettings,
  SetupContext,
  UpdateSettings
} from '@shared/ipc'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SwitchRow, TrackingFields, UnitsFields, type UnitsFieldsProps } from './SettingsFields'
import { asyncHandler, runAsync } from './report-error'
import { itemAt } from '@shared/item-at'
import { useCapabilities } from './app/capabilities-context'
import { useHostLinkStatus } from './app/use-host-link'
import { offersPairing } from './settings/host-link-pairing'

/**
 * The first-launch setup (winglog-backend's docs/plans/first-launch-setup.md; Callum,
 * GSX and BeyondATC were hidden behind Settings, so a new user never found out
 * they existed). Every step can be skipped, closing at any point counts as done, and it can
 * be reopened from Settings → About. It uses the same controls and IPC as Settings.
 */
const STEPS = ['welcome', 'simbrief', 'units', 'addons', 'tracking', 'updates', 'done'] as const
type Step = (typeof STEPS)[number] | 'computer'

/**
 * Which steps this computer is asked (winglog-backend's docs/plans/multi-device.md, step 2). A client leaves out the sim PC's own
 * (add-ons, tracking); a PC that could be either is asked which it is, straight after the welcome.
 *
 * @param capabilities What this run of the app is.
 * @param capabilities.runMode Whether this run is the sim's host or a client of it.
 * @param capabilities.canHostSim Whether this computer can be the sim's host.
 * @param capabilities.multiDevice Whether this build can be set up on two computers.
 * @returns The steps, in order.
 */
function stepsFor({ runMode, canHostSim, multiDevice }: AppCapabilities): readonly Step[] {
  if (runMode === 'client') return STEPS.filter((step) => step !== 'addons' && step !== 'tracking')
  if (multiDevice && canHostSim) return ['welcome', 'computer', ...STEPS.slice(1)]
  return STEPS
}

export interface SetupDialogProps extends UnitsFieldsProps {
  open: boolean
  onClose: () => void
  onGsxRemoteEnabledChange: (enabled: boolean) => void
  onBeyondAtcEnabledChange: (enabled: boolean) => void
  /** Opens Connect to a sim PC: what a client's setup ends on while it has no sim PC to talk to. */
  onConnect: () => void
}

/**
 * The setup's steps, one at a time (see STEPS).
 *
 * @param props Whether it's open, the close handler, and the settings it edits.
 * @returns The element.
 */
export function SetupDialog(props: SetupDialogProps): React.JSX.Element {
  const { t } = useTranslation()
  const capabilities = useCapabilities()
  const isClient = capabilities.runMode === 'client'
  const link = useHostLinkStatus(isClient)
  const needsPairing = isClient && offersPairing(link)
  const steps = stepsFor(capabilities)
  const [index, setIndex] = useState(0)
  const [connects, setConnects] = useState(false)
  const [flightActive, setFlightActive] = useState(false)
  const step: Step = itemAt(steps, index, 'setup step')

  function close(): void {
    runAsync('SetupDialog setupComplete', winglogApi().setupComplete())
    setIndex(0)
    setConnects(false)
    setFlightActive(false)
    props.onClose()
  }

  // A refusal belongs to the choice it was made for: changing the choice takes its message away.
  function choose(next: boolean): void {
    setConnects(next)
    setFlightActive(false)
  }

  function finish(): void {
    close()
    if (needsPairing) props.onConnect()
  }

  // The switch to a client and the restart are one step, so a setup closed without pressing this leaves the PC as it was.
  function restart(): void {
    runAsync(
      'SetupDialog appUseAnotherPcSimAndRestart',
      winglogApi()
        .appUseAnotherPcSimAndRestart()
        .then((result) => setFlightActive(result === 'flight-active'))
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[calc(var(--below-buttons)*0.9)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(`setup.${step}.title`)}</DialogTitle>
          <DialogDescription>
            {t('setup.progress', { step: String(index + 1), total: String(steps.length) })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {step === 'welcome' && <WelcomeStep />}
          {step === 'computer' && (
            <ComputerStep connects={connects} onChange={choose} flightActive={flightActive} />
          )}
          {step === 'simbrief' && <SimbriefStep />}
          {step === 'units' && <UnitsFields {...props} />}
          {step === 'addons' && (
            <AddonsStep
              onGsxRemoteEnabledChange={props.onGsxRemoteEnabledChange}
              onBeyondAtcEnabledChange={props.onBeyondAtcEnabledChange}
            />
          )}
          {step === 'tracking' && (
            <>
              <p className="text-sm text-muted-foreground">{t('setup.tracking.intro')}</p>
              <TrackingFields />
            </>
          )}
          {step === 'updates' && <UpdatesStep />}
          {step === 'done' && (
            <p className="text-sm text-muted-foreground">
              {t(needsPairing ? 'setup.done.clientBody' : 'setup.done.body')}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="ghost" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            {t('setup.back')}
          </Button>
          {step === 'done' ? (
            <Button type="button" onClick={finish}>
              {t('setup.finish')}
            </Button>
          ) : step === 'computer' && connects ? (
            <Button type="button" onClick={restart}>
              {t('setup.computer.restart')}
            </Button>
          ) : (
            <Button type="button" onClick={() => setIndex(index + 1)}>
              {step === 'welcome' ? t('setup.start') : t('setup.next')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WelcomeStep(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      <p className="text-sm text-foreground">{t('setup.welcome.body')}</p>
      <p className="rounded-md border border-border bg-muted/50 p-3 text-sm font-medium text-foreground">
        {t('settingsView.about.simulationOnly')}
      </p>
      <p className="text-xs text-muted-foreground">{t('setup.welcome.skipHint')}</p>
    </>
  )
}

/**
 * The setup step a PC that could be either is asked: does it run the sim, or connect to the PC that does.
 *
 * @param props Which is chosen, the change handler, and whether a restart was just refused because of a flight.
 * @returns The step.
 */
function ComputerStep(props: {
  connects: boolean
  onChange: (connects: boolean) => void
  flightActive: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{t('setup.computer.title')}</legend>
        {[false, true].map((connects) => (
          <label
            key={String(connects)}
            className="flex items-center gap-3 rounded-md border border-input p-3 text-sm has-checked:border-foreground"
          >
            <input
              type="radio"
              name="setup-computer"
              className="accent-foreground"
              checked={props.connects === connects}
              onChange={() => props.onChange(connects)}
            />
            {t(connects ? 'setup.computer.client' : 'setup.computer.host')}
          </label>
        ))}
      </fieldset>
      {props.connects && <p className="text-xs text-muted-foreground">{t('setup.computer.restartNeeded')}</p>}
      {props.flightActive && (
        <p role="alert" className="text-sm">
          {t('settingsView.addDevice.flightActive')}
        </p>
      )}
    </>
  )
}

/**
 * The setup step that asks for the pilot's SimBrief username.
 *
 * @returns The step.
 */
function SimbriefStep(): React.JSX.Element {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    runAsync(
      'SetupDialog settingsGetSimbriefUsername',
      winglogApi()
        .settingsGetSimbriefUsername()
        .then((value) => setUsername(value ?? ''))
    )
  }, [])

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    await winglogApi().settingsSetSimbriefUsername(username.trim())
    setSaved(true)
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={asyncHandler('SetupDialog save SimBrief username', save)}>
      <p className="text-sm text-muted-foreground">{t('setup.simbrief.body')}</p>
      <div className="flex gap-2">
        <Input
          aria-label={t('setup.simbrief.label')}
          placeholder="Navigraph Alias"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value)
            setSaved(false)
          }}
          // Pressing Next without Save keeps what was typed, as the other steps do.
          onBlur={() => {
            if (username.trim() !== '' && !saved) {
              runAsync(
                'SetupDialog save SimBrief username',
                winglogApi().settingsSetSimbriefUsername(username.trim())
              )
            }
          }}
        />
        <Button type="submit" variant="outline" disabled={username.trim() === ''}>
          {t('setup.simbrief.save')}
        </Button>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {saved ? t('setup.simbrief.saved') : ''}
      </p>
    </form>
  )
}

/**
 * A labelled On/Off choice with an explanation underneath.
 *
 * @param props The label, the value (null while loading), the change handler and the detail text.
 * @returns The row.
 */
function OnOffRow(props: {
  label: string
  value: boolean | null
  onChange: (value: boolean) => void
  detail: string
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      {props.value === null ? (
        <span className="text-sm text-muted-foreground">{props.label}</span>
      ) : (
        <SwitchRow label={props.label} enabled={props.value} onChange={props.onChange} />
      )}
      <p className="text-xs text-muted-foreground">{props.detail}</p>
    </div>
  )
}

/**
 * The setup step for the optional add-ons (GSX receipts, GSX remote, BeyondATC), loading each one's
 * settings and showing its On/Off switch.
 *
 * @param props Called when the GSX remote or BeyondATC switch changes, so the app can react.
 * @returns The step.
 */
function AddonsStep(props: {
  onGsxRemoteEnabledChange: (enabled: boolean) => void
  onBeyondAtcEnabledChange: (enabled: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [context, setContext] = useState<SetupContext | null>(null)
  const [gsx, setGsx] = useState<GsxSettings | null>(null)
  const [gsxRemote, setGsxRemote] = useState<GsxRemoteSettings | null>(null)
  const [beyondAtc, setBeyondAtc] = useState<BeyondAtcSettings | null>(null)
  useEffect(() => {
    runAsync('SetupDialog setupGetContext', winglogApi().setupGetContext().then(setContext))
    runAsync('SetupDialog settingsGetGsx', winglogApi().settingsGetGsx().then(setGsx))
    runAsync('SetupDialog settingsGetGsxRemote', winglogApi().settingsGetGsxRemote().then(setGsxRemote))
    runAsync('SetupDialog settingsGetBeyondAtc', winglogApi().settingsGetBeyondAtc().then(setBeyondAtc))
  }, [])

  function setGsxEnabled(enabled: boolean): void {
    if (!gsx) return
    // Turning it on with no folder chosen yet uses GSX's standard one, when it exists.
    const next = {
      ...gsx,
      enabled,
      folderPath: gsx.folderPath ?? (context?.gsxFolderFound ? context.gsxFolderPath : null)
    }
    setGsx(next)
    runAsync('SetupDialog settingsSetGsx', winglogApi().settingsSetGsx(next))
  }

  function setGsxRemoteEnabled(enabled: boolean): void {
    if (!gsxRemote) return
    const next = { ...gsxRemote, enabled }
    setGsxRemote(next)
    props.onGsxRemoteEnabledChange(enabled)
    runAsync('SetupDialog settingsSetGsxRemote', winglogApi().settingsSetGsxRemote(next))
  }

  function setBeyondAtcEnabled(enabled: boolean): void {
    if (!beyondAtc) return
    const next = { ...beyondAtc, enabled }
    setBeyondAtc(next)
    props.onBeyondAtcEnabledChange(enabled)
    runAsync('SetupDialog settingsSetBeyondAtc', winglogApi().settingsSetBeyondAtc(next))
  }

  const gsxFolder =
    context === null
      ? ''
      : context.gsxFolderFound
        ? t('setup.addons.gsxFound')
        : t('setup.addons.gsxNotFound')
  const atcRunning = context?.beyondAtcRunning ? ` ${t('setup.addons.beyondAtcRunning')}` : ''
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('setup.addons.intro')}</p>
      <OnOffRow
        label={t('setup.addons.gsx')}
        value={gsx?.enabled ?? null}
        onChange={setGsxEnabled}
        detail={`${t('setup.addons.gsxDetail')} ${gsxFolder}`.trim()}
      />
      <OnOffRow
        label={t('setup.addons.gsxRemote')}
        value={gsxRemote?.enabled ?? null}
        onChange={setGsxRemoteEnabled}
        detail={t('setup.addons.gsxRemoteDetail')}
      />
      <OnOffRow
        label={t('setup.addons.beyondAtc')}
        value={beyondAtc?.enabled ?? null}
        onChange={setBeyondAtcEnabled}
        detail={`${t('setup.addons.beyondAtcDetail')}${atcRunning}`}
      />
      <p className="text-xs text-muted-foreground">{t('setup.addons.notAffiliated')}</p>
    </>
  )
}

function UpdatesStep(): React.JSX.Element {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<UpdateSettings | null>(null)
  useEffect(() => {
    runAsync('SetupDialog settingsGetUpdates', winglogApi().settingsGetUpdates().then(setSettings))
  }, [])
  return (
    <OnOffRow
      label={t('updates.settings.autoCheck')}
      value={settings?.checkEnabled ?? null}
      onChange={(checkEnabled) => {
        setSettings({ checkEnabled })
        runAsync('SetupDialog settingsSetUpdates', winglogApi().settingsSetUpdates({ checkEnabled }))
      }}
      detail={t('updates.settings.description')}
    />
  )
}
