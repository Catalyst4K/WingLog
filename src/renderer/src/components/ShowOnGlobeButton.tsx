/** The explicit row action used on touch screens and available from the keyboard. */

import { Globe2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/**
 * @param props The action to centre the globe without opening the row.
 * @returns A globe button when the row has a mapped location.
 */
export function ShowOnGlobeButton(props: { onShow?: () => void }): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!props.onShow) return null
  return (
    <button
      type="button"
      aria-label={t('lists.showOnGlobe')}
      title={t('lists.showOnGlobe')}
      className="pointer-events-none absolute ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded opacity-0 focus:pointer-events-auto focus:relative focus:opacity-100 focus-visible:ring-2 max-[1079px]:pointer-events-auto max-[1079px]:relative max-[1079px]:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:relative any-pointer-coarse:opacity-100"
      onClick={(event) => {
        event.stopPropagation()
        props.onShow?.()
      }}
    >
      <Globe2 aria-hidden="true" className="size-4" />
    </button>
  )
}
