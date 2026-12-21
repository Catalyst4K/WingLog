/** Validation for stored PNG logos crossing the sync or second-screen boundary. */
export const AIRLINE_LOGO_MAX_BYTES = 80_000
export const AIRLINE_LOGO_MAX_CHARS =
  'data:image/png;base64,'.length + 4 * Math.ceil(AIRLINE_LOGO_MAX_BYTES / 3)

/**
 * @param value The proposed stored logo.
 * @returns Whether it is a bounded PNG data URL with valid dimensions.
 */
export function storedAirlineLogo(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > AIRLINE_LOGO_MAX_CHARS) return false
  const prefix = 'data:image/png;base64,'
  if (!value.startsWith(prefix)) return false
  const encoded = value.slice(prefix.length)
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length < 33 || bytes.length > AIRLINE_LOGO_MAX_BYTES || bytes.toString('base64') !== encoded)
    return false
  return (
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(16) <= 128 &&
    bytes.readUInt32BE(20) > 0 &&
    bytes.readUInt32BE(20) <= 128
  )
}
