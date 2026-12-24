# Real-Time Socket.IO & Restaurant Admin API Guide

## 1. Socket.IO Connection & Security Architecture

The Socket.IO server shares the HTTP server origin & port (`http://localhost:4000`) and validates CORS origins against `CORS_ORIGINS` with `credentials: true`.

### Authentication Modes

1. **Staff / Admin Dashboard**:
   - Browser clients automatically send the HTTP-only `ro_access_token` cookie on the Socket.IO handshake when `withCredentials: true` is enabled.
   - Non-browser or explicit token clients can also pass `auth: { token: "<accessToken>" }` or `Authorization: Bearer <accessToken>`.
   - On handshake, the server verifies the JWT and checks `user_sessions` (non-revoked, non-expired).

2. **Customer Order Tracking**:
   - Browser clients automatically send the HTTP-only `ro_order_<orderId>` cookie set by `POST /api/v1/public/restaurants/:slug/orders`, or pass `accessToken` in the `join:order` payload.

3. **Public Ready for Pickup / Customer Portal**:
   - Customers scanning the restaurant QR can join `join:pickup` with `{ slug }` (or `{ restaurantId }`).
   - This room **only** receives public, non-PII events (`ready-tokens.updated` and `restaurant.availability.updated`). Private customer names, phone numbers, and order details are never broadcast to this room.

---

## 2. Client Connection Examples

### Staff Dashboard Client (`socket.io-client`)

```ts
import { io } from "socket.io-client";

const socket = io(process.env.NEXT_PUBLIC_API_ORIGIN!, {
  withCredentials: true, // sends ro_access_token HTTP-only cookie
  transports: ["websocket", "polling"],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 10000,
});

const seenEventIds = new Set<string>();

function handleOnce(eventId: string | undefined, fn: () => void) {
  if (eventId && seenEventIds.has(eventId)) return;
  if (eventId) {
    seenEventIds.add(eventId);
    if (seenEventIds.size > 500) {
      const oldest = seenEventIds.values().next().value;
      if (oldest) seenEventIds.delete(oldest);
    }
  }
  fn();
}

socket.on("connect", () => {
  socket.emit("join:staff", { restaurantId }, (ack) => {
    if (!ack.ok) {
      console.error("Failed to join staff room:", ack.error);
      return;
    }
    // Always refetch authoritative PostgreSQL state after connect/reconnect
    queryClient.invalidateQueries({ queryKey: ["admin", restaurantId] });
  });
});

socket.on("order.created", (payload) =>
  handleOnce(payload.eventId, () => {
    queryClient.invalidateQueries({ queryKey: ["admin", restaurantId, "incoming"] });
    queryClient.invalidateQueries({ queryKey: ["admin", restaurantId, "dashboard"] });
  })
);

socket.on("order.ready", (payload) =>
  handleOnce(payload.eventId, () => {
    queryClient.invalidateQueries({ queryKey: ["admin", restaurantId] });
  })
);
```

### Customer Order Tracker & Public Portal Client

```ts
import { io } from "socket.io-client";

const socket = io(process.env.NEXT_PUBLIC_API_ORIGIN!, {
  withCredentials: true, // sends ro_order_<orderId> cookie if present
  transports: ["websocket", "polling"],
});

socket.on("connect", () => {
  // 1) Join public Ready for Pickup board for this restaurant
  socket.emit("join:pickup", { slug }, (ack) => {
    if (ack.ok) {
      // Initial authoritative snapshot returned in ack.data.readyTokens
      setReadyTokens(ack.data.readyTokens);
    }
  });

  // 2) If customer has an active order, join its private tracker room
  if (orderId) {
    socket.emit("join:order", { slug, orderId, accessToken }, (ack) => {
      if (ack.ok) {
        // Refetch GET /public/restaurants/:slug/orders/:orderId/track on reconnect
        refetchOrderTracking();
      }
    });
  }
});

socket.on("ready-tokens.updated", (payload) => {
  // Full authoritative list of READY, uncollected tokens from PostgreSQL
  setReadyTokens(payload.readyTokens);
});

socket.on("restaurant.availability.updated", () => {
  // Refetch menu / restaurant status
  queryClient.invalidateQueries({ queryKey: ["public", slug] });
});

socket.on("order.ready", (payload) => {
  // Notify customer their token is ready!
  refetchOrderTracking();
});

socket.on("order.completed", () => {
  refetchOrderTracking();
});
```

---

## 3. Room Authorization & Events Reference

