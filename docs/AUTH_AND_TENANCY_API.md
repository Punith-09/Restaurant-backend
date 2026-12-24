# Authentication, RBAC & Multi-Tenant API Reference

Base prefix: `/api/v1` (configurable via `API_PREFIX`).

All responses use a consistent envelope:
- Success: `{ "success": true, "data": ... }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": [...], "requestId": "..." } }`

Browser authentication uses HTTP-only cookies:
- `ro_access_token` (`HttpOnly`, `SameSite=Lax`, `Path=/`)
- `ro_refresh_token` (`HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`)

Non-browser API clients may also pass `Authorization: Bearer <accessToken>`.

---

## 1. Authentication (`/api/v1/auth`)

### `POST /api/v1/auth/login`
Logs in a platform super admin, restaurant owner, manager, or staff member using Argon2id password verification and creates a persisted `user_sessions` record.

- **Body**:
  ```json
  {
    "email": "owner@example.com",
    "password": "StrongPassword123!",
    "restaurantSlug": "spice-garden"
  }
  ```
  (`restaurantSlug` is optional; if supplied by non-super-admin users, membership in that restaurant is verified.)
- **Response (`200`)**: Sets `ro_access_token` & `ro_refresh_token` HTTP-only cookies and returns:
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "uuid",
        "email": "owner@example.com",
        "fullName": "Owner Name",
        "isPlatformAdmin": false
      },
      "memberships": [
        {
          "staffId": "uuid",
          "restaurantId": "uuid",
          "restaurantName": "Spice Garden",
          "restaurantSlug": "spice-garden",
          "roleId": "uuid",
          "roleCode": "RESTAURANT_OWNER",
          "roleName": "Restaurant Owner",
          "permissions": ["restaurants:read", "restaurants:update", "staff:write", "..."]
        }
      ],
      "session": {
        "id": "uuid",
        "accessExpiresAt": "2026-12-24T09:15:00.000Z",
        "refreshExpiresAt": "2026-12-31T09:00:00.000Z"
      }
    }
  }
  ```

### `POST /api/v1/auth/refresh`
Rotates the refresh token in `ro_refresh_token` and issues a new `ro_access_token` + `ro_refresh_token` pair. Presenting a previously rotated/revoked refresh token immediately revokes the session (`401`).

### `POST /api/v1/auth/logout`
Revokes the active session in `user_sessions` and clears auth cookies.

### `POST /api/v1/auth/logout-all` *(Authenticated)*
Revokes all active sessions for the current user and clears auth cookies.

### `POST /api/v1/auth/forgot-password`
- **Body**: `{ "email": "owner@example.com" }`
- **Response (`200`)**: Generic confirmation message (prevents account enumeration). Creates a SHA-256 hashed reset token in `password_reset_tokens` with TTL `PASSWORD_RESET_TTL_MINUTES`.

### `POST /api/v1/auth/reset-password`
- **Body**: `{ "token": "<opaque-token>", "newPassword": "NewStrongPassword123!" }`
- **Response (`200`)**: Updates password hash, marks token used, and revokes all active sessions for that user.

### `POST /api/v1/auth/change-password` *(Authenticated)*
- **Body**: `{ "currentPassword": "...", "newPassword": "..." }`
- **Response (`200`)**: Verifies current password, updates hash, and revokes all other sessions.

### `GET /api/v1/auth/me` *(Authenticated)*
Returns the current logged-in user and active restaurant memberships with resolved roles & permissions.

---

## 2. Current User (`/api/v1/users`)

### `GET /api/v1/users/me` *(Authenticated)*
Returns the current logged-in user profile and restaurant memberships.

---

## 3. Restaurants (`/api/v1/restaurants`)

### `POST /api/v1/restaurants` *(Authenticated + `SUPER_ADMIN`)*
Creates a new restaurant tenant with default `restaurant_settings`, 7-day `restaurant_operating_hours`, and optional initial `RESTAURANT_OWNER` user/staff assignment.

- **Body**:
  ```json
  {
    "name": "Spice Garden",
    "slug": "spice-garden",
    "timezone": "Asia/Kolkata",
    "city": "Bengaluru",
    "owner": {
      "email": "owner@spicegarden.in",
      "fullName": "Asha Rao",
      "password": "StrongPassword123!"
    }
  }
  ```

### `GET /api/v1/restaurants` *(Authenticated)*
- `SUPER_ADMIN`: Returns all active restaurants.
- Restaurant owners/managers/staff: Returns **only** restaurants where the user holds an `ACTIVE` membership.

### `GET /api/v1/restaurants/:restaurantId` *(Tenant-scoped + `restaurants:read`)*
Returns full restaurant details, settings, and operating hours for `:restaurantId`. Cross-tenant access returns `403`.

### `PATCH /api/v1/restaurants/:restaurantId` *(Tenant-scoped + `restaurants:update`, Owner/SuperAdmin)*
Updates restaurant profile details for `:restaurantId`. Parameter tampering (`X-Restaurant-Id`, query `restaurantId`, or body `restaurantId` mismatch) is rejected with `403`.

---

## 4. Staff Management (`/api/v1/restaurants/:restaurantId/staff`)

All endpoints enforce `requireAuth`, `requireRestaurantAccess`, and staff permissions:

- `GET /` (`staff:read` — Owner, Manager): Lists staff members of `:restaurantId`.
- `POST /` (`staff:write` — Owner): Assigns an existing user or creates a new staff user (with Argon2id password hash) and binds them to `:restaurantId` with a valid role (`RESTAURANT_MANAGER`, `RESTAURANT_STAFF`, custom tenant role, or `RESTAURANT_OWNER` if caller is owner/super-admin). Assigning `SUPER_ADMIN` is forbidden (`403`).
- `PATCH /:staffId` (`staff:write` — Owner): Updates role or status (`ACTIVE` / `INVITED` / `SUSPENDED`) strictly within `:restaurantId`. Prevents demoting/suspending the last active owner.
- `DELETE /:staffId` (`staff:write` — Owner): Removes staff assignment strictly within `:restaurantId`. Prevents removing the last active owner.

---

## 5. Roles & Permissions (`/api/v1/rbac` & `/api/v1/restaurants/:restaurantId/roles`)

- `GET /api/v1/rbac/permissions` *(Authenticated)*: Lists all system permission codes.
- `GET /api/v1/rbac/roles` *(Authenticated)*: Lists system role definitions and permissions.
- `GET /api/v1/restaurants/:restaurantId/roles` *(Tenant-scoped + `roles:read`)*: Lists available system roles (excluding `SUPER_ADMIN` for non-super-admins) plus custom roles defined for `:restaurantId`.
- `POST /api/v1/restaurants/:restaurantId/roles` *(Tenant-scoped + `roles:write` — Owner)*: Creates an extensible custom role scoped to `:restaurantId` with validated permission codes.
- `PATCH /api/v1/restaurants/:restaurantId/roles/:roleId/permissions` *(Tenant-scoped + `roles:write` — Owner)*: Replaces permissions on a custom role owned by `:restaurantId` (system roles remain immutable).
