# i18n — Next.js cookie and header locale selection

Version: next-intl 4.15.1

Files:

- routing.ts defines en, fr, and ar with normal, non-prefixed application paths
- request.ts resolves a valid NEXT_LOCALE cookie first, then Accept-Language, then English
- navigation.ts exposes the standard Next.js Link and navigation helpers
- config.ts exposes locale metadata, validation, direction, and cookie settings
- client-messages.ts provides the message catalog to client components
- apps/web/messages/{en,fr,ar}.json holds the translation catalogs
- ../components/locale-switcher.tsx uses the shared Select, writes NEXT_LOCALE, and refreshes server content

Locale routing middleware is not required. Routes remain /dashboard, /admin, and so on in every language.

Wiring: import createNextIntlPlugin from "next-intl/plugin"; const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts"); export default withNextIntl(nextConfig).

The root layout starts with html lang="en" dir="ltr"; the active locale and
direction are applied on the client from the resolved locale (bootstrap script
in app/layout.tsx plus the locale switcher hook). No extra environment keys are
required.
