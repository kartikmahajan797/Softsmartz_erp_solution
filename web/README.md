# Factory ERP — Web UI (MVP)

Front end for the factory-first cloud ERP described in `../test/FactoryERP_MVP_Architecture.md`. Most modules use interactive mock data; the platform staff sign-in is connected to the NestJS API.

## Run

```bash
npm install
npm run dev          # http://localhost:3000
```

## Platform API (local development)

The staff portal uses a separate NestJS API and PostgreSQL database. From `api/`, copy `.env.example` to `.env`, set matching PostgreSQL credentials, and use a strong admin password (14+ characters). For local development only, `ALLOW_WEAK_LOCAL_ADMIN_PASSWORD=true` allows an 8+ character password and `DISABLE_LOCAL_ADMIN_TOTP=true` enables password-only login. These switches are ignored in production and must never be enabled there.

```bash
cd ../api
cp .env.example .env
docker compose --env-file .env up -d postgres
npm install
npm run build
npm run setup:totp  # optional when local password-only mode is disabled
npm run db:migrate
npm run seed:admin
npm run start:dev
```

In another terminal, run the web app as above. Sign in at `/platform/login` using `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_PASSWORD`, and the current code from your authenticator app. For local setup, copy the Base32 secret from `api/.env` into your authenticator app. The web app proxies `/api/*` to the local API. New tenant onboarding and authentication audit events are database-backed; the existing sample tenants, billing, and support records remain demo data.

### Messages (optional)

Payment reminders are sent by the API when these are set in `api/.env`. Without them the app still offers an "Open in WhatsApp" link for each customer.

| Variable | What |
| --- | --- |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | Meta WhatsApp Cloud API credentials |
| `WHATSAPP_TEMPLATE`, `WHATSAPP_TEMPLATE_LANG` | An approved template whose body has one `{{1}}` for the message text; language defaults to `en` |
| `SMTP_URL`, `MAIL_FROM` | Email, e.g. `smtps://user:password@smtp.example.com` |

SMS has no provider yet. e-Invoice and e-way bill numbers come from the government portals: the app makes the JSON file to upload and records the number, because no GST provider (GSP) is connected.

Platform migration sequence:

1. Staff authentication, TOTP verification, sessions, login/logout audit, and tenant onboarding (implemented).
2. Move sample tenants to PostgreSQL and connect tenant lifecycle updates.
3. Connect subscription billing, plans, support access, staff, and system health APIs.
4. Replace remaining browser-persisted platform mock state with API-backed queries and mutations.

Useful entry points:

| Route | What |
| --- | --- |
| `/dashboard` | Owner dashboard (FR-RP-01) |
| `/sales/orders/so1` | Reference form view (status bar, smart buttons, lines, GST totals, chatter) |
| `/shopfloor` | Operator terminal (offline-first, PIN login, Hindi/English) |
| `/design-system` | Living style guide for the "Forge" design system |

Keyboard: `⌘K` / `Ctrl+K` global search · `Alt+A` app launcher · `/` focuses the list search.

Use the user menu (top right) → **Demo: view as role** to switch between Owner, Production head, Store keeper, Accountant and Sales. Menus, actions and cost/rate/margin fields change with the role (architecture §5).

## Stack

- **Next.js 16 (App Router)** + React 19 + TypeScript. The architecture doc recommended a Vite SPA; this UI uses Next.js as requested. It runs as client components over mock zustand stores, so it can move to API data (TanStack Query or server components) module by module.
- **Tailwind CSS v4** with design tokens in `src/app/globals.css`.
- **Radix UI** primitives (dialog, dropdown, popover, tooltip, tabs), **cmdk** command palette, **sonner** toasts, **lucide** icons, **recharts** (dashboard only; not loaded on the shop-floor terminal).
- **zustand** stores per domain in `src/lib/store/*` hold the mock data and implement the workflow transitions.

## Structure

```
src/
  app/
    (erp)/            ERP shell routes (sidebar + header)
      dashboard/ sales/ purchase/ inventory/ manufacturing/ jobwork/
      finance/ reports/ approvals/ settings/ design-system/
    shopfloor/        Operator terminal, outside the ERP shell
  components/
    ui/               Primitives: Button, Badge/StatusBadge, Input/Select/Field, Dialog/Sheet/Menu/Popover/Tip
    erp/              ERP patterns: ControlPanel, DataTable, ListPage (list + kanban), FormPage, StatusBar,
                      SmartButtons, Sheet, Notebook, Totals, Chatter (audit trail), Card, Banner
    shell/            Sidebar, Header, AppLauncher, CommandPalette
    <domain>/         Domain-specific components
  lib/
    data/masters.ts   Company, parties, items, warehouses, work centres, operators, reason codes
    store/            app (role, language, notifications) + one store per domain
    nav.ts            Module and menu definition (sidebar, launcher, search)
    utils.ts          INR / Indian date / FY / amount-in-words helpers
```

## Design system ("Forge")

- **Colour:** a petrol-teal brand (`--primary-600 #0d7377`) on cool graphite neutrals, with a deep petrol sidebar (`--brand-900`). Saffron (`--accent-500`) is used only in the logo and for rare emphasis. Status colours (success, warning, danger, info, progress, neutral) are used only to carry meaning.
- **Type:** IBM Plex Sans with Plex Sans Devanagari for Hindi, and Plex Mono for codes and document numbers. Base size is 13 px for tables and forms, 14 px for body text. Numbers use tabular figures and Indian digit grouping.
- **Density:** controls are 32 px high (28 px small); tables have 40 px rows; shop-floor touch targets are at least 56 px.
- **Shape and elevation:** corners are 6 px on controls and 12 px on cards. Shadows are restrained (xs and sm on cards, pop on overlays).
- **Patterns:**
  - Odoo-style control panel (search with facet chips, Filters / Group by / Favourites, list ↔ kanban, pager).
  - Odoo-style form sheet (action bar, status bar, smart buttons, notebook tabs, chatter).
  - Zoho-style sidebar navigation, side-panel quick views and invoice document preview.
