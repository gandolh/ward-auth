# Brief 30: `postcss-selector-parser` moves to 7.1.8

**Depends on:** none. Brief 29 is built.

**Builder:** Sonnet: one pinned version, with the built CSS compared before and after.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from what brief 29 left.

## Context

After brief 29 `npm audit` names one advisory, in 45 entries, all moderate: GHSA-67xj-gfww-g738 on
`postcss-selector-parser` from 7.0.0 up to, but not including, 7.1.8. The root `package.json` pins the package at
7.1.7 under `overrides`, from an earlier advisory. 7.1.8 is the first release with the fix; 7.2.1 is the newest.

It runs at build time only: in the docs build (through cssnano) and in the web app's CSS build. Of the estate's
lockfiles this is the only one that holds a version the advisory names.

## Decisions

All settled. None is open.

- **The pin moves to 7.1.8,** exact, as this repo pins. A patch release: the smallest step that closes the advisory.
  7.2 waits for the packages above to ask for it.
- **npm writes the lockfile:** the one line in `overrides`, then `npm install`. If the lockfile still holds 7.1.7
  somewhere, `npm update postcss-selector-parser`. No hand edit.
- **The built CSS is the test.** Before and after, from a clean `node_modules`: the web app's build and the docs
  build, with a list of the built files and their checksums. A CSS file that differs is named and its difference read:
  a changed selector is a stop, a changed order of two equal rules is not.
- **Take the "after" builds before the corpus is touched:** the docs site renders the corpus.
- **Nothing deploys on its own.** The next deploy carries the new lockfile.

## Files you OWN

- `package.json` (the one line), `package-lock.json`
- `corpus/`: the dependency's line where the corpus keeps them, the log entry, the closeout

## Files you must NOT touch

- Every other override, `vendor/`, the code of the apps

## What to do

1. Before: `npm ci`, both audits with their counts, `npm ls postcss-selector-parser`, both builds, the file lists.
2. The pin, `npm install`, the lockfile read: every copy at 7.1.8.
3. After: `npm ci` from clean, both audits, both builds, the lists compared.
4. `npm run check`.

## Acceptance

- Both audits answer 0.
- `npm ls postcss-selector-parser` shows 7.1.8 and no other 7.x below it.
- The web app's built files and the docs' built files are the same, or each difference is named with its reason and
  no selector changed.
- `npm run check` exits 0. Nothing deploys on its own.

## Outcome

Done 2026-12-24, in the commit ending in "(brief 30)". It has no deploy of its own: the next `ward-docs deploy`
carries the new lockfile.

- `npm install` alone left 7.1.7 in the lockfile; `npm update postcss-selector-parser` moved it. The lockfile changed
  in that one entry: the version, its address and checksum, and the `cssesc` dependency, which 7.1.8 replaces with a
  copy of its own. `cssesc` stays for another package.
- Both audits, with and without dev packages, go from 45 moderate entries to 0.
- `npm ls postcss-selector-parser` shows one copy, 7.1.8. `npm ls domutils` prints what it printed before, every user
  on `./vendor/domutils-compat`.
- From a clean `npm ci` each time, the web app's 11 built files and the docs' 80 are the same byte for byte, so no
  CSS file had a difference to read.
- Every user of the package sits under the docs workspace. The web app's build doesn't use it, against what the
  Context says, so its build could not have changed. The docs build does: a traced run of it parsed 984 selectors with
  7.1.8, through `css-loader` and `postcss-preset-env`. `cssnano` is installed and didn't load the package.
