import { describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import { chooseAddress, isPrivateIpv4, listLanAddresses, keepsAddress, type LanAddress } from './adapters'

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal,
    cidr: `${address}/24`
  }
}

// The shape of the development PC: the LAN on Ethernet, WSL's virtual switch, loopback, and an IPv6 entry.
const THIS_PC: Record<string, NetworkInterfaceInfo[]> = {
  'vEthernet (WSLCore)': [ipv4('172.28.64.1')],
  Ethernet: [ipv4('192.168.1.136')],
  'Loopback Pseudo-Interface 1': [ipv4('127.0.0.1', true)],
  'Wi-Fi': [{ ...ipv4('fe80::1'), family: 'IPv6' as never }]
}

describe('isPrivateIpv4', () => {
  it('accepts the private and link-local ranges and nothing else', () => {
    for (const address of ['10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.136', '169.254.10.2'])
      expect(isPrivateIpv4(address)).toBe(true)
    for (const address of [
      '8.8.8.8',
      '172.15.0.1',
      '172.32.0.1',
      '192.169.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '0.0.0.0'
    ])
      expect(isPrivateIpv4(address)).toBe(false)
  })

  it('rejects anything that is not a dotted IPv4', () => {
    for (const address of [
      '',
      'fe80::1',
      '192.168.1',
      '192.168.1.1.1',
      '192.168.1.300',
      '192.168.x.1',
      '10.0.0.-1'
    ])
      expect(isPrivateIpv4(address)).toBe(false)
  })
})

describe('listLanAddresses', () => {
  it('lists the real adapter before the virtual one and skips loopback and IPv6', () => {
    expect(listLanAddresses(THIS_PC)).toEqual([
      { adapter: 'Ethernet', address: '192.168.1.136', kind: 'physical' },
      { adapter: 'vEthernet (WSLCore)', address: '172.28.64.1', kind: 'virtual' }
    ])
  })

  it('marks Hyper-V, Docker, VPN and Tailscale adapters as virtual', () => {
    const list = listLanAddresses({
      'Wi-Fi': [ipv4('192.168.0.20')],
      'vEthernet (Default Switch)': [ipv4('172.20.0.1')],
      docker0: [ipv4('172.17.0.1')],
      Tailscale: [ipv4('10.64.0.9')],
      'OpenVPN TAP-Windows': [ipv4('10.8.0.2')]
    })
    expect(list.map((a) => [a.adapter, a.kind])).toEqual([
      ['Wi-Fi', 'physical'],
      ['vEthernet (Default Switch)', 'virtual'],
      ['docker0', 'virtual'],
      ['Tailscale', 'virtual'],
      ['OpenVPN TAP-Windows', 'virtual']
    ])
  })

  it('returns nothing for a PC with no private network', () => {
    expect(listLanAddresses({})).toEqual([])
    expect(listLanAddresses({ Ethernet: undefined })).toEqual([])
    expect(listLanAddresses({ Ethernet: [ipv4('8.8.8.8')] })).toEqual([])
  })
})

describe('keepsAddress', () => {
  const on = (adapters: Record<string, string>): LanAddress[] =>
    listLanAddresses(
      Object.fromEntries(
        Object.entries(adapters).map(([name, address]) => [
          name,
          [
            {
              address,
              netmask: '255.255.255.0',
              family: 'IPv4',
              mac: '00',
              internal: false,
              cidr: `${address}/24`
            }
          ]
        ])
      )
    )

  it('stays while the address is still on a real adapter, whatever else has appeared', () => {
    expect(keepsAddress(on({ Ethernet: '192.168.1.20', NordLynx: '10.5.0.2' }), '192.168.1.20')).toBe(true)
  })

  it('moves when the address has gone, is on a virtual adapter, or is link-local', () => {
    expect(keepsAddress(on({ Ethernet: '192.168.1.21' }), '192.168.1.20')).toBe(false)
    expect(keepsAddress(on({ NordLynx: '10.5.0.2' }), '10.5.0.2')).toBe(false)
    expect(keepsAddress(on({ Ethernet: '169.254.3.4' }), '169.254.3.4')).toBe(false)
  })

  it('knows the VPNs whose adapter names do not say VPN', () => {
    const names = ['NordLynx', 'WireGuard Tunnel', 'wg0', 'Mullvad', 'CloudflareWARP', 'Hamachi']
    const listed = on(Object.fromEntries(names.map((name, i) => [name, `10.0.0.${i + 2}`])))
    expect(listed.map((a) => a.kind)).toEqual(names.map(() => 'virtual'))
  })
})

describe('chooseAddress', () => {
  const list = listLanAddresses(THIS_PC)
  const two = listLanAddresses({ Ethernet: [ipv4('192.168.1.10')], 'Wi-Fi': [ipv4('192.168.1.11')] })

  it('takes the only real adapter, even when a virtual one exists and whatever the route says', () => {
    expect(chooseAddress(list, null)?.address).toBe('192.168.1.136')
    expect(chooseAddress(list, '192.168.1.136')?.address).toBe('192.168.1.136')
  })

  it('takes the real adapter the PC reaches the network through when there are several', () => {
    expect(chooseAddress(two, '192.168.1.11')?.address).toBe('192.168.1.11')
    expect(chooseAddress(two, '192.168.1.10')?.address).toBe('192.168.1.10')
  })

  it('takes the first real adapter when there is no route, or the route is not on a real adapter', () => {
    expect(chooseAddress(two, null)?.address).toBe('192.168.1.10')
    expect(chooseAddress(list, '172.28.64.1')?.address).toBe('192.168.1.136')
  })

  it('never takes a virtual adapter', () => {
    const onlyVirtual = listLanAddresses({ 'vEthernet (WSLCore)': [ipv4('172.28.64.1')] })
    expect(chooseAddress(onlyVirtual, '172.28.64.1')).toBeNull()
  })

  it('has no answer when there is no private network', () => {
    expect(chooseAddress([], null)).toBeNull()
  })
})
