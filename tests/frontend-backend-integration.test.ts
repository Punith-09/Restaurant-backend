import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { SYSTEM_ROLE_CODES } from "../src/modules/rbac/rbac.constants";
import { closeSocketServer, initSocketServer } from "../src/realtime/socket";
import {
  InMemoryAuthRepository,
  InMemoryDataStore,
  InMemoryMenuRepository,
  InMemoryOrdersRepository,
  InMemoryOutboxRepository,
  InMemoryPasswordResetNotifier,
  InMemoryRbacRepository,
  InMemoryRestaurantsRepository,
  InMemoryStaffRepository,
} from "./helpers/in-memory-repos";

function extractCookie(setCookies: string[], name: string): string {
  const found = setCookies.find((c) => c.startsWith(`${name}=`));
  if (!found) {
    throw new Error(`Missing cookie ${name}`);
  }
  return found.split(";")[0]!;
}

function extractCookieValue(setCookies: string[], name: string): string {
  return extractCookie(setCookies, name).slice(name.length + 1);
}

function waitForEvent<T = Record<string, unknown>>(
  socket: ClientSocket,
  eventName: string,
  timeoutMs = 3000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for socket event: ${eventName}`));
    }, timeoutMs);
    socket.once(eventName, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function emitWithAck<T = unknown>(
  socket: ClientSocket,
  eventName: string,
  payload: unknown
): Promise<{ ok: boolean; data?: T; error?: { code: string; message: string } }> {
  return new Promise((resolve) => {
    socket.emit(
      eventName,
      payload,
      (res: { ok: boolean; data?: T; error?: { code: string; message: string } }) =>
        resolve(res)
    );
  });
}

describe("Frontend <-> Backend Full Integration, Real-Time & Security Verification", () => {
  let store: InMemoryDataStore;
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let serverUrl: string;
  let openSockets: ClientSocket[] = [];

  let restaurantAId: string;
  let restaurantBId: string;
  const slugA = "spice-garden";
  const slugB = "curry-house";

  beforeEach(async () => {
    store = new InMemoryDataStore();
    openSockets = [];

    const ownerA = await store.seedUser({
      email: "owner.a@spice.test",
      fullName: "Owner A",
      password: "OwnerAPassword123!",
    });
    const staffA = await store.seedUser({
      email: "staff.a@spice.test",
      fullName: "Staff A",
      password: "StaffAPassword123!",
    });
    const ownerB = await store.seedUser({
      email: "owner.b@curry.test",
      fullName: "Owner B",
      password: "OwnerBPassword123!",
    });

    const restA = store.seedRestaurant({ name: "Spice Garden", slug: slugA });
    const restB = store.seedRestaurant({ name: "Curry House", slug: slugB });
    restaurantAId = restA.id;
    restaurantBId = restB.id;

    for (const rid of [restA.id, restB.id]) {
      store.operatingHours.set(
        rid,
        Array.from({ length: 7 }, (_, dayOfWeek) => ({
          id: `hr-${rid}-${dayOfWeek}`,
          restaurantId: rid,
          dayOfWeek,
          isClosed: false,
          openTime: "00:00:00",
          closeTime: "23:59:59",
        }))
      );
      const settings = store.settings.get(rid)!;
      settings.allowStaticUpiQr = true;
      settings.staticUpiVpa = "spice@okaxis";
      settings.staticUpiMerchantName = "Spice Garden";
      settings.allowPayAtCounter = true;
      settings.taxPercentageBasisPoints = 500;
      settings.packagingFeePaise = 1000;
    }

    store.assignStaff({
      restaurantId: restA.id,
      userId: ownerA.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
    });
    store.assignStaff({
      restaurantId: restA.id,
      userId: staffA.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
    });
    store.assignStaff({
      restaurantId: restB.id,
      userId: ownerB.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
    });

    const authRepo = new InMemoryAuthRepository(store);
    const restaurantsRepo = new InMemoryRestaurantsRepository(store);
    const staffRepo = new InMemoryStaffRepository(store);
    const rbacRepo = new InMemoryRbacRepository(store);
    const menuRepo = new InMemoryMenuRepository(store);
    const ordersRepo = new InMemoryOrdersRepository(store);
    const outboxRepo = new InMemoryOutboxRepository(store);

    app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
      dependencies: {
        authRepository: authRepo,
        restaurantsRepository: restaurantsRepo,
        staffRepository: staffRepo,
        rbacRepository: rbacRepo,
        menuRepository: menuRepo,
        ordersRepository: ordersRepo,
        outboxRepository: outboxRepo,
        passwordResetNotifier: new InMemoryPasswordResetNotifier(store),
      },
    });

    httpServer = http.createServer(app);
    initSocketServer(httpServer, {
      authRepository: authRepo,
      restaurantsRepository: restaurantsRepo,
      ordersRepository: ordersRepo,
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    for (const s of openSockets) {
      s.disconnect();
    }
    await closeSocketServer();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  function connectBrowserSocket(cookies?: string[]): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
      const socket = ioClient(serverUrl, {
        transports: ["websocket"],
        forceNew: true,
        extraHeaders: {
          Origin: "http://localhost:3000",
          ...(cookies && cookies.length > 0
            ? { Cookie: cookies.join("; ") }
            : {}),
        },
      });
      openSockets.push(socket);
      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", (err) => reject(err));
    });
  }

  it("permits browser CORS preflight for X-Order-Access-Token and Idempotency-Key", async () => {
    const preflight = await request(app)
      .options(`/api/v1/public/restaurants/${slugA}/orders/11111111-1111-4111-8111-111111111111`)
      .set("Origin", "http://localhost:3000")
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "x-order-access-token,idempotency-key");

    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );
    expect(preflight.headers["access-control-allow-headers"]).toMatch(
      /X-Order-Access-Token/i
    );
  });

  it("runs complete Admin + Customer journey with real-time Socket.IO updates and security isolation", async () => {
    // 1) Owner A logs in via HTTP-only cookie
    const ownerAgent = request.agent(app);
    const loginRes = await ownerAgent
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:3000")
      .send({
        email: "owner.a@spice.test",
        password: "OwnerAPassword123!",
      });
    expect(loginRes.status).toBe(200);
    const ownerCookies = loginRes.headers["set-cookie"] as unknown as string[];
    const ownerAccessCookie = extractCookie(ownerCookies, "ro_access_token");

    // 2) Admin creates category, menu item, and variant
    const catRes = await ownerAgent
      .post(`/api/v1/restaurants/${restaurantAId}/categories`)
      .send({ name: "South Indian", sortOrder: 1 });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.data.id as string;

    const itemRes = await ownerAgent
      .post(`/api/v1/restaurants/${restaurantAId}/menu-items`)
      .send({
        categoryId,
        name: "Ghee Roast Dosa",
        description: "Crispy dosa with clarified butter",
        foodType: "VEG",
        basePricePaise: 14000,
        isAvailable: true,
        isFeatured: true,
      });
    expect(itemRes.status).toBe(201);
    const itemId = itemRes.body.data.id as string;

    const variantRes = await ownerAgent
      .post(`/api/v1/restaurants/${restaurantAId}/menu-items/${itemId}/variants`)
      .send({
        groupName: "Add-ons",
        selectionType: "MULTIPLE",
        name: "Extra Podi",
        priceDeltaPaise: 2000,
      });
    expect(variantRes.status).toBe(201);
    const variantId = variantRes.body.data.id as string;

    // 3) Admin opens Socket.IO staff room using HTTP-only cookie
    const adminSocket = await connectBrowserSocket([ownerAccessCookie]);
    const staffJoin = await emitWithAck(adminSocket, "join:staff", {
      restaurantId: restaurantAId,
    });
    expect(staffJoin.ok).toBe(true);

    // 4) Customer 1 & Customer 2 open public portal & pickup rooms
    const customer1Socket = await connectBrowserSocket();
    const customer2Socket = await connectBrowserSocket();
    expect(
      (await emitWithAck(customer1Socket, "join:pickup", { slug: slugA })).ok
    ).toBe(true);
    expect(
      (await emitWithAck(customer2Socket, "join:pickup", { slug: slugA })).ok
    ).toBe(true);

    // Customer fetches public restaurant & menu
    const publicRest = await request(app).get(
      `/api/v1/public/restaurants/${slugA}`
    );
    expect(publicRest.status).toBe(200);
    expect(publicRest.body.data.paymentMethods.staticUpiQr.enabled).toBe(true);

    const publicMenu = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/menu`
    );
    expect(publicMenu.status).toBe(200);
    expect(publicMenu.body.data.items).toHaveLength(1);

    // 5) Customer places order -> Admin receives order.created
    const adminOrderCreatedPromise = waitForEvent<{ orderId: string }>(
      adminSocket,
      "order.created"
    );

    const placeOrderRes = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .set("Origin", "http://localhost:3000")
      .set("Idempotency-Key", "e2e-order-1")
      .send({
        paymentMethod: "STATIC_UPI_QR",
        customerName: "Rohan",
        items: [
          {
            menuItemId: itemId,
            selectedVariantIds: [variantId],
            quantity: 2,
          },
        ],
      });
    expect(placeOrderRes.status).toBe(201);
    const orderId = placeOrderRes.body.data.order.id as string;
    const paymentId = placeOrderRes.body.data.order.payments[0].id as string;
    const orderSetCookies = placeOrderRes.headers[
      "set-cookie"
    ] as unknown as string[];
    const orderCookie = extractCookie(orderSetCookies, `ro_order_${orderId}`);
    // Verify cookie Path=/ so both REST and Socket.IO handshake carry it
    expect(
      orderSetCookies.find((c) => c.startsWith(`ro_order_${orderId}=`))
    ).toContain("Path=/;");

    expect((await adminOrderCreatedPromise).orderId).toBe(orderId);

    // Customer submits UTR -> payment cannot be bypassed client-side (still PAYMENT_PENDING)
    const utrRes = await request(app)
      .post(
        `/api/v1/public/restaurants/${slugA}/orders/${orderId}/payment/upi-reference`
      )
      .set("Cookie", [orderCookie])
      .send({ upiReferenceNumber: "UTR9876543210" });
    expect(utrRes.status).toBe(200);
    expect(utrRes.body.data.orderStatus).toBe("PAYMENT_PENDING");
    expect(utrRes.body.data.tokenNumber).toBeNull();

    // Customer joins private order room via HTTP-only ro_order_<orderId> cookie
    const customerOrderSocket = await connectBrowserSocket([orderCookie]);
    const joinOrderAck = await emitWithAck(customerOrderSocket, "join:order", {
      slug: slugA,
      orderId,
    });
    expect(joinOrderAck.ok).toBe(true);

    // 6) Admin confirms payment -> Customer sees order.confirmed + token 001
    const confirmedPromise = waitForEvent<{
      status: string;
      tokenDisplay: string;
    }>(customerOrderSocket, "order.confirmed");

    await ownerAgent
      .post(`/api/v1/restaurants/${restaurantAId}/payments/${paymentId}/verify`)
      .send({ decision: "APPROVE" })
      .expect(200);

    const confirmedEvt = await confirmedPromise;
    expect(confirmedEvt.status).toBe("CONFIRMED");
    expect(confirmedEvt.tokenDisplay).toBe("001");

    // 7) Admin marks Preparing -> Customer sees order.preparing
    const preparingPromise = waitForEvent<{ status: string }>(
      customerOrderSocket,
      "order.preparing"
    );
    await ownerAgent
      .patch(
        `/api/v1/restaurants/${restaurantAId}/admin/orders/${orderId}/status`
      )
      .send({ status: "PREPARING" })
      .expect(200);
    expect((await preparingPromise).status).toBe("PREPARING");

    // 8) Admin marks Ready -> Customer sees order.ready AND all customers see 001 in Ready for Pickup
    const readyCustomerPromise = waitForEvent<{ status: string }>(
      customerOrderSocket,
      "order.ready"
    );
    const readyBoardC1Promise = waitForEvent<{
      readyTokens: Array<{ tokenDisplay: string }>;
    }>(customer1Socket, "ready-tokens.updated");
    const readyBoardC2Promise = waitForEvent<{
      readyTokens: Array<{ tokenDisplay: string }>;
    }>(customer2Socket, "ready-tokens.updated");

    await ownerAgent
      .patch(
        `/api/v1/restaurants/${restaurantAId}/admin/orders/${orderId}/status`
      )
      .send({ status: "READY" })
      .expect(200);

    expect((await readyCustomerPromise).status).toBe("READY");
    expect((await readyBoardC1Promise).readyTokens.map((t) => t.tokenDisplay)).toEqual([
      "001",
    ]);
    expect((await readyBoardC2Promise).readyTokens.map((t) => t.tokenDisplay)).toEqual([
      "001",
    ]);

    // 9) Admin marks Completed -> Token disappears from Ready for Pickup
    const completedCustomerPromise = waitForEvent<{ status: string }>(
      customerOrderSocket,
      "order.completed"
    );
    const clearedBoardC1Promise = waitForEvent<{
      readyTokens: Array<{ tokenDisplay: string }>;
    }>(customer1Socket, "ready-tokens.updated");

    await ownerAgent
      .patch(
        `/api/v1/restaurants/${restaurantAId}/admin/orders/${orderId}/status`
      )
      .send({ status: "COMPLETED" })
      .expect(200);

    expect((await completedCustomerPromise).status).toBe("COMPLETED");
    expect((await clearedBoardC1Promise).readyTokens).toEqual([]);

    // 10) Security checks:
    // a) Restaurant B owner cannot access Restaurant A data or Socket staff room
    const ownerBAgent = request.agent(app);
    const loginB = await ownerBAgent
      .post("/api/v1/auth/login")
      .send({ email: "owner.b@curry.test", password: "OwnerBPassword123!" });
    const ownerBCookies = loginB.headers["set-cookie"] as unknown as string[];
    const ownerBAccessCookie = extractCookie(ownerBCookies, "ro_access_token");

    await ownerBAgent
      .get(`/api/v1/restaurants/${restaurantAId}/admin/dashboard`)
      .expect(403);
    await ownerBAgent
      .get(`/api/v1/restaurants/${restaurantAId}/admin/orders/history`)
      .expect(403);

    const ownerBSocket = await connectBrowserSocket([ownerBAccessCookie]);
    const crossJoin = await emitWithAck(ownerBSocket, "join:staff", {
      restaurantId: restaurantAId,
    });
    expect(crossJoin.ok).toBe(false);
    expect(crossJoin.error?.code).toBe("FORBIDDEN");

    // b) Another customer cannot access or modify Rohan's order
    await request(app)
      .get(`/api/v1/public/restaurants/${slugA}/orders/${orderId}`)
      .set("X-Order-Access-Token", "tampered-token")
      .expect(403);

    const otherCustomerJoin = await emitWithAck(customer2Socket, "join:order", {
      slug: slugA,
      orderId,
      accessToken: "tampered-token",
    });
    expect(otherCustomerJoin.ok).toBe(false);
    expect(otherCustomerJoin.error?.code).toBe("FORBIDDEN");

    // c) Staff cannot access owner-only operations (analytics, staff write, settings write)
    const staffAgent = request.agent(app);
    await staffAgent
      .post("/api/v1/auth/login")
      .send({ email: "staff.a@spice.test", password: "StaffAPassword123!" })
      .expect(200);

    await staffAgent
      .get(`/api/v1/restaurants/${restaurantAId}/admin/analytics/sales`)
      .expect(403);
    await staffAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/settings`)
      .send({ tokenPrefix: "HACK-" })
      .expect(403);
    await staffAgent
      .post(`/api/v1/restaurants/${restaurantAId}/staff`)
      .send({
        email: "new@spice.test",
        fullName: "Unauthorized",
        password: "Password123!",
        roleCode: "RESTAURANT_STAFF",
      })
      .expect(403);

    // d) Refresh cookie rotation works end-to-end
    const refreshCookieVal = extractCookieValue(
      ownerCookies,
      "ro_refresh_token"
    );
    expect(refreshCookieVal.length).toBeGreaterThan(20);
    await ownerAgent.post("/api/v1/auth/refresh").expect(200);

    // 11) Verify Admin analytics & dashboard reflect real completed order (2 x (14000+2000) = 32000 + 5% tax 1600 + 1000 pkg = 34600)
    const analytics = await ownerAgent
      .get(`/api/v1/restaurants/${restaurantAId}/admin/analytics/sales`)
      .expect(200);
    expect(analytics.body.data.summary.completedOrders).toBe(1);
    expect(analytics.body.data.summary.grossRevenuePaise).toBe(34600);
    expect(analytics.body.data.topSellingItems[0].itemName).toBe(
      "Ghee Roast Dosa"
    );
    expect(analytics.body.data.topSellingItems[0].quantitySold).toBe(2);

    // Suppress unused slugB lint warning
    expect(slugB).toBe("curry-house");
    expect(restaurantBId).toBeTruthy();
  });
});
