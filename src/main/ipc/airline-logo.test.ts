import { describe, expect, it, vi } from 'vitest'

const made = vi.hoisted(() => ({ bitmap: Buffer.alloc(0) as Buffer, size: { width: 0, height: 0 } }))
vi.mock('electron', () => ({
  nativeImage: {
    createFromBitmap: (bitmap: Buffer, size: { width: number; height: number }) => {
      made.bitmap = bitmap
      made.size = size
      return { toPNG: () => Buffer.from('png') }
    }
  }
}))

import { airlineLogoPng, fittedSize, onTransparentSquare } from './airline-logo'

describe('an airline logo', () => {
  it.each([
    [600, 200, { width: 128, height: 43 }],
    [200, 600, { width: 43, height: 128 }],
    [64, 64, { width: 128, height: 128 }],
    [4000, 1, { width: 128, height: 1 }]
  ])('fits a %i x %i picture whole inside the square', (width, height, expected) => {
    expect(fittedSize(width, height, 128)).toEqual(expected)
  })

  it('centres a wide bitmap, with transparent rows above and below', () => {
    const red = Buffer.from([0, 0, 255, 255])
    const wide = Buffer.concat([red, red, red, red])
    const square = onTransparentSquare(wide, { width: 4, height: 1 }, 4)
    expect([...square.subarray(0, 16)]).toEqual(Array(16).fill(0))
    expect(square.subarray(16, 32)).toEqual(wide)
    expect([...square.subarray(32)]).toEqual(Array(32).fill(0))
  })

  it('centres a tall bitmap, with transparent columns at each side', () => {
    const pixel = (n: number): Buffer => Buffer.alloc(4, n)
    const tall = Buffer.concat([pixel(1), pixel(2), pixel(3)])
    const square = onTransparentSquare(tall, { width: 1, height: 3 }, 3)
    expect(square).toEqual(Buffer.concat([0, 1, 0, 0, 2, 0, 0, 3, 0].map((value) => pixel(value))))
  })

  it('resizes without cropping and hands the padded square to the PNG encoder', () => {
    const resize = vi.fn(() => ({ toBitmap: () => Buffer.alloc(128 * 43 * 4, 7) }))
    const png = airlineLogoPng({ getSize: () => ({ width: 600, height: 200 }), resize } as never)
    expect(png.toString()).toBe('png')
    expect(resize).toHaveBeenCalledWith({ width: 128, height: 43, quality: 'best' })
    expect(made.size).toEqual({ width: 128, height: 128 })
    expect(made.bitmap.length).toBe(128 * 128 * 4)
    expect(made.bitmap[0]).toBe(0)
    expect(made.bitmap[64 * 128 * 4]).toBe(7)
  })
})
