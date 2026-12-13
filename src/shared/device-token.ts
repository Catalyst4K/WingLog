/** The shape of a device token (the sim PC makes them: 32 random bytes, base64url, 43 characters), checked on both sides of the link. */

/** A device token: URL-safe base64, at most 64 characters. */
export const DEVICE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/**
 * @param value Something said to be a device token, from the other side of the link.
 * @returns True when it has a token's shape, so it can go in a header: no space, CR or LF, and not too long.
 */
export function isDeviceToken(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_TOKEN_PATTERN.test(value)
}
