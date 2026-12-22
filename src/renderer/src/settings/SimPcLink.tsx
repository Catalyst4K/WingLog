/**
 * Settings → Devices on a client: the one sim PC it is paired with, its light and state, Forget, what to do when the link is refused,
 * and where phones pair (winglog-backend's docs/plans/devices-page.md, step 3; the canvas's dev-r1-a-list, dark).
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseHostAddress } from '@shared/host-address'
import type { HostLinkStatus } from '@shared/ipc'
import { StatusLight } from '@/components/StatusLight'
import { simReachLight } from '@/components/sim-reach'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { winglogApi } from '../data/winglog-api'
import { useConfirm } from '../hooks/use-confirm'
import { asyncHandler, runAsync } from '../report-error'
import { isRefused } from './host-link-pairing'
import { SettingsCard } from './ui/SettingsCard'

/**
 * What is wrong with the link, under its row: a version to update, a refusal, a sim PC that can't be reached, a pairing not saved.
 *
 * @param props The link's status, and the address shown (none when nothing is paired or being paired).
 * @returns The lines, or nothing.
 */
function LinkNotes(props: { status: HostLinkStatus; address: string | null | undefined }): React.JSX.Element {
  const { t } = useTranslation()
  const { state, sync, notSaved, addressNotSaved } = props.status
  const alerts = [
    props.address && sync.problem ? t(`settingsView.hostLink.versionProblem.${sync.problem}`) : null,
    props.address && isRefused(state) ? t(`settingsView.hostLink.refused.${state}`) : null,
    props.address && state === 'unreachable' ? t('settingsView.hostLink.unreachableHelp') : null,
    notSaved ? t('settingsView.hostLink.notSaved') : null,
    addressNotSaved ? t('settingsView.hostLink.addressNotSaved') : null
  ].filter((line) => line !== null)
  return (
    <>
      {alerts.map((line) => (
        <p key={line} role="alert" className="m-0 flex items-center text-sm text-destructive">
          {line}
        </p>
      ))}
      {props.address && state === 'offline' && (
        <p className="m-0 flex items-center text-[13px] text-muted-foreground">
          {t('settingsView.hostLink.offlineHelp')}
        </p>
      )}
    </>
  )
}

/**
 * The sim PC's address being changed, with the pairing kept: a text field with Save and Cancel. Enter saves and Escape cancels. An address
 * that is not on the home network stays in the field, with why.
 *
 * @param props The address now, and what closes the field.
 * @returns The field, its buttons and any problem.
 */
function AddressEditor(props: { address: string; onDone: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [value, setValue] = useState(props.address)
  const [bad, setBad] = useState<string | null>(null)
  function save(): void {
    const address = value.trim()
    if (address === props.address) return props.onDone()
    if (!parseHostAddress(address)) return setBad(address)
    runAsync(
      'DevicesPage hostLinkChangeAddress',
      winglogApi().hostLinkChangeAddress(address).then(props.onDone)
    )
  }
  return (
    <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-2">
      <Input
        aria-label={t('settingsView.devices.address')}
        value={value}
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save()
          if (event.key === 'Escape') {
            event.stopPropagation()
            props.onDone()
          }
        }}
        className="w-60 font-mono"
      />
      <Button type="button" size="sm" onClick={save}>
        {t('settingsView.devices.save')}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={props.onDone}>
        {t('settingsView.devices.cancel')}
      </Button>
      {bad !== null && (
        <p role="alert" className="m-0 basis-full text-sm text-destructive">
          {t('settingsView.hostLink.badAddress', { address: bad })}
        </p>
      )}
    </div>
  )
}

/**
 * The client's list: one row for the sim PC, then its alerts and the line about phones.
 *
 * @param props The link's status, or null before it has been read.
 * @returns The section.
 */
export function SimPcLink(props: { status: HostLinkStatus | null }): React.JSX.Element {
  const { t } = useTranslation()
  const { status } = props
  const state = status?.state ?? 'unpaired'
  const address = state !== 'unpaired' ? status?.address : null
  const [editing, setEditing] = useState(false)
  // The field goes with the pairing: a new one must not open with it.
  if (editing && status && !status.paired) setEditing(false)
  const [confirm, confirmDialog] = useConfirm()
  // Forget asks first, like Remove on the sim PC's list (decided 2026-11-23).
  const forget = asyncHandler('DevicesPage hostLinkForget', async () => {
    const ok = await confirm({
      title: t('settingsView.devices.forgetTitle'),
      description: t('settingsView.devices.forgetBody'),
      confirmLabel: t('settingsView.devices.forget'),
      // Not red: this computer can pair again (glass-shell.md step 4; red is for what can't be undone).
      cancelLabel: t('settingsView.devices.cancel')
    })
    if (ok) await winglogApi().hostLinkForget()
  })
  return (
    <>
      <SettingsCard title={t('settingsView.devices.simPcTitle')}>
        {status && address ? (
          <div className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2">
            <StatusLight state={simReachLight(state, status.hostSim ?? undefined)} hollow />
            {editing ? (
              <AddressEditor address={address} onDone={() => setEditing(false)} />
            ) : (
              <div className="flex min-w-0 flex-1 basis-60 flex-col">
                <span className="font-display font-semibold tracking-[-0.01em]">
                  {t('settingsView.devices.simPcName')}
                </span>
                <span className="font-mono text-[13px] text-muted-foreground">{address}</span>
              </div>
            )}
            <span className="text-sm text-muted-foreground">
              {t(`settingsView.hostLink.states.${state}`)}
            </span>
            {!editing && (
              <span className="flex gap-2">
                {/* Only a pairing can be moved: before the code is answered there is nothing to keep. */}
                {status.paired && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                    {t('settingsView.devices.changeAddress')}
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" onClick={forget}>
                  {t('settingsView.devices.forget')}
                </Button>
              </span>
            )}
          </div>
        ) : (
          <p className="m-0 flex items-center text-sm text-muted-foreground">
            {t('settingsView.devices.nothingPaired')}
          </p>
        )}
        {status && <LinkNotes status={status} address={address} />}
        <p className="m-0 flex items-center text-[13px] text-muted-foreground">
          {t('settingsView.devices.phonesPairWithSimPc')}
        </p>
      </SettingsCard>
      {confirmDialog}
    </>
  )
}
