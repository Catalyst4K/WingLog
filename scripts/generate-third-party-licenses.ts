/**
 * Generates THIRD-PARTY-LICENSES.md — the notice document shipped inside the packaged
 * app (see electron-builder.yml's `files`).
 *
 * Why this is generated rather than hand-maintained: several of the licences WingLog
 * depends on require the licence text and copyright notice to be *reproduced* in
 * distributions (MIT, BSD-3-Clause, Apache-2.0, ISC), and LGPL-3.0 requires rather more
 * than that (see the node-simconnect section it emits). A hand-written list silently goes
 * stale the first time a dependency is added or bumped, and the failure mode is a
 * licence violation rather than a broken build.
 *
 * Run `npm run licenses:generate` after changing production dependencies, and commit the
 * result (a unit test, `src/main/third-party-licenses.test.ts`, fails if it's stale).
 * Every production package is walked, transitive ones included: electron-builder ships the
 * whole production `node_modules` tree, and the renderer bundle inlines transitive code
 * too. devDependencies are build-time tooling and don't ship. Electron itself is the
 * exception and is covered by a hand-written note, since electron-builder bundles its own
 * licence files into the app already.
 */
import { execSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface PackageManifest {
  name?: string
  version?: string
  license?: string
  repository?: string | { url?: string }
  author?: string | { name?: string }
  dependencies?: Record<string, string>
}

/** Licences that require their full text to be reproduced by anyone redistributing. */
const TEXT_REQUIRED = /^(MIT|ISC|BSD|Apache|LGPL|GPL|MPL)/i

function readManifest(path: string): PackageManifest {
  return JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
}

function repoUrl(repository: PackageManifest['repository']): string | undefined {
  const raw = typeof repository === 'string' ? repository : repository?.url
  if (!raw) return undefined
  // npm manifests use forms like "git+https://github.com/x/y.git" and "github:x/y".
  return raw
    .replace(/^git\+/, '')
    .replace(/\.git$/, '')
    .replace(/^github:/, 'https://github.com/')
}

/** Finds a package's bundled licence file — the filename is not standardised. */
function findLicenceText(dir: string): { filename: string; text: string } | undefined {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return undefined
  }
  const filename = entries.find((entry) => /^licen[cs]e/i.test(entry))
  if (!filename) return undefined
  try {
    return { filename, text: readFileSync(join(dir, filename), 'utf8').trim() }
  } catch {
    return undefined
  }
}

const HEADER = `# Third-party licences

WingLog itself is licensed under the GNU General Public License v3.0 — see
[\`LICENSE\`](./LICENSE). This document covers the third-party code and data distributed
*with* it, and the obligations that come with them.

**This file is generated** by \`npm run licenses:generate\` from the installed production
dependencies. Don't edit it by hand; edit \`scripts/generate-third-party-licenses.ts\`
and re-run.

---

## GNU LGPL v3.0: node-simconnect

WingLog's SimConnect layer depends on [node-simconnect][ns], which is licensed under
the **GNU Lesser General Public License, version 3 or later**. This is the one dependency
whose licence imposes obligations beyond attribution, so they're stated explicitly:

- **The library is used unmodified.** WingLog ships the published npm package as-is;
  no patches, no vendored fork.
- **It is dynamically loaded, not statically combined.** The build externalizes it
  (\`externalizeDepsPlugin\` in \`electron.vite.config.ts\`), so the packaged main process
  does a plain \`require("node-simconnect")\` at runtime.
- **It is replaceable.** The package is excluded from the app's asar archive
  (\`asarUnpack\` in \`electron-builder.yml\`), so it exists as ordinary files under
  \`resources/app.asar.unpacked/node_modules/node-simconnect/\` in an installed copy. A
  user may replace it with a modified or newer version of the library and run the result.
- **Corresponding source** for the exact version shipped is available from the upstream
  repository and from the npm registry, and on request from the copyright holder of
  WingLog at no charge.
- **The full LGPL v3.0 text** is reproduced below. LGPL v3.0 incorporates the terms of
  GPL v3.0 by reference; that text is in [\`LICENSE\`](./LICENSE).

[ns]: https://github.com/EvenAR/node-simconnect

`

const DATA_INTRO = `---

## Bundled data and fonts

The reference datasets and fonts below are vendored into the app. Their per-file provenance and terms
are reproduced verbatim below, from \`resources/*.LICENSE.txt\` in the source repository.

**Note on the airline database:** it is licensed under the Open Database License (ODbL)
1.0, which is share-alike **for the database**. It does not place WingLog's own source
code under ODbL, but the dataset itself — and any redistributed derivative of it — must
remain under a free/open licence, in any distribution of this app.

`

const DATA_FILES = [
  { title: 'Airports — OurAirports', path: 'resources/airports.LICENSE.txt' },
  { title: 'Runways — OurAirports', path: 'resources/runways.LICENSE.txt' },
  {
    title: 'ATC coverage areas — VAT-Spy Data Project and SimAware TRACON Project (CC BY-SA 4.0)',
    path: 'resources/atc-areas.LICENSE.txt'
  },
  { title: 'Airlines — OpenFlights (ODbL 1.0)', path: 'resources/airlines.LICENSE.txt' },
  {
    title: 'Aircraft type designators — ICAO Doc 8643 list',
    path: 'resources/icao-aircraft-types.LICENSE.txt'
  },
  {
    title: 'Land outlines and shaded relief — Natural Earth',
    path: 'src/renderer/src/globe/natural-earth.LICENSE.txt'
  },
  { title: 'Fonts — Fira Sans and Fira Mono (SIL OFL 1.1)', path: 'src/renderer/src/fonts/LICENSE-Fira.txt' },
  { title: 'Font — Golos Text (SIL OFL 1.1)', path: 'src/renderer/src/fonts/LICENSE-Golos.txt' }
]

