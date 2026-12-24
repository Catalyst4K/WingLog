/**
 * The globe's shaded terrain (docs globe-look.md, step 2): a flat picture of the world's relief, wrapped round the globe by the graphics
 * card and laid over the land. `relief.webp` is Natural Earth's 1:50m shaded relief (public domain), made smaller. Without WebGL2, without
 * the picture, or after the graphics card drops the context, nothing is drawn and the land stays flat.
 */

import { lazy } from '@shared/lazy'
import { reportError } from '../report-error'
import type { GlobeFrame } from './globe-geometry'
import type { GlobePalette } from './globe-palette'
import reliefUrl from './relief.webp'

const RAD_PER_DEG = Math.PI / 180

/** One triangle that covers the globe's square; `q` runs from -1 to 1 across it, y up. */
const VERTEX_SHADER = `#version 300 es
out vec2 q;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  q = corner * 2.0 - 1.0;
  gl_Position = vec4(q, 0.0, 1.0);
}`

/**
 * Each pixel: its place on the globe (the inverse of d3's rotation), the relief there, and black or white over the land as that is darker or
 * lighter than flat ground (206 of 255 in the picture). The relief fades out towards the globe's edge, where it would be squeezed to noise.
 */
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 q;
out vec4 colour;
uniform sampler2D relief;
uniform vec2 rotation;
uniform vec2 strength;
uniform float detail;
const float PI = 3.14159265;
const float FLAT_GROUND = 206.0 / 255.0;
void main() {
  float d = dot(q, q);
  if (d > 1.0) discard;
  float z = sqrt(1.0 - d);
  float lat = asin(clamp(q.y * cos(rotation.y) - z * sin(rotation.y), -1.0, 1.0));
  float lon = atan(q.x, z * cos(rotation.y) + q.y * sin(rotation.y)) - rotation.x;
  vec2 place = vec2(fract(lon / (2.0 * PI) + 0.5), 0.5 - lat / PI);
  float slope = (textureLod(relief, place, detail).r - FLAT_GROUND) * smoothstep(0.0, 0.35, z);
  float shadow = min(max(-slope, 0.0) * strength.x, 0.75);
  float highlight = min(max(slope, 0.0) * strength.y, 0.6);
  colour = slope < 0.0 ? vec4(vec3(0.04, 0.07, 0.14) * shadow, shadow) : vec4(highlight);
}`

/** The part of the globe a window shows, in device pixels: where it goes on the page, and the globe's square measured from its corner. */
export interface ReliefWindow {
  left: number
  top: number
  width: number
  height: number
  /** The globe's square, as WebGL's viewport takes it: from the window's bottom left, y up. */
  ball: { x: number; y: number; side: number }
}

/**
 * Works out the part of the globe in view, so a globe zoomed past the window costs no more than the window.
 *
 * @param frame Where the globe is, in CSS pixels.
 * @param size The canvas's size, in CSS pixels.
 * @param size.width Its width.
 * @param size.height Its height.
 * @param ratio Device pixels to one CSS pixel.
 * @returns The part in view, or null when none of it is.
 */
export function reliefWindow(
  frame: Pick<GlobeFrame, 'cx' | 'cy' | 'r'>,
  size: { width: number; height: number },
  ratio: number
): ReliefWindow | null {
  const ballLeft = Math.round((frame.cx - frame.r) * ratio)
  const ballTop = Math.round((frame.cy - frame.r) * ratio)
  const side = Math.round(frame.r * 2 * ratio)
  const left = Math.max(0, ballLeft)
  const top = Math.max(0, ballTop)
  const right = Math.min(Math.round(size.width * ratio), ballLeft + side)
  const bottom = Math.min(Math.round(size.height * ratio), ballTop + side)
  if (right <= left || bottom <= top) return null
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    ball: { x: ballLeft - left, y: bottom - (ballTop + side), side }
  }
}

/** The WebGL objects a frame needs. */
interface Program {
  gl: WebGL2RenderingContext
  rotation: WebGLUniformLocation | null
  strength: WebGLUniformLocation | null
  detail: WebGLUniformLocation | null
}

/** Draws the terrain; one is shared by every globe, since a page has only so many WebGL contexts. */
export class GlobeRelief {
  private readonly canvas = document.createElement('canvas')
  private readonly image = new Image()
  private readonly listeners = new Set<() => void>()
  private program: Program | null = null

  constructor() {
    this.canvas.addEventListener('webglcontextlost', (event) => {
      // Without this the browser never gives the context back.
      event.preventDefault()
      this.program = null
      this.tellListeners()
    })
    this.canvas.addEventListener('webglcontextrestored', () => this.start())
    this.image.onload = () => this.start()
    this.image.onerror = () => reportError('globe: load the terrain', new Error('the picture did not load'))
    this.image.src = reliefUrl
  }

  /**
   * Listens for the terrain becoming ready, or going.
   *
   * @param listener Called each time, to draw the globe again.
   * @returns Stops listening.
   */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Draws the terrain over the globe; the caller clips it to the land.
   *
   * @param ctx The page's canvas, scaled for the device pixel ratio.
   * @param frame Where the globe is and how it is turned.
   * @param size The canvas's size, in CSS pixels.
   * @param size.width Its width.
   * @param size.height Its height.
   * @param palette The globe's colours, for the terrain's strength.
   * @returns Whether it was drawn: false leaves the land flat.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    frame: GlobeFrame,
    size: { width: number; height: number },
    palette: Pick<GlobePalette, 'reliefShadow' | 'reliefHighlight'>
  ): boolean {
    const ratio = window.devicePixelRatio || 1
    const part = reliefWindow(frame, size, ratio)
    if (!this.program || !part) return false
    const { gl, rotation, strength, detail } = this.program
    if (this.canvas.width !== part.width || this.canvas.height !== part.height) {
      this.canvas.width = part.width
      this.canvas.height = part.height
    }
    gl.viewport(part.ball.x, part.ball.y, part.ball.side, part.ball.side)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(rotation, frame.rotation[0] * RAD_PER_DEG, frame.rotation[1] * RAD_PER_DEG)
    gl.uniform2f(strength, palette.reliefShadow, palette.reliefHighlight)
    // How many of the picture's pixels one screen pixel covers at the globe's middle, as a mipmap level.
    gl.uniform1f(detail, Math.max(0, Math.log2(this.image.naturalWidth / (Math.PI * part.ball.side))))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    ctx.drawImage(this.canvas, part.left / ratio, part.top / ratio, part.width / ratio, part.height / ratio)
    return true
  }

  /** Sets WebGL up, now that the picture is here or the context is back. A failure is logged and leaves the land flat. */
  private start(): void {
    try {
      this.program = createProgram(this.canvas, this.image)
    } catch (error) {
      this.program = null
      reportError('globe: set up the terrain', error)
    }
    this.tellListeners()
  }

  private tellListeners(): void {
    for (const listener of this.listeners) listener()
  }
}

/** The one terrain, made when a globe first shows. */
export const globeRelief = lazy(() => new GlobeRelief())

/**
 * Compiles the shaders and hands the picture to the graphics card.
 *
 * @param canvas The canvas the terrain is drawn on.
 * @param image The loaded picture.
 * @returns What a frame needs.
 * @throws When WebGL2 is missing, the card can't hold the picture, or a shader doesn't compile.
 */
function createProgram(canvas: HTMLCanvasElement, image: HTMLImageElement): Program {
  const gl = canvas.getContext('webgl2')
  if (!gl) throw new Error('no WebGL2')
  if (Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) < image.naturalWidth)
    throw new Error('the graphics card takes no picture this large')
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('no shader')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) || 'the shaders did not link')
  gl.useProgram(program)

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  // The picture's greys as they are stored, whatever colour profile the browser would apply, one byte each.
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  // The picture meets itself at the date line, and stops at the poles.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return {
    gl,
    rotation: gl.getUniformLocation(program, 'rotation'),
    strength: gl.getUniformLocation(program, 'strength'),
    detail: gl.getUniformLocation(program, 'detail')
  }
}
