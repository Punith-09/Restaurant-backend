# Menu, Customer Ordering, Payment & Token Management API Reference

Base prefix: `/api/v1` (configurable via `API_PREFIX`).

---

## 1. Staff Menu, Settings, Hours & Pause/Resume (`/api/v1/restaurants/:restaurantId`)

All staff endpoints require `requireAuth`, `requireRestaurantAccess`, and the listed RBAC permission.

### Categories
- `GET /categories` (`menu:read`) — List categories sorted by `sortOrder`.
- `POST /categories` (`menu:write`) — Create category (`name`, `description?`, `sortOrder?`, `isActive?`).
- `PATCH /categories/:categoryId` (`menu:write`) — Update category.
- `DELETE /categories/:categoryId` (`menu:write`) — Soft-delete category (blocked with `409` if active items exist).

### Menu Items
- `GET /menu-items` (`menu:read`) — List/search items (`?q=...&categoryId=...&foodType=VEG|NON_VEG|EGG|VEGAN&isAvailable=true|false&isFeatured=true|false`).
- `POST /menu-items` (`menu:write`) — Create menu item (`categoryId`, `name`, `description?`, `imageUrl?`, `foodType?`, `basePricePaise`, `isAvailable?`, `isFeatured?`, `sortOrder?`, `prepTimeMinutes?`).
- `GET /menu-items/:menuItemId` (`menu:read`) — Get item with variants.
- `PATCH /menu-items/:menuItemId` (`menu:write`) — Update item details/price/image.
- `PATCH /menu-items/:menuItemId/availability` (`menu:write`) — Quick availability toggle `{ "isAvailable": boolean }`.
- `DELETE /menu-items/:menuItemId` (`menu:write`) — Soft-delete item.

### Variants & Customisations
- `POST /menu-items/:menuItemId/variants` (`menu:write`) — Add variant/customisation (`groupName`, `selectionType: "SINGLE" | "MULTIPLE"`, `name`, `priceDeltaPaise`, `isDefault?`, `isAvailable?`, `sortOrder?`).
- `PATCH /menu-items/:menuItemId/variants/:variantId` (`menu:write`) — Update variant/customisation.
- `DELETE /menu-items/:menuItemId/variants/:variantId` (`menu:write`) — Soft-delete variant.

### Restaurant Settings, Operating Hours & Order Pause
- `GET /settings` (`settings:read`)
- `PATCH /settings` (`settings:write`) — Configure `allowStaticUpiQr`, `staticUpiVpa`, `staticUpiMerchantName`, `staticUpiQrImageUrl`, `allowOnlineGateway`, `onlineGatewayProvider`, `allowPayAtCounter`, `tokenPrefix`, `estimatedPrepMinutes`, `taxPercentageBasisPoints`, `packagingFeePaise`, `autoConfirmPaidOrders`.
- `GET /operating-hours` (`restaurants:read`)
- `PUT /operating-hours` (`settings:write`) — Update `hours: [{ dayOfWeek: 0..6, isClosed, openTime, closeTime }]`.
- `POST /orders/pause` (`orders:pause`) — Pause incoming customer orders (`{ reason? }`).
- `POST /orders/resume` (`orders:pause`) — Resume incoming customer orders.

---

## 2. Public Customer Ordering (`/api/v1/public/restaurants/:slug`)

- `GET /restaurants/:slug` — Public restaurant details, enabled payment methods, operating hours, `isAcceptingOrders`, `isCurrentlyOpen`.
- `GET /restaurants/:slug/menu` — Active categories & available menu items/variants only (supports `?q=&categoryId=&foodType=`).
- `GET /restaurants/:slug/ready-tokens` — Currently `READY`, uncollected tokens for the restaurant's current business date.
- `POST /restaurants/:slug/orders` — Create order (supports `Idempotency-Key` header). Backend validates item/variant availability and calculates all prices, tax, packaging fees, and totals. Generates an opaque `customerAccessToken` (stored hashed in `orders.customer_access_token_hash` and set as HTTP-only cookie `ro_order_<orderId>`).
  ```json
  {
    "paymentMethod": "STATIC_UPI_QR",
    "customerName": "Ananya",
    "customerPhone": "9876543210",
    "items": [
      {
        "menuItemId": "uuid",
        "selectedVariantIds": ["uuid-variant", "uuid-addon"],
        "quantity": 2,
        "specialInstructions": "Less spicy"
      }
    ]
  }
  ```
- `GET /restaurants/:slug/orders/:orderId` — Customer order details (requires valid `ro_order_<orderId>` HTTP-only cookie or `X-Order-Access-Token` header).
- `GET /restaurants/:slug/orders/:orderId/track` — Customer real-time order tracking + status history (requires customer order access token).
- `POST /restaurants/:slug/orders/:orderId/payment/upi-reference` — Submit UPI reference/UTR (`{ upiReferenceNumber }`) for manual verification. **Does not confirm the order or generate a token.**
- `POST /restaurants/:slug/orders/:orderId/payment/verify-gateway` — Verify online gateway checkout signature (`{ providerOrderId, providerPaymentId, signature }`) on the backend, confirm order, and allocate token atomically.

---

## 3. Staff Orders, Payments & Webhooks

### Staff Orders (`/api/v1/restaurants/:restaurantId/orders`)
- `GET /` (`orders:read`) — Filter by `?status=&businessDate=YYYY-MM-DD&search=`.
- `GET /:orderId` (`orders:read`) — Full order details, snapshots, payments, and status history.
- `PATCH /:orderId/status` (`orders:write`) — Validated transitions (`CONFIRMED -> PREPARING -> READY -> COMPLETED`, plus `CANCELLED` / refund states). Records `order_status_history` and emits Socket.IO updates.

### Staff Payments (`/api/v1/restaurants/:restaurantId/payments`)
- `GET /` (`payments:read`) — Filter by `?status=&paymentMethod=`.
- `POST /:paymentId/verify` (`payments:verify`) — Manually approve or reject `STATIC_UPI_QR` / `PAY_AT_COUNTER` payment (`{ decision: "APPROVE" | "REJECT", reason?, upiReferenceNumber? }`). On `APPROVE`, verifies payment, allocates the next atomic daily token for the restaurant's timezone, confirms the order, and logs `order_status_history` in one transaction.
- `POST /:paymentId/refund` (`payments:verify`) — Transition verified payment/order to `REFUND_PENDING` or `REFUNDED`.

### Payment Webhooks (`/api/v1/webhooks/payments/:provider`)
- `POST /:provider` — Verifies `X-Webhook-Signature` HMAC-SHA256 against `PAYMENT_WEBHOOK_SECRET` using constant-time comparison and deduplicates by `eventId` (`provider_transaction_id`) before confirming/failing payment and allocating a token.
