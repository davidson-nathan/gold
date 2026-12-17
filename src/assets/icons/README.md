# Vendored Icons

This directory contains local SVG icon assets. No network access is required at
runtime or build time.

## Layout

- `lucide/<name>.svg` from the Lucide icon set
- `font-awesome/solid/<name>.svg` from Font Awesome Free, solid style
- `font-awesome/regular/<name>.svg` from Font Awesome Free, regular style
- `licenses/` upstream license and attribution files

## Icon IDs

Icons use a stable identifier convention:

- `lucide:<name>` for Lucide icons
- `font-awesome:<style>:<name>` for Font Awesome icons, where `<style>` is
  `solid` or `regular`

The identifier maps to the file by replacing the colon separators with path
segments. For example, `lucide:wallet` maps to `lucide/wallet.svg`, and
`font-awesome:solid:heart` maps to `font-awesome/solid/heart.svg`.

## Refreshing

`scripts/vendor-icons.mjs` regenerates these directories from local clones of the
upstream repositories. It reads a curated name list defined in the script,
verifies every requested source exists, clears only the three icon directories,
copies the SVGs, and copies the license files.

Clone locations default to:

- `/tmp/opencode/gold-icons/lucide`
- `/tmp/opencode/gold-icons/unified-icons`

Override them with `GOLD_LUCIDE_REPO` and `GOLD_UNIFIED_ICONS_REPO`:

```sh
GOLD_LUCIDE_REPO=/path/to/lucide \
GOLD_UNIFIED_ICONS_REPO=/path/to/unified-icons \
node scripts/vendor-icons.mjs
```

The script fails if a requested icon is missing from the clones. See
`THIRD_PARTY_NOTICES.md` at the repository root for attribution.
