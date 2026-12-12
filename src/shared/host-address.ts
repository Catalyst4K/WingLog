/**
 * The address of the sim PC's WingLog, as a person types it from the host's Add a device step (multi-device.md, Part 2, in the WingLog
 * plans). A client only ever connects to a computer on the home network, named by its numbers: a private IPv4 address or this computer,
 * never an address on the internet and never a name (pairing by name was dropped: desk-test-2026-12-07.md step 1). Pure so each case is
 * tested without a network.
 */

/**
 * @param address One address, as text.
 * @returns True for an IPv4 address of 10.x.x.x, 172.16-31.x.x, 192.168.x.x, 169.254.x.x (link-local) or 127.x.x.x (this computer),
 *   written plainly: a number with a leading zero is refused, since the socket would read it as octal and connect somewhere else.
 */
export function isHomeNetworkAddress(address: string): boolean {
  const parts = address.split('.')
  if (parts.length !== 4 || !parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part))) return false
  const [a, b] = parts.map(Number) as [number, number, number, number]
  if (parts.some((part) => Number(part) > 255)) return false
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  )
}

/**
 * Reads what was typed into the address field. A stray space, a trailing dot, `http://` and the `/live` path are forgiven.
 *
 * @param text The address: `192.168.1.20:5051`, or the page address the host shows (`http://192.168.1.20:5051/`).
 * @returns The `host:port` to connect to, or null when it is not a home-network IPv4 address with a port.
 */
export function parseHostAddress(text: string): string | null {
  const bare = text
    .replace(/\s+/g, '')
    .replace(/^(https?|wss?):\/\//i, '')
    .replace(/\/+$/, '')
    .replace(/\/live$/i, '')
    .replace(/\.$/, '')
  const match = /^([\d.]+?)\.?:(\d{1,5})$/.exec(bare)
  if (!match) return null
  const host = match[1] as string
  const port = Number(match[2])
  if (port < 1 || port > 65535) return null
  return isHomeNetworkAddress(host) ? `${host}:${port}` : null
}
