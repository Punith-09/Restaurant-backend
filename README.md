# Restaurant Ordering & Live Token Management — Backend

Production-oriented multi-tenant backend foundation for the Restaurant QR Ordering & Live Token Management SaaS, built with Node.js, Express, TypeScript, PostgreSQL, Drizzle ORM, Zod, and Socket.IO.

## Architecture Overview

This service follows a **modular monolith** architecture with strict restaurant-level tenant isolation and zero circular dependencies:

```text
src/
├── app.ts                       # Express app composition (security, logging, routes, error handling)
├── server.ts                    # HTTP server, Socket.IO bootstrap, DB readiness check, graceful shutdown
├── config/
│   └── env.ts                   # Zod-validated environment configuration
├── common/
│   ├── errors/app-error.ts      # Typed operational AppError hierarchy
│   ├── logger/logger.ts         # Pino structured logger + redaction + HTTP request logging
│   ├── middleware/
│   │   ├── error-handler.ts     # Centralized Express error mapper (AppError, Zod, Postgres, JSON)
│   │   ├── not-found.ts         # 404 handler
│   │   ├── request-id.ts        # X-Request-Id propagation
│   │   ├── security.ts          # Helmet, CORS allowlist, rate limiter
│   │   └── validate.ts          # Zod request validation (params, query, body)
│   └── utils/async-handler.ts   # Async Express route wrapper
├── db/
│   ├── index.ts                 # PostgreSQL Pool, Drizzle client, health check, pool shutdown
│   ├── migrate.ts               # Programmatic Drizzle migration runner
│   └── schema/
│       ├── enums.ts             # PostgreSQL enum definitions (no table imports)
│       ├── columns.ts           # Shared UUID PK, timestamps, soft-delete helpers
│       ├── relations.ts         # Centralized Drizzle relations (prevents circular imports)
│       └── index.ts             # Unified schema barrel export
├── modules/
│   ├── admin/                   # Dashboard summary, incoming/ready/history orders, sales analytics
│   ├── auth/                    # Login, logout, refresh rotation, password reset, sessions, tenant guard
│   ├── users/                   # users table & /users/me endpoint
│   ├── rbac/                    # roles, permissions, role_permissions, seed & tenant custom roles
│   ├── staff/                   # restaurant_staff tenant memberships & management APIs
│   ├── restaurants/             # restaurants, restaurant_settings, operating_hours & onboarding APIs
│   ├── health/                  # Liveness (/health/live), readiness (/health/ready), overall (/health)
│   ├── menu/                    # Categories, menu items, variants/customisations & search
│   ├── orders/                  # Customer ordering, snapshots, status machine & order_status_history
│   ├── payments/                # PaymentProvider abstraction (Static UPI QR, Counter, Online Gateway & webhooks)
│   ├── public/                  # Public QR storefront APIs (menu, ordering, tracking, ready tokens)
│   ├── tokens/                  # Concurrency-safe atomic per-restaurant/per-date token generation
└── realtime/
    ├── outbox.schema.ts         # Transactional outbox_events table
    ├── outbox.repository.ts     # Outbox repository & OutboxRelay background publisher
    ├── order-events.ts          # Standardized domain event dispatcher (order.*, payment.*, ready-tokens.*)
    └── socket.ts                # Authenticated Socket.IO server & tenant/order/pickup room guards
```

### Key Architectural Decisions

1. **Zero Circular Dependencies in Drizzle Schemas**:
   - All PostgreSQL enums live in `src/db/schema/enums.ts`.
   - Domain tables live in their respective module `*.schema.ts` files (`restaurants` -> `users`/`rbac` -> `staff`/`menu` -> `orders` -> `payments`).
   - All Drizzle `relations(...)` definitions live in `src/db/schema/relations.ts`, which imports module schemas without ever being imported back by them.
2. **Strict Multi-Tenant Isolation**:
   - Every tenant-owned table includes a non-null `restaurant_id` foreign key and composite tenant indexes.
3. **Monetary Precision**:
   - All currency values are stored as integer minor units (`*_paise`) with non-negative / positive database `CHECK` constraints to avoid floating-point rounding bugs.
4. **Concurrency-Safe Token Invariants**:
   - `daily_token_counters` enforces a unique `(restaurant_id, business_date)` key for atomic counter increments using the restaurant's configured timezone (`restaurants.timezone`).
   - `orders` enforces a partial unique index on `(restaurant_id, business_date, token_number) WHERE token_number IS NOT NULL`, guaranteeing tokens are unique and never reused on the same business date while keeping `token_number` `NULL` until payment is verified.
5. **Immutable Historical Order Snapshots**:
   - `order_items` stores `item_name_snapshot`, `variant_name_snapshot`, `customizations_snapshot`, and `unit_price_paise` so future menu edits do not alter past orders.
6. **Payment Verification Security**:
   - `payments` and `payment_transactions` separate initiation, webhook/gateway events, and staff manual verification (`verified_by_user_id`, `verified_at`, `idempotency_key`), ensuring static UPI QR payments are never auto-confirmed client-side.

