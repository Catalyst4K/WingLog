import { describe, expect, it, vi } from 'vitest'

vi.mock('../logging/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
import { IpcChannels, type ProcedureSelection } from '@shared/ipc'
import { HandledChannels } from '../client-mode'
import { fakeIpc } from '../ipc/fake-ipc'
import { LiveHub } from '../live/LiveHub'
import type { HostLink } from './HostLink'
import {
  ATIS_LOOKUPS,
  FORWARDED_COMMANDS,
  NAVDATA_LOOKUPS,
  registerHostLinkHandlers,
  TOPIC_GETTERS
} from './client-ipc'

function setup(own?: {
  hostFlying: boolean
  hostUuid?: string | null
  shownUuid?: string | null
  state?: string
}) {
  const hub = new LiveHub()
  const link = {
    getStatus: vi.fn(() => ({
      state: own?.state ?? 'connected',
      address: '192.168.1.20:5051',
      hostSim: 'connected'
    })),
    pair: vi.fn(),
    changeAddress: vi.fn(),
    forget: vi.fn(),
    command: vi.fn(),
    query: vi.fn()
  }
  const ipc = fakeIpc()
  const store = { set: vi.fn(), current: vi.fn((): ProcedureSelection | undefined => undefined) }
  registerHostLinkHandlers(ipc.ipcMain, {
    link: link as unknown as HostLink,
    hub,
    handled: new HandledChannels(),
    ...(own && {
      ownSelection: {
        store,
        hostFlying: () => own.hostFlying,
        hostFlightUuid: () => own.hostUuid ?? null,
        shownFlightUuid: () => own.shownUuid ?? null
      }
    })
  })
  return { hub, link, store, ...ipc }
}

describe('a client IPC handlers', () => {
  it('pairs with the typed address and code and returns the status, passing only short text on', () => {
    const { invoke, link } = setup()
    expect(invoke(IpcChannels.hostLinkPair, '192.168.1.20:5051', '123456')).toMatchObject({
      state: 'connected'
    })
    expect(link.pair).toHaveBeenCalledWith('192.168.1.20:5051', '123456')
    invoke(IpcChannels.hostLinkPair, { not: 'a string' }, 'x'.repeat(500))
    expect(link.pair).toHaveBeenLastCalledWith('', '')
  })

  it('pairs with the address and code only: anything sent after them is not passed on', () => {
    const { invoke, link } = setup()
    invoke(IpcChannels.hostLinkPair, '192.168.1.20:5051', '123456', 'Ab-_09'.repeat(7) + 'A')
    expect(link.pair).toHaveBeenLastCalledWith('192.168.1.20:5051', '123456')
  })

  it('changes the sim PC’s address, passing only short text on', () => {
    const { invoke, link } = setup()
    expect(invoke(IpcChannels.hostLinkChangeAddress, '192.168.1.44:5051')).toMatchObject({
      state: 'connected'
    })
    expect(link.changeAddress).toHaveBeenCalledWith('192.168.1.44:5051')
    invoke(IpcChannels.hostLinkChangeAddress, ['192.168.1.44:5051'])
    expect(link.changeAddress).toHaveBeenLastCalledWith('')
  })

  it('reports the status and forgets the sim PC', () => {
    const { invoke, link } = setup()
    expect(invoke(IpcChannels.hostLinkGetStatus)).toEqual({
      state: 'connected',
      address: '192.168.1.20:5051',
      hostSim: 'connected'
    })
    invoke(IpcChannels.hostLinkForget)
    expect(link.forget).toHaveBeenCalled()
  })

  it('answers a screen asking for the whole network’s traffic from the sim PC, as that PC answered', async () => {
    const { invoke, link } = setup()
    const answer = { network: 'vatsim', state: 'shown', aircraft: [], whole: true }
    link.query.mockResolvedValueOnce(answer)
    await expect(invoke(IpcChannels.networkTrafficWholeGet)).resolves.toBe(answer)
    expect(link.query).toHaveBeenCalledWith('online.trafficWhole')
  })

  it('forwards each command a phone may send to the host, by its name', () => {
    const { invoke, link } = setup()
    invoke(IpcChannels.beyondAtcSetAction, 'Request Taxi')
    expect(link.command).toHaveBeenLastCalledWith('atc.setAction', ['Request Taxi'])
    invoke(IpcChannels.gsxRemoteSubmitPrompt, 3, '12000')
    expect(link.command).toHaveBeenLastCalledWith('gsx.submitPrompt', [3, '12000'])
    invoke(IpcChannels.gsxRoutineCancel)
    expect(link.command).toHaveBeenLastCalledWith('gsx.cancelRoutine', [])
    invoke(IpcChannels.trafficSetNetworkOn, true)
    expect(link.command).toHaveBeenLastCalledWith('traffic.setNetworkOn', [true])
    invoke(IpcChannels.beyondAtcAnswerClearance, 1_000)
    expect(link.command).toHaveBeenLastCalledWith('atc.answerClearance', [1_000])
    expect(Object.keys(FORWARDED_COMMANDS)).toHaveLength(18)
  })

  it('never forwards the command that acts on this computer own flight', () => {
    expect(FORWARDED_COMMANDS['track.setProcedureSelection']).toBeUndefined()
  })

  describe("the window's procedure choice", () => {
    const choice = {
      departureRunway: '07R',
      sidIdent: 'PECA3A',
      sidTransition: null,
      starIdent: 'UPRS3D',
      starTransition: null,
      approachIdent: 'ILS X 08',
      approachTransition: null,
      arrivalIcao: null
    }

    it('goes to the sim PC, named to the flight it flies, while the sim PC is flying: this computer holds no copy of that flight to set', async () => {
      const { invoke, link, store } = setup({ hostFlying: true, hostUuid: 'host-flight' })
      link.query.mockResolvedValue({ taken: true })
      await invoke(IpcChannels.trackingSetProcedureSelection, choice)
      expect(link.query).toHaveBeenCalledWith('track.chooseProcedures', choice, 'host-flight')
      expect(store.set).not.toHaveBeenCalled()
      expect(link.command).not.toHaveBeenCalled()
    })

    it('says in the pilot’s language that the sim PC left a choice out because it now shows another flight (edge 1)', async () => {
      const { invoke, link } = setup({ hostFlying: true, hostUuid: 'host-flight' })
      link.query.mockResolvedValue({ taken: false, reason: 'other-flight' })
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).rejects.toThrow(
        /different flight/
      )
      link.query.mockResolvedValue({ taken: false, reason: 'no-flight' })
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).rejects.toThrow(/no flight/)
    })

    it('says so when the sim PC flies a flight this computer does not know the uuid of yet, and asks nothing', async () => {
      const { invoke, link } = setup({ hostFlying: true, hostUuid: null })
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).rejects.toThrow(/no flight/)
      expect(link.query).not.toHaveBeenCalled()
    })

    it('says the link is not up in the pilot’s language when the sim PC cannot be asked while it flies', async () => {
      const { invoke, link } = setup({ hostFlying: true, hostUuid: 'host-flight' })
      link.query.mockRejectedValue(new Error('The sim PC isn’t connected right now'))
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).rejects.toThrow(
        /isn’t connected/
      )
    })

    it("stays on this computer's own flight while the sim PC is not flying, and is checked first", async () => {
      const { invoke, link, store } = setup({ hostFlying: false })
      await invoke(IpcChannels.trackingSetProcedureSelection, choice)
      expect(store.set).toHaveBeenCalledWith(choice, 'window')
      expect(link.command).not.toHaveBeenCalled()
      expect(link.query).not.toHaveBeenCalled()
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, { sidIdent: 7 })).rejects.toThrow()
    })

    it('also tells the sim PC a planned flight’s choice, named to that flight, while the link is up (edge 2)', async () => {
      const { invoke, link, store } = setup({ hostFlying: false, shownUuid: 'planned-flight' })
      link.query.mockResolvedValue({ taken: true })
      await invoke(IpcChannels.trackingSetProcedureSelection, choice)
      expect(store.set).toHaveBeenCalledWith(choice, 'window')
      // Sent in its turn, behind any pick still going, without the pilot waiting for it.
      await vi.waitFor(() =>
        expect(link.query).toHaveBeenCalledWith('track.chooseProcedures', choice, 'planned-flight')
      )
    })

    it('sends two picks to the sim PC in the order made: the second waits until the first has been answered', async () => {
      const { invoke, link } = setup({ hostFlying: true, hostUuid: 'host-flight' })
      let answerFirst: (reply: unknown) => void = () => undefined
      link.query
        .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
        .mockResolvedValue({ taken: true })
      const first = invoke(IpcChannels.trackingSetProcedureSelection, choice) as Promise<void>
      const second = invoke(IpcChannels.trackingSetProcedureSelection, {
        ...choice,
        sidIdent: 'LATER1B'
      }) as Promise<void>
      await vi.waitFor(() => expect(link.query).toHaveBeenCalledTimes(1))
      // Give the second every chance to overtake: it must still be waiting.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(link.query).toHaveBeenCalledTimes(1)
      answerFirst({ taken: true })
      await Promise.all([first, second])
      expect(link.query).toHaveBeenCalledTimes(2)
      expect(link.query.mock.calls[1]).toEqual([
        'track.chooseProcedures',
        expect.objectContaining({ sidIdent: 'LATER1B' }),
        'host-flight'
      ])
    })

    it('still sends the next pick when the one before it was refused', async () => {
      const { invoke, link } = setup({ hostFlying: true, hostUuid: 'host-flight' })
      link.query
        .mockResolvedValueOnce({ taken: false, reason: 'other-flight' })
        .mockResolvedValue({ taken: true })
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).rejects.toThrow()
      await expect(invoke(IpcChannels.trackingSetProcedureSelection, choice)).resolves.toBeUndefined()
      expect(link.query).toHaveBeenCalledTimes(2)
    })

    it('keeps the choice here, and says nothing to the pilot, when the sim PC refuses or cannot be asked about a planned flight', async () => {
      const refused = setup({ hostFlying: false, shownUuid: 'planned-flight' })
      refused.link.query.mockResolvedValue({ taken: false, reason: 'other-flight' })
      await expect(refused.invoke(IpcChannels.trackingSetProcedureSelection, choice)).resolves.toBeUndefined()
      expect(refused.store.set).toHaveBeenCalledTimes(1)
      const down = setup({ hostFlying: false, shownUuid: 'planned-flight' })
      down.link.query.mockRejectedValue(new Error('not connected'))
      await expect(down.invoke(IpcChannels.trackingSetProcedureSelection, choice)).resolves.toBeUndefined()
      expect(down.store.set).toHaveBeenCalledTimes(1)
    })

    it('does not ask the sim PC about a planned flight when the link is down or the flight has no uuid', async () => {
      const offline = setup({ hostFlying: false, shownUuid: 'planned-flight', state: 'offline' })
      await offline.invoke(IpcChannels.trackingSetProcedureSelection, choice)
      expect(offline.link.query).not.toHaveBeenCalled()
      const none = setup({ hostFlying: false, shownUuid: null })
      await none.invoke(IpcChannels.trackingSetProcedureSelection, choice)
      expect(none.link.query).not.toHaveBeenCalled()
    })

    it("is read from the sim PC's last word when this computer holds none of its own", () => {
      const { invoke, hub, store } = setup({ hostFlying: true })
      expect(invoke(IpcChannels.trackingGetProcedureSelection)).toBeNull()
      hub.publish('procedureSelection', choice)
      expect(invoke(IpcChannels.trackingGetProcedureSelection)).toEqual(choice)
      store.current.mockReturnValue({ ...choice, sidIdent: 'OWN1A' })
      expect(invoke(IpcChannels.trackingGetProcedureSelection)).toMatchObject({ sidIdent: 'OWN1A' })
    })
  })

  it('answers each topic current-value query from what the host last said', () => {
    const { invoke, hub } = setup()
    expect(invoke(IpcChannels.beyondAtcGetState)).toMatchObject({ actions: [] })
    hub.publish('beyondAtcStatus', { state: 'connected', lastError: null })
    expect(invoke(IpcChannels.beyondAtcGetStatus)).toEqual({ state: 'connected', lastError: null })
    expect(Object.keys(TOPIC_GETTERS)).toContain('gsxRoutine')
  })

  it('takes over a channel a local service already answers, since a second handler throws at startup', () => {
    const hub = new LiveHub()
    const ipc = fakeIpc()
    // Local services answered the taxi route's first render and the GSX menu command before the link started.
    ipc.ipcMain.handle(IpcChannels.taxiRouteGet, () => 'local')
    ipc.ipcMain.handle(IpcChannels.gsxRemotePickMenu, () => 'local')
    const remove = vi.spyOn(ipc.ipcMain, 'removeHandler')
    const link = { command: vi.fn() }
    hub.publish('taxiRoute', null)
    registerHostLinkHandlers(ipc.ipcMain, {
      link: link as unknown as HostLink,
      hub,
      handled: new HandledChannels([IpcChannels.taxiRouteGet, IpcChannels.gsxRemotePickMenu])
    })
    expect(remove.mock.calls.map((call) => call[0]).sort()).toEqual(
      [IpcChannels.taxiRouteGet, IpcChannels.gsxRemotePickMenu].sort()
    )
    expect(ipc.invoke(IpcChannels.taxiRouteGet)).toBeNull()
    ipc.invoke(IpcChannels.gsxRemotePickMenu, 2)
    expect(link.command).toHaveBeenCalledWith('gsx.pickMenu', [2])
  })

  it('does not answer the routines list, which is this computer’s own rows now (they sync with the sim PC)', () => {
    const { has } = setup()
    expect(has(IpcChannels.gsxRoutinesList)).toBe(false)
  })

  it('starts a routine only after the two computers are brought level, so one just made here is on the sim PC', async () => {
    const order: string[] = []
    const link = {
      getStatus: vi.fn(),
      commandAfterSync: vi.fn((name: string, args: unknown[]) => {
        order.push(`after-sync ${name} ${JSON.stringify(args)}`)
        return Promise.resolve()
      }),
      command: vi.fn(() => order.push('plain command'))
    }
    const ipc = fakeIpc()
    registerHostLinkHandlers(ipc.ipcMain, {
      link: link as unknown as HostLink,
      hub: new LiveHub(),
      handled: new HandledChannels()
    })
    await ipc.invoke(IpcChannels.gsxRoutineStart, 'my-routine-id')
    expect(order).toEqual(['after-sync gsx.startRoutine ["my-routine-id"]'])
    // The other commands are sent at once, as before.
    ipc.invoke(IpcChannels.gsxRoutineCancel)
    expect(order.at(-1)).toBe('plain command')
  })

  it('reads a topic as its empty value before the host has said anything, never as undefined', () => {
    const { invoke, hub } = setup()
    expect(invoke(IpcChannels.gsxRemoteGetStatus)).toEqual({ state: 'disconnected', lastError: null })
    expect(invoke(IpcChannels.beyondAtcGetStatus)).toEqual({ state: 'disconnected', lastError: null })
    expect(invoke(IpcChannels.beyondAtcGetState)).toMatchObject({ actions: [] })
    expect(invoke(IpcChannels.beyondAtcGetTranscript)).toEqual([])
    expect(invoke(IpcChannels.gsxRoutineGet)).toBeNull()
    hub.publish('gsxRemoteStatus', { state: 'connected', lastError: null })
    expect(invoke(IpcChannels.gsxRemoteGetStatus)).toEqual({ state: 'connected', lastError: null })
  })

  it('asks the sim PC whether GSX Remote and BeyondATC are on, and reads them as off while it cannot be asked', async () => {
    const { invoke, link } = setup()
    link.query.mockResolvedValueOnce({ enabled: true, host: '127.0.0.1', port: 8744 })
    expect(await invoke(IpcChannels.settingsGetGsxRemote)).toMatchObject({ enabled: true })
    expect(link.query).toHaveBeenLastCalledWith('settings.gsxRemote')
    link.query.mockResolvedValueOnce({ enabled: true, host: '10.0.0.5' })
    expect(await invoke(IpcChannels.settingsGetBeyondAtc)).toMatchObject({ enabled: true })
    expect(link.query).toHaveBeenLastCalledWith('settings.beyondAtc')
    link.query.mockRejectedValue(new Error('Not connected'))
    expect(await invoke(IpcChannels.settingsGetGsxRemote)).toMatchObject({ enabled: false })
    expect(await invoke(IpcChannels.settingsGetBeyondAtc)).toMatchObject({ enabled: false })
  })

  it('reads the sim PC’s automatic start and finish for the Settings page, and null while it cannot say', async () => {
    const { invoke, link } = setup()
    link.query.mockResolvedValueOnce({ autoStart: true, autoFinish: false })
    expect(await invoke(IpcChannels.settingsGetTracking)).toEqual({ autoStart: true, autoFinish: false })
    expect(link.query).toHaveBeenLastCalledWith('settings.tracking')
    // Anything but two true/false values is not an answer, and a refusal or a dropped link is not one either.
    for (const odd of [null, 'on', { autoStart: 1, autoFinish: true }, { autoStart: true }]) {
      link.query.mockResolvedValueOnce(odd)
      expect(await invoke(IpcChannels.settingsGetTracking), JSON.stringify(odd)).toBeNull()
    }
    link.query.mockRejectedValueOnce(new Error('Not connected'))
    expect(await invoke(IpcChannels.settingsGetTracking)).toBeNull()
  })

  it('takes the tracking lookup over from the local settings handler, which a client must not answer from its own database', async () => {
    const ipc = fakeIpc()
    ipc.ipcMain.handle(IpcChannels.settingsGetTracking, () => ({ autoStart: false, autoFinish: false }))
    const link = { query: vi.fn().mockResolvedValue({ autoStart: true, autoFinish: true }) }
    registerHostLinkHandlers(ipc.ipcMain, {
      link: link as unknown as HostLink,
      hub: new LiveHub(),
      handled: new HandledChannels([IpcChannels.settingsGetTracking])
    })
    expect(await ipc.invoke(IpcChannels.settingsGetTracking)).toEqual({ autoStart: true, autoFinish: true })
  })

  it('refuses to answer one channel twice, which would leave it with no handler', () => {
    const ipc = fakeIpc()
    const handled = new HandledChannels()
    handled.claimed.add(IpcChannels.settingsGetTracking)
    expect(() =>
      registerHostLinkHandlers(ipc.ipcMain, {
        link: { query: vi.fn() } as unknown as HostLink,
        hub: new LiveHub(),
        handled
      })
    ).toThrow(/registered twice/)
  })

  it('asks the sim PC for runways, procedures, the taxi chart and stands, with the arguments the screen gave', async () => {
    const { invoke, link } = setup()
    link.query.mockResolvedValue([{ ident: '07L' }])
    expect(await invoke(IpcChannels.navdataListRunways, 'VHHH')).toEqual([{ ident: '07L' }])
    expect(link.query).toHaveBeenLastCalledWith('navdata.listRunways', 'VHHH')
    await invoke(IpcChannels.navdataListSids, 'VHHH', '07L')
    expect(link.query).toHaveBeenLastCalledWith('navdata.listSids', 'VHHH', '07L')
    await invoke(IpcChannels.navdataGetProcedureWaypoints, 'VHHH', 'sid', 'BEKOL1A', '07L', null)
    expect(link.query).toHaveBeenLastCalledWith(
      'navdata.procedureWaypoints',
      'VHHH',
      'sid',
      'BEKOL1A',
      '07L',
      null
    )
    await invoke(IpcChannels.navdataGetTaxiNetwork, 'VHHH')
    expect(link.query).toHaveBeenLastCalledWith('taxi.get', 'VHHH')
    await invoke(IpcChannels.navdataHasTaxiNetwork, 'VHHH')
    expect(link.query).toHaveBeenLastCalledWith('taxi.has', 'VHHH')
    await invoke(IpcChannels.navdataGetStands, 'VHHH')
    expect(link.query).toHaveBeenLastCalledWith('stands', 'VHHH')
    expect(NAVDATA_LOOKUPS).toHaveLength(8)
  })

  it('reads the online network the sim PC has chosen, so the Mac can offer filing on it, with no member numbers', async () => {
    const { invoke, link } = setup()
    link.query.mockResolvedValueOnce({ network: 'ivao', ivaoVid: '123456' })
    expect(await invoke(IpcChannels.settingsGetOnlineNetwork)).toEqual({
      network: 'ivao',
      vatsimCid: null,
      ivaoVid: null,
      keepBeyondAtcOnline: false,
      simTrafficButton: true
    })
    expect(link.query).toHaveBeenLastCalledWith('settings.onlineNetwork')
    // A network that is not one WingLog knows, a malformed answer and a dropped link all read as none chosen.
    for (const odd of [{ network: 'pilotedge' }, null, 'vatsim']) {
      link.query.mockResolvedValueOnce(odd)
      expect(await invoke(IpcChannels.settingsGetOnlineNetwork), JSON.stringify(odd)).toMatchObject({
        network: null
      })
    }
    link.query.mockRejectedValueOnce(new Error('Not connected'))
    expect(await invoke(IpcChannels.settingsGetOnlineNetwork)).toMatchObject({ network: null })
  })

  it('asks the sim PC for the weather panel’s ATIS and BeyondATC’s, and reads them as nothing to show while it cannot be asked', async () => {
    const { invoke, link } = setup()
    const requests = [{ icao: 'EGLL', slot: 'departure' }]
    link.query.mockResolvedValueOnce({ network: 'vatsim', airports: [] })
    expect(await invoke(IpcChannels.onlineAtisGet, requests)).toEqual({ network: 'vatsim', airports: [] })
    expect(link.query).toHaveBeenLastCalledWith('online.atis', requests)
    link.query.mockResolvedValueOnce({ state: 'shown', airports: [] })
    expect(await invoke(IpcChannels.beyondAtcGetAtis)).toEqual({ state: 'shown', airports: [] })
    expect(link.query).toHaveBeenLastCalledWith('beyondatc.atis')
    link.query.mockRejectedValue(new Error('Not connected'))
    expect(await invoke(IpcChannels.onlineAtisGet, requests)).toEqual({ network: null, airports: [] })
    expect(await invoke(IpcChannels.beyondAtcGetAtis)).toEqual({ state: 'unavailable', airports: [] })
    expect(ATIS_LOOKUPS).toHaveLength(2)
  })

  it('reads the lists as empty while the sim PC cannot be asked, but lets the taxi chart fail so it is not remembered as empty', async () => {
    const { invoke, link } = setup()
    link.query.mockRejectedValue(new Error('Not connected'))
    expect(await invoke(IpcChannels.navdataListRunways, 'VHHH')).toEqual([])
    expect(await invoke(IpcChannels.navdataListApproaches, 'VHHH', null)).toEqual([])
    expect(await invoke(IpcChannels.navdataGetStands, 'VHHH')).toEqual([])
    await expect(invoke(IpcChannels.navdataGetTaxiNetwork, 'VHHH')).rejects.toThrow('Not connected')
    await expect(invoke(IpcChannels.navdataHasTaxiNetwork, 'VHHH')).rejects.toThrow('Not connected')
  })

  it('does nothing for a refresh, which needs a sim, and says an airport is known when the sim PC has runways for it', async () => {
    const { invoke, link } = setup()
    expect(await invoke(IpcChannels.navdataRefreshAirport, 'VHHH')).toBeUndefined()
    expect(await invoke(IpcChannels.navdataRefreshTaxiNetwork, 'VHHH')).toBeUndefined()
    expect(link.query).not.toHaveBeenCalled()
    link.query.mockResolvedValueOnce([{ ident: '07L' }])
    expect(await invoke(IpcChannels.navdataHasAirport, 'VHHH')).toBe(true)
    link.query.mockResolvedValueOnce([])
    expect(await invoke(IpcChannels.navdataHasAirport, 'VHHH')).toBe(false)
    link.query.mockRejectedValueOnce(new Error('Not connected'))
    expect(await invoke(IpcChannels.navdataHasAirport, 'VHHH')).toBe(false)
  })

  it('takes over the airport-data channels the local navdata handlers already answer', () => {
    const ipc = fakeIpc()
    const remove = vi.spyOn(ipc.ipcMain, 'removeHandler')
    const channels = NAVDATA_LOOKUPS.map(([channel]) => channel)
    registerHostLinkHandlers(ipc.ipcMain, {
      link: { query: vi.fn() } as unknown as HostLink,
      hub: new LiveHub(),
      handled: new HandledChannels(channels)
    })
    expect(remove.mock.calls.map((call) => call[0])).toEqual(expect.arrayContaining(channels))
  })

  it('does not take the sim connection status, which the sim handler answers (from the host on a client)', () => {
    expect(Object.values(TOPIC_GETTERS)).not.toContain(IpcChannels.simConnectionStatusGet)
  })
})