### Client -> Server Events (with Ack)
- `join:staff` (`{ restaurantId }`) — Requires authenticated staff user with `orders:read` or `restaurants:read` in `restaurantId` (or `SUPER_ADMIN`). Returns `{ ok, data: { room } }`.
- `join:pickup` (`{ slug }` or `{ restaurantId }`) — Public room for Ready for Pickup display and restaurant availability notices. Returns `{ ok, data: { room, restaurantId, businessDate, readyTokens, isAcceptingOrders } }`.
- `join:order` (`{ slug?, restaurantId?, orderId, accessToken? }`) — Authorized for the customer holding the valid `accessToken` (or `ro_order_<orderId>` cookie) or authenticated staff with `orders:read` for that restaurant. Returns `{ ok, data: { room, orderId, status, tokenNumber, tokenDisplay } }`.
- `leave:room` (`{ room }`) — Leaves the specified Socket.IO room.

### Server -> Client Events
Every event includes `{ eventId, eventName, ... }` for client-side deduplication and originates from the PostgreSQL transactional `outbox_events` table.

| Event | Target Rooms | Payload Highlights |
| --- | --- | --- |
| `connection:ready` | Connected socket | `{ socketId, authenticated, serverTime }` |
| `order.created` | `restaurant:<id>:staff` | `{ orderId, restaurantId, orderNumber, status, tokenNumber, tokenDisplay, updatedAt }` |
| `order.confirmed` | `staff` + `order:<orderId>` | `{ orderId, restaurantId, orderNumber, fromStatus, status, tokenNumber, tokenDisplay, updatedAt }` |
| `order.preparing` | `staff` + `order:<orderId>` | Same as above |
| `order.ready` | `staff` + `order:<orderId>` | Same as above (followed by `ready-tokens.updated`) |
| `order.completed` | `staff` + `order:<orderId>` | Same as above (followed by `ready-tokens.updated`) |
| `order.cancelled` | `staff` + `order:<orderId>` | Same as above |
| `payment.updated` | `staff` + `order:<orderId>` | `{ paymentId, orderId, restaurantId, status, paymentMethod, updatedAt }` |
| `ready-tokens.updated` | `staff` + `restaurant:<id>:pickup` | `{ restaurantId, businessDate, readyTokens: [{ orderId, orderNumber, tokenNumber, tokenDisplay, readyAt }], updatedAt }` |
| `restaurant.availability.updated` | `staff` + `restaurant:<id>:pickup` | `{ restaurantId, isAcceptingOrders?, pauseReason?, menuItemId?, isMenuItemAvailable?, reason, updatedAt }` |

---

## 4. Reconnection & Reliability Guarantees

- **PostgreSQL as Source of Truth**: Socket.IO is an acceleration layer; every state change is committed to PostgreSQL first and persisted in `outbox_events`.
- **Outbox Relay**: `OutboxRelay` retries any `PENDING` outbox events periodically and marks them `PUBLISHED` once emitted; `eventId` is unique to prevent duplicate enqueues.
- **Reconnect Sync**: Clients should refetch via REST (`GET /public/restaurants/:slug/ready-tokens`, `GET /public/restaurants/:slug/orders/:orderId/track`, or `GET /restaurants/:restaurantId/admin/dashboard`) whenever `socket.on("connect")` fires after a disconnect.

---

## 5. Restaurant Admin APIs (`/api/v1/restaurants/:restaurantId/admin`)

All endpoints require `requireAuth` and `requireRestaurantAccess`.

- `GET /dashboard` (`orders:read`) — Today's business date summary (`counts`, `revenue`, `isAcceptingOrders`, `pauseReason`, `readyTokens`).
- `GET /orders/incoming` (`orders:read`) — Active queue orders (`PAYMENT_PENDING`, `CONFIRMED`, `PREPARING`) ordered oldest-first.
- `GET /orders/ready` (`orders:read`) — Currently `READY`, uncollected orders.
- `GET /orders/history` (`orders:read`) — Filterable history (`?status=&businessDate=&fromDate=&toDate=&search=&limit=&offset=`).
- `PATCH /orders/:orderId/status` (`orders:write`) — Transition order status (`CONFIRMED -> PREPARING -> READY -> COMPLETED`, cancellations/refunds) with history audit & real-time events.
- `PATCH /menu-items/:menuItemId/availability` (`menu:write`) — Toggle item availability and broadcast `restaurant.availability.updated`.
- `GET /analytics/sales` (`analytics:read`) — Sales analytics over `?fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD` (defaults to last 7 days in the restaurant's timezone): `summary`, `paymentMethodBreakdown`, `dailySeries`, and `topSellingItems`.

Related Admin endpoints already mounted under `/api/v1/restaurants/:restaurantId`:
- Settings & Operating Hours: `GET/PATCH /settings`, `GET/PUT /operating-hours`, `POST /orders/pause`, `POST /orders/resume`
- Staff Management: `GET/POST /staff`, `PATCH/DELETE /staff/:staffId`
- Menu Management: `categories`, `menu-items`, `variants`
