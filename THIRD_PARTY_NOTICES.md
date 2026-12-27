# Third-Party Notices

These notices cover third-party assets. The Gold project license decision is
pending.

Gold vendors its SVG icon assets in `src/assets/icons/`. Every file is copied
unmodified, byte for byte, from the upstream sources described below. The full
license texts are reproduced in `src/assets/icons/licenses/`. No package, icon
font or network request is used at runtime.

## Lucide

- Project: Lucide Icons (`https://github.com/lucide-icons/lucide`)
- Upstream commit: `33a44aa8b0b43d9b0ed14eb08860a1b5550a1573`
- License: ISC License, Copyright (c) 2026 Lucide Icons and Contributors
- Feather-derived icons: the same license file includes the MIT License notice
  for the icons derived from Feather, Copyright (c) 2013-present Cole Bemis
- License text: `src/assets/icons/licenses/LUCIDE-MIT.txt`
- Vendored assets: the curated stroke icon set (24x24 viewBox) under
  `src/assets/icons/lucide/`

## Font Awesome Free

- Project: Font Awesome Free 7.3.1 (`https://github.com/FortAwesome/Font-Awesome`)
- Upstream commit: `14c65a3747d0f3b751f15831fc719236aea8729d`
- License: icons under CC BY 4.0
  (`https://creativecommons.org/licenses/by/4.0/`), Copyright 2026
  Fonticons, Inc. Only icons are vendored; the upstream fonts (SIL OFL 1.1)
  and code (MIT) are not distributed.
- License text: `src/assets/icons/licenses/FONT-AWESOME-FREE.txt`
- Vendored assets: selected `solid` and `regular` fill icons only under
  `src/assets/icons/font-awesome/`. The `brands` collection is not vendored.

## Maintenance

`scripts/icon-manifest.json` lists every vendored icon together with its source
set, upstream commit and license. `node scripts/vendor-icons.mjs` refreshes
the vendored set from the local clones, located through `GOLD_ICONS_DIR`
(default `/tmp/opencode/gold-icons`) or through `GOLD_LUCIDE_REPO` and
`GOLD_UNIFIED_ICONS_REPO`. `node scripts/vendor-icons.mjs --check` compares
every manifest entry against the clones and reports `checked=<n>
mismatches=0` when the committed files match the upstream bytes.
