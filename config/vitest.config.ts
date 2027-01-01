import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Two projects: 'unit' is the original main-process/shared/pure-logic suite (node
// environment, .test.ts only); 'renderer' is real React component/integration tests (jsdom,
// .test.tsx) added for docs/plans/test-coverage.md (winglog-backend) — kept separate
// rather than one shared config because jsdom has real per-test overhead a hundred pure
// main-process tests shouldn't pay, and because a renderer test needs setupFiles
// (@testing-library/jest-dom matchers) the unit suite has no use for.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer/src'),
      '@': resolve('src/renderer/src')
    }
  },
  // Mirrors electron.vite.config.ts's own `define` for this build-time flag (src/shared/
  // build-flags.d.ts) — without it, any test that imports SettingsView.tsx throws a
  // ReferenceError the moment the module evaluates, since `__WINGLOG_CLOUD_SYNC_ENABLED__`
  // is a bare global identifier the bundler is expected to substitute, not a real export.
  // Fixed at `true` (the "electron-vite dev"/Callum's-own-machine value) so the cloud-sync
  // card's real UI is exercised in tests rather than permanently dark; the off-build's
  // branch is narrowly `v8 ignore`d at its two call sites in SettingsView.tsx instead, since
  // a single test run can't hold both literal values of a define at once.
  // The dev-build flag is false here, as in every normal build: tests see the app as users
  // get it. The dev build's own code is tested directly (src/main/diagnostics/).
  define: {
    __WINGLOG_CLOUD_SYNC_ENABLED__: JSON.stringify(true),
    __WINGLOG_MULTI_DEVICE__: JSON.stringify(true),
    __WINGLOG_DEV_BUILD__: JSON.stringify(false),
    __WINGLOG_BUILD_LABEL__: JSON.stringify(null),
    __WINGLOG_BUILD_COMMIT__: JSON.stringify(null)
  },
  test: {
    // Behind the test progress window (a local tool that sets TESTWATCH), show each file as it ends. Vitest hides the files that pass
    // from an AI session, so the window would have nothing to count until the end.
    ...(process.env.TESTWATCH ? { reporters: ['default'], silent: 'passed-only' as const } : {}),
    // Under coverage the suite is slow enough that tests which take a few seconds idle can pass 5 s when another heavy file shares the machine
    // (the taxi suite, scripts/sim/taxi-suite.test.ts): a timeout there says nothing about the code.
    testTimeout: 15_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
          setupFiles: ['./config/vitest.setup.unit.ts']
        }
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['src/renderer/**/*.test.tsx', 'src/lan-client/**/*.test.tsx'],
          setupFiles: ['./config/vitest.setup.renderer.ts']
        }
      }
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Wiring/vendored, not business logic — see docs/plans/test-coverage.md
      // (winglog-backend) for why each of these is excluded rather than tested:
      // Electron bootstrap and preload have no logic of their own to unit-test (every real
      // effect they trigger is covered by the Playwright acceptance suite instead); the
      // renderer's own entrypoint is React bootstrap; components/ui/** is vendored shadcn,
      // not authored in this repo.
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/main/index.ts',
        // electron-updater's configuration; the logic around it is update-install.ts.
        'src/main/updates/updater-engine.ts',
        // The real Tray and Menu; the logic around them is TrayController.ts.
        'src/main/window/electron-tray.ts',
        // Names the trace worker's built file for new Worker(); the worker's logic is trace-worker.ts and worker-trace-runner.ts.
        'src/main/taxi/create-trace-worker.ts',
        'src/preload/index.ts',
        'src/renderer/src/main.tsx',
        'src/lan-client/main.tsx',
        'src/renderer/src/components/ui/**'
      ],
      // A ratchet, not the end goal — winglog-backend's docs/plans/test-coverage.md
      // targets 100% (of business logic; see the `exclude` list above), but setting that
      // as the enforced threshold before the work to get there is done would break `npm
      // test` for every unrelated change in the meantime. Raise these numbers at the end
      // of each phase as real coverage improves (never lower them to make a red build
      // green) until they reach 100 in the final phase. Phase 1 baseline, 2026-09-11:
      // 49.64/40.85/39.19/50.72. After Phase 2 (main-process gaps closed): 57.17/48/
      // 46.23/58.2. After Phase 3's first batch (units.ts/dispatch-time.ts, plus
      // AirlineLogo/NavigraphLogo/AircraftPhoto/SortableHead/Combobox components and the
      // useSortable/useConfirm/useResetSignal hooks), same day: 59.32/49.79/50.05/60.4.
      // Consolidated bump once all 5 of Phase 3's remaining parallel batches merged
      // (small-components, forms-views, dispatch-settings, app-flightmap, logbook):
      // 97.01/91.77/96.42/98.32 — floored a couple of points below that so a one-line
      // nondeterministic dip (recharts/maplibre-gl mock timing under load, see App.test.tsx/
      // FlightMap.test.tsx/LogbookView.test.tsx's own notes on this) doesn't flip this red on
      // an unrelated PR. Remaining real gaps, not chased further this phase — diminishing
      // returns relative to the ground already covered: recharts' tick-formatter/tooltip
      // callbacks (LogbookView.tsx) and a few other components' own tick-formatter callbacks,
      // none of which execute without a real ResizeObserver-driven layout in a real browser;
      // App.tsx's onPlanned/onFlightEnded callbacks, which need a full Dispatch-to-flying or
      // Track-finish flow driven through real child views. Phase 4 (Playwright acceptance)
      // and Phase 5 (CI enforcement at 100%) are what's left of this plan.
      thresholds: {
        statements: 97,
        branches: 92,
        functions: 96,
        lines: 98
      }
    }
  }
})
