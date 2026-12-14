# Design System

## Direction

Swiss Modernism for a focused browser utility: quiet, rational, precise, with a short green completion state.

## Colors

- Background: `#F8FAFC` (true cool off-white)
- Surface: `#FFFFFF`
- Ink: `#0F172A`
- Muted ink: `#475569`
- Border: `#E2E8F0`
- Primary: `#1E3A5F`
- Action: `#2563EB`
- Success: `#059669`
- Error: `#B42318`

## Typography

Use one system sans stack: `Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`. Labels are 12-13px, body is 14px, headings are 18-24px with normal letter spacing.

## Layout

Use an 8px spacing rhythm, compact controls, and clear separation between setup, mode, and status. Popup width is 360px; options content caps at 760px. Avoid nested cards; use bordered sections only when they frame a real setting group.

## Motion

Use 150-250ms ease-out transitions for controls. Correction feedback lives on the page, not in the extension UI, and follows a Claude-like warm language: terracotta (`#D97757`) highlight with a travelling shimmer while working, a rotating eight-ray spark and shimmering status text in a cream (`#FAF9F5`) serif toast, then a 560ms left-to-right reveal over the new text and a drawn checkmark. Always provide an instant/reduced-motion path.

## Components

- Segmented mode control for `Korrigieren` and `Umschreiben`.
- Labeled API key input with show/hide affordance.
- Primary action buttons with inline SVG icons.
- Status row with semantic color and plain-language message.
