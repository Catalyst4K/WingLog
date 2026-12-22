/** Where the route profile's step climb labels go (v2-polish step 5): in a row above the chart, each over its arrow, none over another. */

/** The width of one character of the labels' 11 px mono face, px. */
const CHAR_PX = 6.6
/** The least space between two labels, px. */
const GAP_PX = 6

/** One label's place in the row. */
export interface PlacedLabel {
  leftPx: number
  widthPx: number
  /** False when it has no room beside the label before it: it is shown only while its arrow is pointed at, focused or tapped. */
  inline: boolean
}

/**
 * Places the labels in route order, each centred over its arrow and moved in from the row's ends where it would be cut off.
 *
 * @param labels Each label's text and where its arrow is, as a share (0 to 1) of the row's width, in route order.
 * @param rowPx The row's width.
 * @returns A place for each label, in the same order.
 */
export function placeStepLabels(labels: { text: string; at: number }[], rowPx: number): PlacedLabel[] {
  let taken = -GAP_PX
  return labels.map((label) => {
    const widthPx = Math.ceil(label.text.length * CHAR_PX)
    const leftPx = Math.max(0, Math.min(label.at * rowPx - widthPx / 2, rowPx - widthPx))
    const inline = widthPx <= rowPx && leftPx >= taken + GAP_PX
    if (inline) taken = leftPx + widthPx
    return { leftPx, widthPx, inline }
  })
}

/**
 * @param a A place.
 * @param b Another.
 * @returns True when the two would be drawn over each other.
 */
export function labelsOverlap(a: PlacedLabel, b: PlacedLabel): boolean {
  return a.leftPx < b.leftPx + b.widthPx + GAP_PX && b.leftPx < a.leftPx + a.widthPx + GAP_PX
}
