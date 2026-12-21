import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LandingScoreCategory } from '@shared/ipc'
import i18n from './i18n'
import { LandingScoreBreakdownDialog } from './LandingScoreBreakdownDialog'

const IDEAL_TOLERANCE: Record<
  string,
  { ideal: number; tolerance: number; toleranceShort?: number; toleranceLong?: number }
> = {
  verticalSpeed: { ideal: 120, tolerance: 360 },
  gForce: { ideal: 1, tolerance: 1 },
  pitch: { ideal: -4, tolerance: 8 },
  bank: { ideal: 0, tolerance: 8 },
  crab: { ideal: 0, tolerance: 9 },
  // Asymmetric since — toleranceShort (toward the threshold) and toleranceLong
  // (toward the far touchdown-zone marker, same value as `tolerance`).
  distanceFromAimingPoint: { ideal: 0, tolerance: 500, toleranceShort: 400, toleranceLong: 500 },
  centrelineOffset: { ideal: 0, tolerance: 12.5 }
}

function makeCategories(
  overrides: Partial<Record<string, number | null>> = {},
  dangerousPenalties: Partial<Record<string, number>> = {}
): LandingScoreCategory[] {
  const base: Record<string, number | null> = {
    verticalSpeed: 90,
    gForce: 95,
    pitch: 90,
    bank: 95,
    crab: 90,
    distanceFromAimingPoint: 85,
    centrelineOffset: 90,
    ...overrides
  }
  const labels: Record<string, string> = {
    verticalSpeed: 'Vertical speed',
    gForce: 'G-force',
    pitch: 'Pitch',
    bank: 'Bank',
    crab: 'Crab',
    distanceFromAimingPoint: 'Distance from aiming point',
    centrelineOffset: 'Centreline offset'
  }
  return Object.keys(base).map((key) => ({
    key: key as LandingScoreCategory['key'],
    label: labels[key],
    score: base[key],
    ideal: base[key] === null ? null : IDEAL_TOLERANCE[key].ideal,
    tolerance: base[key] === null ? null : IDEAL_TOLERANCE[key].tolerance,
    toleranceShort: base[key] === null ? null : (IDEAL_TOLERANCE[key].toleranceShort ?? null),
    toleranceLong: base[key] === null ? null : (IDEAL_TOLERANCE[key].toleranceLong ?? null),
    dangerousPenalty: dangerousPenalties[key] ?? 0
  }))
}

describe('LandingScoreBreakdownDialog', () => {
  // i18n is a global singleton — every test in this file (and the app-wide default) assumes
  // English unless a test explicitly changes it, so it must never leak into another test.
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('renders the title and per-category info label in the active i18next language, not a hardcoded English string', async () => {
    await i18n.changeLanguage('de')
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={82}
        categories={makeCategories()}
        unit="ft"
        trigger={<button type="button">Öffnen</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Öffnen' }))
    expect(screen.getByText('Landungswertung — 82/100')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Was ist ideal für Vertical speed?' })).toBeInTheDocument()
  })

  it('opens from its trigger and shows the overall score', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={82}
        categories={makeCategories()}
        unit="ft"
        trigger={<button type="button">View breakdown</button>}
      />
    )
    expect(screen.queryByText(/Landing score breakdown/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'View breakdown' }))
    expect(screen.getByText('Landing score breakdown — 82/100')).toBeInTheDocument()
  })

  it('shows each category as a plain rating out of 10, not a weighted deduction', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={90}
        categories={makeCategories({ verticalSpeed: 100, crab: 30 })}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))

    const verticalSpeedRow = screen.getByText('Vertical speed').closest('dt')!.nextElementSibling!
    expect(verticalSpeedRow.textContent).toBe('10 / 10')

    const crabRow = screen.getByText('Crab').closest('dt')!.nextElementSibling!
    expect(crabRow.textContent).toBe('3 / 10') // 30 -> round(30/10) = 3
  })

  it('shows N/A for a category with no runway match, not a fabricated deduction', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={70}
        categories={makeCategories({ centrelineOffset: null, distanceFromAimingPoint: null, crab: null })}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))

    expect(screen.getAllByText('N/A')).toHaveLength(3)
  })

  it('flags a category below the bad threshold with a warning icon, not one just short of perfect', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={60}
        categories={makeCategories({ crab: 20, pitch: 90 })}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))

    const crabRow = screen.getByText('Crab').closest('dt')!
    const pitchRow = screen.getByText('Pitch').closest('dt')!
    expect(crabRow.querySelector('svg.text-destructive')).not.toBeNull()
    expect(pitchRow.querySelector('svg.text-destructive')).toBeNull()
  })

  it.each([
    ['pt-BR', 1, '1 ponto.'],
    ['pt-BR', 2, '2 pontos.'],
    ['nl-BE', 1, '1 punt.'],
    ['nl-BE', 5, '5 punten'],
    ['nl-NL', 1, '1 punt.'],
    ['nl-NL', 2, '2 punten'],
    ['uk', 21, 'штраф (−21)'],
    ['ru', 11, '11 очков'],
    ['ru', 21, '21 очко'],
    ['ru', 2, '2 очка']
  ] as const)('renders the %s penalty for %i points', async (locale, penalty, expected) => {
    await i18n.changeLanguage(locale)
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={20}
        categories={makeCategories({ verticalSpeed: 0 }, { verticalSpeed: penalty })}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('dialog')).toHaveTextContent(expected)
  })

  it('shows a dangerous-exceedance penalty note naming the exceeding category and its own scaled penalty', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={20}
        categories={makeCategories({ verticalSpeed: 0 }, { verticalSpeed: 6 })}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText(/Safe limit exceeded: Vertical speed — a 6-point penalty/)).toBeInTheDocument()
    const verticalSpeedRow = screen.getByText('Vertical speed').closest('dt')!
    const badge = verticalSpeedRow.querySelector('[data-slot="badge"]')
    expect(badge).not.toBeNull()
    expect(badge!.textContent).toBe('Dangerous (-6)')
  })

  it('names every dangerous category and sums their own scaled penalties into the total', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={0}
        categories={makeCategories(
          { crab: 0, distanceFromAimingPoint: 0 },
          { crab: 3, distanceFromAimingPoint: 2 }
        )}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(
      screen.getByText(/Safe limit exceeded: Crab, Distance from aiming point — a 5-point penalty/)
    ).toBeInTheDocument()
  })

  it('shows no penalty note or badge for an ordinary landing', async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={90}
        categories={makeCategories()}
        unit="ft"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.queryByText(/Safe limit exceeded/)).not.toBeInTheDocument()
    expect(screen.queryByText('Dangerous')).not.toBeInTheDocument()
  })

  it("opens a per-category info popover showing that flight's real ideal/tolerance", async () => {
    const user = userEvent.setup()
    render(
      <LandingScoreBreakdownDialog
        overall={90}
        categories={makeCategories()}
        unit="m"
        trigger={<button type="button">Open</button>}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.queryByText(/touchdown-zone marking extent/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: "What's ideal for Distance from aiming point?" }))
    expect(
      screen.getByText(
        /Score reaches 0 at the threshold \(400 m short of the aiming point\) or at 500 m past it — this runway's own real touchdown-zone marking extent\./
      )
    ).toBeInTheDocument()
  })
})
