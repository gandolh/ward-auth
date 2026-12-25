# Brief 32: The raw HTML parser moves to 9.2.2

**Depends on:** none.

**Builder:** Sonnet: one lockfile change and two builds.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from this repo's open todos, which the owner had read and asked to be built: stored data stays as it
is, and nothing a person sees changes without an approved drawing. The code was read again before filing. Line numbers
are from that day.

## Context

The docs site can drop text without a word. `package.json` forces `parse5` 8 for every package, and `hast-util-raw`
is locked at 9.1.0, which was written for `parse5` 7. With that pair a raw HTML block in a Markdown file that ends in
text loses the text. Version 9.2.2 asks for `parse5` 8 itself and reads the same input right.

No tracked Markdown file here has such a block today, so nothing is wrong on the site. It would show the first time
someone writes one.

## Decisions

All settled. None is open.

- **`npm update hast-util-raw`,** nothing else: no other package moves, and no override is added or removed.
- **Search the corpus for `hast-util-raw` and `parse5` first.** If a decision there pins either one, stop and say so.

## Files you OWN

- `package-lock.json`

## Files you must NOT touch

- `package.json`, unless the update can't be made without it; then stop and say why.

## What to do

1. Read what the corpus says about the two packages.
2. `npm update hast-util-raw`. The lockfile's diff names `hast-util-raw` and nothing that isn't pulled in by it.
3. Build the docs site before and after from a clean cache and compare the built pages: they read the same.

## Acceptance

- `npm ls hast-util-raw` shows 9.2.2 and exits 0.
- A scratch Markdown file with `<div>y` built through the site's own pipeline keeps the `y`. The file isn't committed.
- The built pages are the same before and after, apart from hashed file names.
- `npm run check` exits 0.

## Outcome

Done 2026-12-25, in the commit ending in "(brief 32)". Its deploy is the docs site's, `ward-docs deploy`, with no
hurry: every page looks the same.

- `npm update hast-util-raw` changed one lockfile entry: the version, its address and checksum, and its own range for
  `parse5`, now `^8.1.0`. The installed `parse5` 8.1.1 fits it. The corpus held no pin of either package.
- A page with `<div>y`, built by the site's own build and not committed: 9.1.0 wrote an empty `<div>`, 9.2.2 keeps the
  `y`. The same with a paragraph after it.
- Two docs builds from clean caches, 80 files each. All but five are the same apart from hashed file names. The five
  are the pages `ai-tells` and `estate`, the script of each, and the table that lists the scripts' names. 9.1.0 put
  about 45 empty lines before a table on each of the two pages; 9.2.2 doesn't. With runs of line breaks counted as one,
  the HTML is the same.
- Those two pages in a browser at 1280 and 390 pixels: the same text, the same place for every element, and the same
  picture byte for byte.
- `npm audit`, with and without dev packages, answers 0.