const RUNTIME_NOTE = `---

## Application runtime

WingLog is distributed as an [Electron](https://www.electronjs.org/) application.
Electron is MIT-licensed and embeds Chromium and Node.js, which carry their own licences;
electron-builder includes Electron's own licence files in the packaged application
alongside this document.

Airline logos shown in the interface are fetched at runtime from a third-party image
service and are not redistributed with this application. They remain the property of the
respective airlines.

`

function authorName(author: PackageManifest['author']): string | undefined {
  const raw = typeof author === 'string' ? author : author?.name
  // "Anton Korzunov <thekashey@gmail.com>" → "Anton Korzunov"
  return raw?.replace(/\s*[<(].*$/, '').trim() || undefined
}

const MIT_TEXT = (holder: string): string => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

const ISC_TEXT = (holder: string): string => `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`

/** The standard text for a declared licence, for a package that ships no licence file.
 *  Undefined for anything not covered, which the caller reports as needing a manual check. */
function standardLicenceText(
  license: string,
  author: string | undefined,
  apacheText: string | undefined
): string | undefined {
  const holder = author ?? 'the package authors'
  const parts = license.replace(/[()]/g, '').split(/\s+AND\s+/i)
  const texts = parts.map((part) => {
    if (/^MIT$/i.test(part)) return MIT_TEXT(holder)
    if (/^ISC$/i.test(part)) return ISC_TEXT(holder)
    if (/^Apache-2\.0$/i.test(part)) return apacheText
    return undefined
  })
  return texts.every((t) => t !== undefined) ? texts.join('\n\n---\n\n') : undefined
}

/** Every installed production package's directory, transitive ones included. `npm ls`
 *  exits non-zero for things like an extraneous package while still printing the tree, so
 *  its output is used either way. */
function productionPackageDirs(root: string): string[] {
  let out: string
  try {
    out = execSync('npm ls --omit=dev --all --parseable', {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
  } catch (error) {
    out = (error as { stdout?: string }).stdout ?? ''
  }
  // The first line is the project itself.
  return out
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line.trim() !== '')
}

function main(): void {
  const root = process.cwd()
  const packages = productionPackageDirs(root)
    .map((dir) => {
      const pkg = readManifest(join(dir, 'package.json'))
      return {
        name: pkg.name ?? dir,
        version: pkg.version ?? '(unknown)',
        license: pkg.license ?? '(unspecified)',
        url: repoUrl(pkg.repository),
        author: authorName(pkg.author),
        licence: findLicenceText(dir)
      }
    })
    // The same name@version can sit in more than one place in the tree.
    .filter((p, i, all) => all.findIndex((q) => q.name === p.name && q.version === p.version) === i)
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  // Apache-2.0's text is the same for every package, so take it from one that ships it.
  const apacheText = packages.map((p) => p.licence?.text).find((text) => text?.startsWith('Apache License'))

  const missing = packages.filter(
    (p) =>
      !p.licence && TEXT_REQUIRED.test(p.license) && !standardLicenceText(p.license, p.author, apacheText)
  )
  const sections: string[] = [HEADER]

  // node-simconnect's own bundled file is the LGPL text, so it doubles as the reproduction
  // the compliance section above promises.
  const simconnect = packages.find((p) => p.name === 'node-simconnect')
  if (simconnect?.licence) {
    sections.push(
      `### GNU Lesser General Public License v3.0\n\n\`\`\`\n${simconnect.licence.text}\n\`\`\`\n\n`
    )
  }

  sections.push('---\n\n## Dependencies\n\n| Package | Version | Licence |\n| --- | --- | --- |\n')
  for (const p of packages) {
    const link = p.url ? `[${p.name}](${p.url})` : p.name
    sections.push(`| ${link} | ${p.version} | ${p.license} |\n`)
  }
  sections.push('\n')

  for (const p of packages) {
    if (p.name === 'node-simconnect') continue // reproduced in full above
    sections.push(`### ${p.name} ${p.version} — ${p.license}\n\n`)
    if (p.licence) {
      sections.push(`\`\`\`\n${p.licence.text}\n\`\`\`\n\n`)
    } else {
      // Real cases: drizzle-orm declares Apache-2.0, and a handful of small packages declare
      // MIT/ISC, but ship no licence file. The licence still has to travel with the copy, so
      // reproduce the standard text for the declared licence, with the manifest's author as
      // the copyright holder.
      const standard = standardLicenceText(p.license, p.author, apacheText)
      sections.push(
        `This package declares \`${p.license}\` in its manifest but does not ship a licence ` +
          `file.${p.url ? ` Upstream: ${p.url}.` : ''}` +
          (standard
            ? ` The standard text of that licence is reproduced below.\n\n\`\`\`\n${standard}\n\`\`\`\n\n`
            : '\n\n')
      )
    }
  }

  sections.push(DATA_INTRO)
  for (const file of DATA_FILES) {
    sections.push(
      `### ${file.title}\n\n\`\`\`\n${readFileSync(join(root, file.path), 'utf8').trim()}\n\`\`\`\n\n`
    )
  }

  sections.push(RUNTIME_NOTE)

  writeFileSync(join(root, 'THIRD-PARTY-LICENSES.md'), sections.join(''))

  console.log(`Wrote THIRD-PARTY-LICENSES.md for ${packages.length} production packages.`)
  if (missing.length > 0) {
    console.warn(
      `\nWarning: no licence file found for ${missing.length} package(s) whose licence ` +
        `normally requires the text to be reproduced:\n` +
        missing.map((p) => `  - ${p.name} (${p.license})`).join('\n') +
        `\nThese are listed with a pointer to their upstream terms instead. Check them.`
    )
  }
}

main()
