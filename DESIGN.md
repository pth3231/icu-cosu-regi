# Design rules

Warm paper and cocoa, with the timetable's course blocks as the motif. Calm and legible under registration pressure. Scope and audience: [PRODUCT.md](PRODUCT.md). Every page follows these rules; `tests/design.test.ts` checks what code can check.

## Colour

Tokens live in `@theme` in `src/client/styles.css`. Use a token; add a colour here before using it.

| Token | Value | Use |
|---|---|---|
| `paper` | `#faf4e8` | Page |
| `surface` | `#fffcf6` | Cards, fields, bars |
| `sunken` | `#f1e7d3` | Tracks, tags, message strips |
| `line` | `#e3d4b8` | Borders |
| `ink` | `#2b1d12` | Text, main action, the chosen term, plan or filter |
| `ink-soft` | `#66543f` | Secondary text |
| `amber` | `#e9b44c` | Where you are (current page or view), selected text |
| `amber-deep` | `#9a4a12` | Focus ring |
| `ok` | `#2c6b4b` | Saved |
| `danger` | `#a3261f` | Errors |

- Fixed shades: `#d2bf99` hover edge, `#46301d` main action on hover, `#f6d98f` number on ink.
- Course blocks take one of eight hues (`.tt-c0` to `.tt-c7`), never used to say anything else.
- Logo only: `#ffbb91`, `#d8c6f5`. Print and masks only: `#fff`, `#000`.
- Amber is a fill with ink on it, never text on paper. State is never colour alone.
- Text contrast is at least 4.5:1. No dark theme.

## Type

- One system stack (`--font-sans`). No web font.
- Sizes: 1.5rem page title (`text-2xl font-bold tracking-tight`; larger only for the home headline), 1.125rem section (`h2`, `text-lg font-bold`), 0.9375rem body, 0.875rem course titles, lists, hints and header links, 0.8125rem buttons, 0.75rem chips, notes and tags, 0.6875rem tab labels and tight phone rows.
- Inside the timetable grid and on a tag, a size may go down to 0.5625rem to fit its cell.

## Space and shape

- Padding, margins and gaps go in steps of 0.25rem; only hairlines and focus room are in px. Page sides 1rem on a phone, 1.5rem on a laptop. Cards are padded 1.25rem; a course card is padded 0.75rem on a phone, so more fit.
- Radius: full pill for buttons, chips and tags; 1.25rem cards, dialogs and the tab bar; 1rem fields, blocks and message strips; 0.75rem inside a 1rem track; 0.6rem or less for small inner parts.

## Components

- Button: `.btn` with `.btn-primary` for the one main action of a page, card or dialog, `.btn-quiet` for the rest.
- Card: `.panel`. A dashed border means not available yet.
- Message: `.tt-error` for an error, a `sunken` strip for the rest.
- Field: `.field`, with a visible or screen reader label.
- Navigation: tab bar on a phone, header links on a laptop. The current one is amber.
- Every target is at least 44px. One exception: on a phone, classes that clash share a cell and are at least 24px wide. Focus is always visible.
- Motion is short and stops under `prefers-reduced-motion`.

## Icons

- All in `src/views/icons.tsx`, drawn for this app. No icon library, no `svg` anywhere else.
- 24 grid, 2px round line in the text colour, one solid course block (the three dots are three small blocks). Size 22px.
- An icon sits next to a word, or its control has a name.
- The logo and the tab icon are one drawing, a small week of blocks. The tab icon is a `data:` address.
- The home page's example week is drawn there too: the timetable's days, periods and course hues, with code prefixes and no invented course.