## Database Tables Included

- `restaurants`
- `restaurant_settings`
- `restaurant_operating_hours`
- `users`
- `user_sessions`
- `password_reset_tokens`
- `roles`
- `permissions`
- `role_permissions`
- `restaurant_staff`
- `categories`
- `menu_items`
- `menu_item_variants`
- `daily_token_counters`
- `orders`
- `order_items`
- `order_status_history`
- `payments`
- `payment_transactions`
- `outbox_events`

## Environment Variables

Copy `.env.example` to `.env` and configure the required variables:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | HTTP & Socket.IO server port |
| `APP_NAME` | No | `restaurant-ordering-backend` | Service identifier in logs and health checks |
| `API_PREFIX` | No | `/api/v1` | Base API route prefix |
| `TRUST_PROXY` | No | `false` | Enable when running behind a reverse proxy |
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string |
| `DB_POOL_MAX` | No | `20` | Max connections in `pg` pool |
| `DB_IDLE_TIMEOUT_MS` | No | `30000` | Idle client timeout in ms |
| `DB_CONNECTION_TIMEOUT_MS` | No | `5000` | Connection acquisition timeout in ms |
| `DB_SSL` | No | `false` | Enable SSL for managed PostgreSQL |
| `CORS_ORIGINS` | No | `http://localhost:3000` | Comma-separated allowed browser origins |
| `COOKIE_SECRET` | **Yes** | — | At least 32 characters for signed cookies |
| `JWT_ACCESS_SECRET` | **Yes** | — | At least 32 characters |
| `JWT_REFRESH_SECRET` | **Yes** | — | At least 32 characters |
| `JWT_ACCESS_TTL_SECONDS` | No | `900` | Access token & cookie lifetime in seconds |
| `JWT_REFRESH_TTL_SECONDS` | No | `604800` | Refresh token & session lifetime in seconds |
| `PASSWORD_RESET_TTL_MINUTES` | No | `30` | Password reset token TTL in minutes |
| `COOKIE_DOMAIN` | No | — | Optional cookie domain for cross-subdomain auth |
| `PAYMENT_GATEWAY_SECRET` | Gateway only | — | Backend HMAC secret for online gateway checkout verification |
| `PAYMENT_WEBHOOK_SECRET` | Webhooks only | — | Backend HMAC secret for payment webhook signature verification |
| `RATE_LIMIT_WINDOW_MS` | No | `900000` | Rate-limit window in ms |
| `RATE_LIMIT_MAX` | No | `300` | Max requests per IP per window |
| `LOG_LEVEL` | No | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |
| `LOG_PRETTY` | No | `true` | Pretty-print logs in development |
| `SHUTDOWN_TIMEOUT_MS` | No | `10000` | Forced exit timeout during graceful shutdown |

## Setup & Running from a Fresh Database

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Create environment file**:
   ```bash
   cp .env.example .env
   ```
   Update `DATABASE_URL` and the 32+ character secrets in `.env`.
3. **Create the PostgreSQL database** (if it does not exist yet):
   ```bash
   createdb restaurant_ordering
   ```
4. **Run database migrations, seed RBAC, & create initial admin**:
   ```bash
   npm run db:migrate
   npm run db:seed
   npm run db:bootstrap-admin
   ```
5. **Start the development server**:
   ```bash
   npm run dev
   ```
6. **Verify health endpoints**:
   - `GET http://localhost:4000/health/live`
   - `GET http://localhost:4000/health/ready`
   - `GET http://localhost:4000/health`

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run development server with hot reload (`tsx watch`) |
| `npm run build` | Compile production TypeScript build into `dist/` |
| `npm run start` | Run compiled production server (`node dist/server.js`) |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint across `src/` and `tests/` |
| `npm test` | Run Vitest suite |
| `npm run db:generate` | Generate new Drizzle SQL migration files from schemas |
| `npm run db:migrate` | Apply pending SQL migrations to PostgreSQL |
| `npm run db:seed` | Seed default RBAC roles (`SUPER_ADMIN`, `RESTAURANT_OWNER`, `RESTAURANT_MANAGER`, `RESTAURANT_STAFF`) and permissions |
| `npm run db:bootstrap-admin` | Create initial `SUPER_ADMIN` + `RESTAURANT_OWNER` user and starter restaurant (`BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` optional in dev) |
| `npm run db:push` | Push schema directly in local prototyping |
| `npm run db:studio` | Open Drizzle Studio database explorer |

## API Documentation

- Authentication, RBAC, Restaurants, and Staff endpoints are documented in [docs/AUTH_AND_TENANCY_API.md](docs/AUTH_AND_TENANCY_API.md).
- Menu, Customer Ordering, Payments, and Token Management endpoints are documented in [docs/ORDERING_MENU_PAYMENTS_API.md](docs/ORDERING_MENU_PAYMENTS_API.md).
- Real-Time Socket.IO client integration, Outbox reliability, and Admin Dashboard/Analytics endpoints are documented in [docs/REALTIME_AND_ADMIN_API.md](docs/REALTIME_AND_ADMIN_API.md).
