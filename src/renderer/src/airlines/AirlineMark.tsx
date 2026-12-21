/** An airline's square mark, the same in every list, chip and form. */
import type { Airline } from '@shared/ipc'

/** The saved picture or the airline's code on its own colour.
 * @param props Airline to identify, absent on Personal.
 * @returns The mark or nothing.
 */
export function AirlineMark({
  airline: a
}: {
  airline?: Pick<Airline, 'name' | 'colour' | 'logo' | 'iata'>
}): React.JSX.Element | null {
  if (!a) return null
  const rgb = a.colour?.match(/[a-f0-9]{2}/gi)?.map((hex) => parseInt(hex, 16))
  const light = rgb && rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114 > 140000
  return (
    <span
      title={a.name}
      className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary align-middle text-xs font-semibold text-primary-foreground"
      style={{ backgroundColor: a.colour ?? undefined, color: rgb ? (light ? 'black' : 'white') : undefined }}
    >
      {a.logo ? (
        <img className="size-full" src={a.logo} alt="" />
      ) : (
        a.iata || a.name.slice(0, 2).toUpperCase()
      )}
    </span>
  )
}
