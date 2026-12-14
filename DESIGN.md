# Design System

## Direction

Minimalist Swiss utility: monochrome neutral surfaces, crisp 1px hairlines, one locked accent color, native-feeling controls, and full light + dark mode parity across popup, options, and on-page feedback.

## Colors (Light / Dark)

- Background: `#FAFAFA` / `#111113`
- Surface: `#FFFFFF` / `#18181B`
- Subtle: `#F4F4F5` / `#222226`
- Border: `#E4E4E7` / `#2E2E33`
- Ink: `#18181B` / `#FAFAFA`
- Muted: `#71717A` / `#A1A1AA`
- Accent (locked): `#2563EB` / `#60A5FA`
- Success (semantic only): `#16A34A` / `#4ADE80`
- Error (semantic only): `#DC2626` / `#F87171`

## Typography

One system sans stack everywhere: `-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif`. Monospace (`ui-monospace, SFMono-Regular, Consolas, monospace`) is used strictly for `<kbd>` and API key fields. Tabular numerals (`tabular-nums`) for timers and correction counts.

## Shape Lock

- Containers / toast: `10px`
- Controls (buttons, inputs, segmented track): `8px`
- Inner items (segmented active item, badges, `<kbd>`): `6px`
- Dots / thumbs / avatars: `999px`

## Layout & Motion

- 8px spacing rhythm, hairline borders instead of heavy shadows. Popup is `320px` wide; options is centered at `560px` max width.
- Transitions are `120–180ms` ease-out (`cubic-bezier(0.23, 1, 0.32, 1)`).
- On-page feedback is quiet and honest: subtle accent tint over the selection while working, brief fade and word underlines on changed words after replacement, and a compact solid-surface toast with spinner/check, elapsed time, and Undo button. No screen glows, particles, or artificial delays. Full `prefers-reduced-motion` support.
