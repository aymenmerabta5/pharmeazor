# Mobile design parity contract

The mobile app and the web app present the same product. Mobile keeps its
native shell (tabs, stack navigation, touch targets, safe areas, keyboard
handling), but it uses the web's design language: hierarchy, components,
states, and copy.

This file is the shared contract for every agent restyling a mobile screen.
Read it before you start and check your screens against it when you finish.

## Sources of truth, in order

1. The web screen for the same feature under `apps/web/src/features/<feature>`
   and `apps/web/src/app/<route>` - it defines the content, the section order,
   the states, and the copy.
2. The semantic design tokens in `packages/ui` (surfaces, text, border, ring,
   accent, radii, shadows). Never hardcode a color, radius or shadow.
3. The mobile primitives in `apps/mobile/src/components/ui` and
   `apps/mobile/src/components/form-fields` - reuse them, only add a local
   component when a primitive is genuinely missing.

## Non-negotiable parity rules

- **Same copy.** All user-visible text comes from the existing translations.
  Never rename a label, heading, button, placeholder, or accessibility label.
  E2E tests assert the current copy.
- **Same features and states.** If the web screen has an empty state, a
  loading skeleton, an error alert, a badge, a filter, or a secondary action,
  the mobile screen keeps it too - only the layout adapts.
- **Same hierarchy.** One screen title, sections in the web order, one
  primary action per region.
- **Mobile layout, not a shrunken web page.** Stack columns, use vertical
  scroll views, keep touch targets at least 44x44, respect safe-area insets,
  avoid horizontal scrolling, and keep keyboard avoidance around forms and
  the chat composer.

## Visual vocabulary (React Native / uniwind classes)

- Screen: `flex-1 bg-background`; content padding `px-5`; section gap `gap-6`.
- Screen title: `text-2xl font-semibold tracking-tight`; description:
  `text-sm leading-6 text-muted-foreground`.
- Section title: `text-lg font-semibold`; caption/helper: `text-xs text-muted-foreground`.
- Card: `rounded-3xl border border-border/80 bg-card p-5` (add the token
  shadow only where the platform renders it cleanly).
- Primary button: full width, `h-11 rounded-xl`, one per region.
- Secondary action: `variant="outline"`; tertiary action: text link
  (`text-primary` or `text-muted-foreground underline-offset-4`), not a row of
  ghost buttons.
- Field group: `gap-3` inside a form, `gap-4` between groups.
- Error: the destructive `Alert` above the form; success: the existing
  confirmation pattern.
- Lists: the shared list/card primitives; row title `text-sm font-medium`,
  row meta `text-xs text-muted-foreground`, trailing chevron or badge.
- Empty state: icon, title, one-line description, one action.

## Verification

Screenshot the web page and the Expo web page at 390x844 and compare before
and after. Iterate until the mobile screen reads as the same product at phone
width.

## Gates

- `bun run --cwd apps/mobile typecheck`
- `bun run --cwd apps/mobile lint`
- `bunx oxfmt --check <the files you changed>` - while other agents work,
  never run a workspace-wide `format` write.
- `bun run --cwd apps/mobile test`
