/** An airline's chosen picture as its square logo: the whole picture, fitted, with the rest of the square transparent. */
import { nativeImage, type NativeImage } from 'electron'

/** The logo's width and height in pixels. */
const LOGO_SIDE = 128
const BYTES_PER_PIXEL = 4

/**
 * The size a picture takes to fit inside a square, keeping its shape.
 *
 * @param width The picture's width.
 * @param height The picture's height.
 * @param side The square's side.
 * @returns Its fitted size, each at least one pixel.
 */
export function fittedSize(width: number, height: number, side: number): { width: number; height: number } {
  const scale = side / Math.max(width, height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Centres a bitmap on a transparent square.
 *
 * @param bitmap Four bytes a pixel, row by row.
 * @param size The bitmap's width and height; neither is larger than the square.
 * @param size.width The bitmap's width.
 * @param size.height The bitmap's height.
 * @param side The square's side.
 * @returns The square's bitmap; all zeros (transparent) around the picture.
 */
export function onTransparentSquare(
  bitmap: Buffer,
  { width, height }: { width: number; height: number },
  side: number
): Buffer {
  const square = Buffer.alloc(side * side * BYTES_PER_PIXEL)
  const left = Math.floor((side - width) / 2)
  const top = Math.floor((side - height) / 2)
  const row = width * BYTES_PER_PIXEL
  for (let y = 0; y < height; y++)
    bitmap.copy(square, ((top + y) * side + left) * BYTES_PER_PIXEL, y * row, (y + 1) * row)
  return square
}

/**
 * @param image The chosen picture.
 * @returns The logo as a PNG.
 */
export function airlineLogoPng(image: NativeImage): Buffer {
  const { width, height } = image.getSize()
  const size = fittedSize(width, height, LOGO_SIDE)
  const fitted = image.resize({ ...size, quality: 'best' })
  const square = onTransparentSquare(fitted.toBitmap(), size, LOGO_SIDE)
  return nativeImage.createFromBitmap(square, { width: LOGO_SIDE, height: LOGO_SIDE }).toPNG()
}
