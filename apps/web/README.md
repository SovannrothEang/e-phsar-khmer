# PhsarKhmer web

Next.js 16 App Router client for the PhsarKhmer marketplace. It serves the public site (English/Khmer) on port 3001 and calls the NestJS backend for every data path.

## Setup

Install and run from the **repo root**, not this directory:

```bash
pnpm install
pnpm --filter backend start:dev   # API on http://localhost:3000
pnpm --filter web dev             # web on http://localhost:3001
```

The backend must be running for pages that fetch data. With no env file the server-side API client falls back to `http://localhost:3000/api/v1`.

## Environment

| Variable                  | Read            | Purpose                                                                            |
| ------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| `API_URL`                 | server, runtime | Backend base URL the web server calls. Defaults to `http://localhost:3000/api/v1`. |
| `SUPABASE_URL`            | build           | Adds the Supabase Storage host to `next/image` `remotePatterns`.                   |
| `NEXT_PUBLIC_WS_URL`      | build           | Chat WebSocket origin; must use the same host as `API_URL`.                        |
| `NEXT_PUBLIC_SITE_URL`    | build           | Canonical public site origin for metadata and share links.                         |
| `NEXT_PUBLIC_ADMIN_URL`   | build           | Admin origin used to rewrite links into the backoffice.                            |
| `NEXT_PUBLIC_APP_VERSION` | build           | Build stamp shown on the devices page; auto-derived when unset.                    |

`NEXT_PUBLIC_*` values are inlined into the browser bundle, so changing one requires a rebuild.

## Commands

```bash
pnpm --filter web dev      # next dev -p 3001
pnpm --filter web build    # production build (also type-checks)
pnpm --filter web start    # next start -p 3001
pnpm --filter web lint
pnpm --filter web test     # node --test on lib/**/*.test.ts
```

`next.config.ts` sets `output: "standalone"`, so a production image runs `node apps/web/server.js` from `.next/standalone` (see `Dockerfile`). `next start` still serves locally but warns about that configuration.

## Layout

- `app/[locale]/` — public pages; `wanderer/` is the admin backoffice.
- `actions/` — server actions.
- `components/` — UI composition; Shadcn primitives live in `components/ui/`.
- `lib/api/` — backend client and shared API helpers.
- `i18n/`, `messages/` — locale routing and translations.
- `proxy.ts` — request middleware (admin cookie handling).
