---
title: What the sign-up mail and turn-limit briefs left
created: 2026-12-24
status: promoted
---

Promoted on 2026-12-24 to [brief 33](../briefs/blocked/33-a-sign-out-that-was-never-sent-says-what-is-true.md) (waits
for its drawing), [brief 34](../briefs/todo/34-a-test-counts-the-longest-wait-of-a-password-change.md) and [brief
35](../briefs/todo/35-the-sign-up-hint-and-the-account-notice-are-held-by-unit-tests.md).

Seen by the builder of briefs 27 and 28 on 2026-12-24. Nothing here was changed.

- **Both briefs changed docs pages** (`docs/docs/configuration.mdx`, `docs/docs/sessions.mdx`), and neither deploy step
  names the docs site. It has a deploy of its own.
- **When a sign-out's turn doesn't come, the page says "Ward didn't answer",** although nothing was asked. Those are
  brief 28's words.
- **A password change can go twice with a renewal in between,** so its longest wait is about 135 seconds. Brief 28
  counts 25 seconds for a sign-in and a sign-out and doesn't count this one. Read from the limits, not measured.
- **The new hint under the sign-up form and the account notice have no unit test.** Both were read in a browser walk.
- **When a sentence of the UI changes, its title can be held by a test elsewhere.** Brief 28's list missed
  `ui/src/pages/console/AccountDetail.test.tsx`: search all of `ui/src` for the title as well as the text.

**Not tried by briefs 27 and 28:** the real 15 seconds (the walk moved its own clock), the e2e suite after brief 28,
the image build, a real mail server.
