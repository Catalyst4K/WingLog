/** The landing score breakdown dialog. */

import { Fragment } from 'react'
import { Info, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LandingDistanceUnit, LandingScoreCategory } from '@shared/ipc'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { describeCategoryTolerance, formatCategoryScore, isCategoryBad } from './landing-score-ui'

/**
 * Logbook's landing-score breakdown popup — lets Callum
 * see exactly which of the score's 7 inputs pulled it down, not just the combined number.
 * Triggered from LandingCard's own "Score breakdown" header button.
 *
 * @param props The overall score, its categories, the distance unit and the button that opens it.
 * @returns The element.
 */
export function LandingScoreBreakdownDialog(props: {
  overall: number
  categories: LandingScoreCategory[]
  unit: LandingDistanceUnit
  trigger: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const nameOf = (category: LandingScoreCategory): string =>
    t(`landingScoreBreakdown.category.${category.key}`)
  const dangerousCategories = props.categories.filter((category) => category.dangerousPenalty > 0)
  const totalDangerPenalty = dangerousCategories.reduce((sum, category) => sum + category.dangerousPenalty, 0)
  return (
    <Dialog>
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('landingScoreBreakdown.title', { score: props.overall })}</DialogTitle>
        </DialogHeader>
        {dangerousCategories.length > 0 && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {t('landingScoreBreakdown.dangerousBanner', {
              list: dangerousCategories.map(nameOf).join(', '),
              count: totalDangerPenalty,
              penalty: totalDangerPenalty
            })}
          </p>
        )}
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
          {props.categories.map((category) => (
            <Fragment key={category.key}>
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                {isCategoryBad(category.score) && (
                  <TriangleAlert className="size-3.5 text-destructive" aria-hidden="true" />
                )}
                {nameOf(category)}
                {category.dangerousPenalty > 0 && (
                  <Badge variant="destructive">
                    {t('landingScoreBreakdown.dangerousBadge', { penalty: category.dangerousPenalty })}
                  </Badge>
                )}
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="cursor-pointer text-muted-foreground/60 hover:text-foreground"
                      aria-label={t('landingScoreBreakdown.whatsIdealFor', { label: nameOf(category) })}
                    >
                      <Info className="size-3.5" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent>
                    {describeCategoryTolerance(
                      t,
                      category.key,
                      category.ideal,
                      category.tolerance,
                      props.unit,
                      category.toleranceShort,
                      category.toleranceLong
                    )}
                  </PopoverContent>
                </Popover>
              </dt>
              <dd
                className={cn(
                  'text-right font-mono tabular-nums',
                  isCategoryBad(category.score) ? 'text-destructive' : 'text-foreground'
                )}
              >
                {formatCategoryScore(t, category.score)}
                {category.score !== null && (
                  <span className="text-muted-foreground">{t('landingScoreBreakdown.outOfTen')}</span>
                )}
              </dd>
            </Fragment>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
