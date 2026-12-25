---
title: The raw HTML parser is one patch behind
created: 2026-12-24
status: promoted
---

Promoted on 2026-12-24 to [brief 32](../briefs/done/32-the-raw-html-parser-moves-to-9-2-2.md).

`hast-util-raw` is locked at 9.1.0 beside the `parse5` 8 that `package.json` forces for every package. With that pair
the docs site drops the text that ends a block of raw HTML in a Markdown file; 9.2.2 keeps it. Found in another repo
of the estate on 2026-12-24 and tried there with a small script.

Nothing is wrong on the site today: no tracked Markdown file here has a raw HTML block that ends in text (checked on
2026-12-24). It would show the first time someone writes one.

**What to change:** `npm update hast-util-raw`, then the docs site's build and `npm run check`.
