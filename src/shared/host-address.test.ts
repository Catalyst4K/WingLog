import { describe, expect, it } from 'vitest'
import { isHomeNetworkAddress, parseHostAddress } from './host-address'

describe('parseHostAddress', () => {
  it('accepts a private address with a port, however it was copied', () => {
    expect(parseHostAddress('192.168.1.20:5051')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('  http://192.168.1.20:5051/  ')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('ws://10.0.0.7:49321/live')).toBe('10.0.0.7:49321')
    expect(parseHostAddress('172.16.4.2:80')).toBe('172.16.4.2:80')
    expect(parseHostAddress('172.31.255.255:65535')).toBe('172.31.255.255:65535')
    expect(parseHostAddress('169.254.10.10:5051')).toBe('169.254.10.10:5051')
    expect(parseHostAddress('127.0.0.1:5051')).toBe('127.0.0.1:5051')
  })

  it('forgives a stray space and a trailing dot', () => {
    expect(parseHostAddress('192.168.1.20 :5051')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('192.168.1.20: 5051')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('192.168.1.20.:5051')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('192.168.1.20:5051.')).toBe('192.168.1.20:5051')
    expect(parseHostAddress('http://192.168.1.20:5051/live/')).toBe('192.168.1.20:5051')
  })

  it('refuses a number written with a leading zero, which the socket would read as octal and take for another computer', () => {
    for (const text of ['192.168.001.020:5051', '010.0.0.1:5051', '172.016.0.1:5051', '192.168.01.08:5051']) {
      expect(parseHostAddress(text), text).toBeNull()
    }
    expect(parseHostAddress('10.0.0.1:5051')).toBe('10.0.0.1:5051')
  })

  it('refuses a name, with or without a port: pairing is by the numbers only', () => {
    for (const text of [
      'simpc:5051',
      'localhost:5051',
      'SIM-PC.local:5051',
      'simpc.lan:5051',
      'simpc.local'
    ]) {
      expect(parseHostAddress(text), text).toBeNull()
    }
  })

  it('refuses an address on the internet', () => {
    expect(parseHostAddress('8.8.8.8:5051')).toBeNull()
    expect(parseHostAddress('172.32.0.1:5051')).toBeNull()
    expect(parseHostAddress('192.169.1.1:5051')).toBeNull()
    expect(parseHostAddress('example.com:5051')).toBeNull()
    expect(parseHostAddress('simpc.example.org:5051')).toBeNull()
  })

  it('refuses what is not an address with a port', () => {
    expect(parseHostAddress('')).toBeNull()
    expect(parseHostAddress('192.168.1.20')).toBeNull()
    expect(parseHostAddress('192.168.1.20:0')).toBeNull()
    expect(parseHostAddress('192.168.1.20:70000')).toBeNull()
    expect(parseHostAddress('192.168.1.300:5051')).toBeNull()
    expect(parseHostAddress('192.168.1.20:5051/path')).toBeNull()
    expect(parseHostAddress('[fe80::1]:5051')).toBeNull()
    expect(parseHostAddress('user@192.168.1.20:5051')).toBeNull()
    expect(parseHostAddress('192.168.1.20..:5051')).toBeNull()
    expect(parseHostAddress('192.168.1:5051')).toBeNull()
  })
})

describe('isHomeNetworkAddress (audit L8)', () => {
  it.each(['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.20', '169.254.10.10', '127.0.0.1'])(
    'accepts %s',
    (address) => {
      expect(isHomeNetworkAddress(address)).toBe(true)
    }
  )

  it.each([
    '8.8.8.8',
    '172.32.0.1',
    '192.169.1.1',
    '256.1.1.1',
    '::1',
    'fe80::1',
    'fd12:3456:789a::5',
    '::ffff:192.168.1.5',
    'simpc',
    'simpc.local',
    ''
  ])('refuses %s', (address) => {
    expect(isHomeNetworkAddress(address)).toBe(false)
  })
})
