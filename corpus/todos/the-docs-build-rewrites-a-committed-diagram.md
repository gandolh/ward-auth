---
title: The docs build rewrites a committed diagram
created: 2026-12-24
status: promoted
---

Promoted on 2026-12-24 to [brief
31](../briefs/todo/31-the-committed-login-diagram-is-the-one-the-docs-build-makes.md).

Seen by the builders of briefs 29 and 30 on 2026-12-24. Nothing here was changed.

`npm run docs` leaves `docs/static/diagrams/login-sequence.html` modified in git on every run, on a machine where the
other diagrams come out the same. Both builders put the committed copy back by hand. Find what differs between the
committed file and a fresh one (a timestamp, an id that is counted up, the order of two elements), and then either
make the output the same from run to run or stop committing the generated file. Until then a docs build before a
commit needs a `git status` after it.
