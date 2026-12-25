# Brief 31: The committed login diagram is the one the docs build makes

**Depends on:** none.

**Builder:** Sonnet: one generated file, committed as the build writes it.

**Before you start:** run `brief-board guide`.

Filed 2026-12-24 from this repo's open todos, which the owner had read and asked to be built: stored data stays as it
is, and nothing a person sees changes without an approved drawing. The code was read again before filing. Line numbers
are from that day.

## Context

The docs build writes three diagrams again and leaves one of them, the login sequence, modified in git every time. The
generator is not at fault: its output is the same from run to run. The committed copy was changed by hand and is one
line away from what the generator writes. This brief commits the generator's output.

`docs/scripts/build-diagrams.mjs:63-84` runs archify's `deliver` for each JSON in `docs/diagrams/` and writes to
`docs/static/diagrams/`. Three docs builds by the builders of briefs 29 and 30 gave the same hash for the login
diagram, so nothing in it counts up or carries a time. The committed copy differs from the last build's output in one
line, 5112: the mask behind the label of the step `post-login` is `x="508.875" width="167"` in git and
`x="508.375" width="168"` from the generator. The commit "A sign-in takes the place of the session its browser had"
changed that label in `docs/diagrams/login-sequence.json` and three lines of the HTML with it. Shown by a `diff` of
the two files on 2026-12-24. No build was run for this.

## Decisions

All settled. None is open.

- **The generated file stays committed.** The corpus log says why: archify is installed per machine, and a machine
  without it must still build the docs from the committed copies. So the cure is the committed copy, not the script.
- **Commit what the build writes,** not a second hand edit.
- **If a fresh file differs from the committed one in more than that one line, stop** and hand back the diff: then the
  generator on the machine is not the one that made the other two diagrams.
- **A person sees no difference:** the mask is a rectangle in the page's own colour behind one label, one unit wider.
  A picture before and after shows it.
- **Stored data stays as it is:** one generated file in git, nothing else.

## Files you OWN

- `docs/static/diagrams/login-sequence.html`

## Files you must NOT touch

- `docs/diagrams/`, `docs/scripts/build-diagrams.mjs`, the other two files in `docs/static/diagrams/`

## What to do

1. With a clean tree, run the docs build (`npm run docs` in the docs workspace). It must print a tick per diagram. If
   it prints "keeping the 3 committed artifact(s)", archify is not on the machine: stop.
2. `git diff --stat` names the login diagram alone, one line changed. Look at the diagram before and after in a
   browser, at the step "POST /refresh/login".
3. Commit the file as the build left it. Build again: the tree is clean.

## Acceptance

- After a docs build on a machine with archify, `git status --short docs/static` prints nothing.
- The commit's diff is one line of one file.
- A picture of the diagram before and after at the same size: the label reads the same and nothing else moved.
- `npm run check` exits 0.

## Outcome

Done 2026-12-25, in the commit ending in "(brief 31)". Nothing to deploy: the docs site's deploy builds the site, and
that build writes the same file.

- A docs build changed `docs/static/diagrams/login-sequence.html` in the one line named above and nothing else. That
  output is committed. A second build, with Docusaurus's caches deleted, left the tree clean.
- Before and after in a browser at 1600 pixels wide: of 684 elements only the mask and the group around it have another
  size, by 1.4 pixels. 71 pixels differ, by 6 levels of 255 at most, all along the mask's edge. The label reads the same.
