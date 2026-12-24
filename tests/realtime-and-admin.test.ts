import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { SYSTEM_ROLE_CODES } from "../src/modules/rbac/rbac.constants";
import { OutboxRelay } from "../src/realtime/outbox.repository";
import {
  closeSocketServer,
  getSocketServer,
  initSocketServer,
} from "../src/realtime/socket";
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

function extractCookieValue(
  setCookieHeaders: string[],
  cookieName: string
): string {
  const match = setCookieHeaders.find((c) => c.startsWith(`${cookieName}=`));
  if (!match) {
    throw new Error(`Missing cookie ${cookieName}`);
  }
  const valuePart = match.split(";")[0]!;
  return valuePart.slice(cookieName.length + 1);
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
): Promise<{
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}> {
  return new Promise((resolve) => {
    socket.emit(
      eventName,
      payload,
      (res: { ok: boolean; data?: T; error?: { code: string; message: string } }) =>
        resolve(res)
    );
  });
}

describe("Real-time Socket.IO, Outbox & Admin APIs", () => {
  let store: InMemoryDataStore;
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let serverUrl: string;
  let openSockets: ClientSocket[] = [];

  let restaurantAId: string;
  let restaurantBId: string;
  const slugA = "spice-garden";
  const slugB = "curry-house";
  let itemAId: string;
  let itemBId: string;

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
      settings.allowPayAtCounter = true;
      settings.allowStaticUpiQr = true;
      settings.staticUpiVpa = "merchant@upi";
      settings.taxPercentageBasisPoints = 500;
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

    const catA = await menuRepo.createCategory({
      restaurantId: restA.id,
      name: "Starters",
    });
    itemAId = (
      await menuRepo.createMenuItem({
        restaurantId: restA.id,
        categoryId: catA.id,
        name: "Paneer Tikka",
        basePricePaise: 20000,
      })
    ).id;

    const catB = await menuRepo.createCategory({
      restaurantId: restB.id,
      name: "Mains",
    });
    itemBId = (
      await menuRepo.createMenuItem({
        restaurantId: restB.id,
        categoryId: catB.id,
        name: "Dal Makhani",
        basePricePaise: 18000,
      })
    ).id;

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

  function connectClient(token?: string): Promise<ClientSocket> {
    return new Promise((resolve, reject) => {
      const socket = ioClient(serverUrl, {
        transports: ["websocket"],
        forceNew: true,
        ...(token ? { auth: { token } } : {}),
      });
      openSockets.push(socket);
      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", (err) => reject(err));
    });
  }

  async function loginAndGetCookies(email: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post("/api/v1/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    const setCookies = res.headers["set-cookie"] as unknown as string[];
    const accessToken = extractCookieValue(setCookies, "ro_access_token");
    return { agent, accessToken };
  }

  it("enforces restaurant room isolation and broadcasts Ready for Pickup insertion/removal without leaking PII", async () => {
    const { agent: ownerAAgent, accessToken: ownerAToken } =
      await loginAndGetCookies("owner.a@spice.test", "OwnerAPassword123!");
    const { accessToken: ownerBToken } = await loginAndGetCookies(
      "owner.b@curry.test",
      "OwnerBPassword123!"
    );

    const anonSocket = await connectClient();
    const staffASocket = await connectClient(ownerAToken);
    const staffBSocket = await connectClient(ownerBToken);
    const pickupASocket = await connectClient();

    // Unauthenticated client cannot join staff room
    const anonJoinStaff = await emitWithAck(anonSocket, "join:staff", {
      restaurantId: restaurantAId,
    });
    expect(anonJoinStaff.ok).toBe(false);
    expect(anonJoinStaff.error?.code).toBe("UNAUTHORIZED");

    // Owner A cannot join Restaurant B's staff room
    const crossStaffJoin = await emitWithAck(staffASocket, "join:staff", {
      restaurantId: restaurantBId,
    });
    expect(crossStaffJoin.ok).toBe(false);
    expect(crossStaffJoin.error?.code).toBe("FORBIDDEN");

    // Owner A joins Restaurant A staff room; Owner B joins Restaurant B staff room
    const joinStaffA = await emitWithAck(staffASocket, "join:staff", {
      restaurantId: restaurantAId,
    });
    expect(joinStaffA.ok).toBe(true);

    const joinStaffB = await emitWithAck(staffBSocket, "join:staff", {
      restaurantId: restaurantBId,
    });
    expect(joinStaffB.ok).toBe(true);

    // Public pickup portal joins Restaurant A pickup board
    const joinPickupA = await emitWithAck<{
      readyTokens: unknown[];
      isAcceptingOrders: boolean;
    }>(pickupASocket, "join:pickup", { slug: slugA });
    expect(joinPickupA.ok).toBe(true);
    expect(joinPickupA.data?.readyTokens).toEqual([]);

    // Track unexpected events on staffBSocket and PII leaks on pickupASocket
    const staffBReceivedEvents: string[] = [];
    staffBSocket.onAny((eventName) => {
      if (eventName !== "connection:ready") {
        staffBReceivedEvents.push(eventName);
      }
    });

    const pickupReceivedPayloads: Array<{ event: string; payload: unknown }> = [];
    pickupASocket.onAny((eventName, payload) => {
      if (eventName !== "connection:ready") {
        pickupReceivedPayloads.push({ event: eventName, payload });
      }
    });

    // Customer places Order in Restaurant A -> staffASocket receives order.created
    const orderCreatedPromise = waitForEvent<{
      orderId: string;
      status: string;
    }>(staffASocket, "order.created");

    const placeRes = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        customerName: "Private Customer",
        customerPhone: "9999988888",
        items: [{ menuItemId: itemAId, quantity: 1 }],
      });
    expect(placeRes.status).toBe(201);
    const orderAId = placeRes.body.data.order.id as string;
    const paymentAId = placeRes.body.data.order.payments[0].id as string;
    const customerTokenA = placeRes.body.data.customerAccessToken as string;

    const createdEvt = await orderCreatedPromise;
    expect(createdEvt.orderId).toBe(orderAId);

    // Unauthorized customer cannot join order tracking room
    const unauthorizedOrderJoin = await emitWithAck(anonSocket, "join:order", {
      slug: slugA,
      orderId: orderAId,
      accessToken: "wrong-token",
    });
    expect(unauthorizedOrderJoin.ok).toBe(false);
    expect(unauthorizedOrderJoin.error?.code).toBe("FORBIDDEN");

    // Authorized customer joins order tracking room
    const customerTrackerSocket = await connectClient();
    const joinOrderA = await emitWithAck(customerTrackerSocket, "join:order", {
      slug: slugA,
      orderId: orderAId,
      accessToken: customerTokenA,
    });
    expect(joinOrderA.ok).toBe(true);

    // Payment verified -> order.confirmed & payment.updated emitted
    const confirmedCustomerPromise = waitForEvent<{
      status: string;
      tokenDisplay: string;
    }>(customerTrackerSocket, "order.confirmed");
    const paymentUpdatedPromise = waitForEvent<{ status: string }>(
      staffASocket,
      "payment.updated"
    );

    await ownerAAgent
      .post(`/api/v1/restaurants/${restaurantAId}/payments/${paymentAId}/verify`)
      .send({ decision: "APPROVE" })
      .expect(200);

    const confirmedEvt = await confirmedCustomerPromise;
    expect(confirmedEvt.status).toBe("CONFIRMED");
    expect(confirmedEvt.tokenDisplay).toBe("001");
    expect((await paymentUpdatedPromise).status).toBe("VERIFIED");

    // CONFIRMED -> PREPARING -> order.preparing
    const preparingPromise = waitForEvent<{ status: string }>(
      customerTrackerSocket,
      "order.preparing"
    );
    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${orderAId}/status`)
      .send({ status: "PREPARING" })
      .expect(200);
    expect((await preparingPromise).status).toBe("PREPARING");

    // PREPARING -> READY -> order.ready + ready-tokens.updated (token 001 inserted)
    const readyCustomerPromise = waitForEvent<{
      status: string;
      tokenDisplay: string;
    }>(customerTrackerSocket, "order.ready");
    const readyBoardInsertPromise = waitForEvent<{
      readyTokens: Array<{ tokenDisplay: string }>;
    }>(pickupASocket, "ready-tokens.updated");

    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${orderAId}/status`)
      .send({ status: "READY" })
      .expect(200);

    expect((await readyCustomerPromise).tokenDisplay).toBe("001");
    const boardAfterReady = await readyBoardInsertPromise;
    expect(boardAfterReady.readyTokens.map((t) => t.tokenDisplay)).toEqual([
      "001",
    ]);

    // READY -> COMPLETED -> order.completed + ready-tokens.updated (token 001 removed)
    const completedCustomerPromise = waitForEvent<{ status: string }>(
      customerTrackerSocket,
      "order.completed"
    );
    const readyBoardRemovePromise = waitForEvent<{
      readyTokens: Array<{ tokenDisplay: string }>;
    }>(pickupASocket, "ready-tokens.updated");

    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${orderAId}/status`)
      .send({ status: "COMPLETED" })
      .expect(200);

    expect((await completedCustomerPromise).status).toBe("COMPLETED");
    const boardAfterCompleted = await readyBoardRemovePromise;
    expect(boardAfterCompleted.readyTokens).toEqual([]);

    // Availability update -> restaurant.availability.updated
    const availabilityPromise = waitForEvent<{
      isAcceptingOrders: boolean;
      reason: string;
    }>(pickupASocket, "restaurant.availability.updated");

    await ownerAAgent
      .post(`/api/v1/restaurants/${restaurantAId}/orders/pause`)
      .send({ reason: "Short break" })
      .expect(200);

    const availEvt = await availabilityPromise;
    expect(availEvt.isAcceptingOrders).toBe(false);
    expect(availEvt.reason).toBe("ORDER_PAUSE_CHANGED");

    // Verify Restaurant B staff never received any Restaurant A events
    expect(staffBReceivedEvents).toEqual([]);

    // Verify pickup board never received private customer PII or private order events
    const serializedPickup = JSON.stringify(pickupReceivedPayloads);
    expect(serializedPickup).not.toContain("Private Customer");
    expect(serializedPickup).not.toContain("9999988888");
    expect(
      pickupReceivedPayloads.every(
        (entry) =>
          entry.event === "ready-tokens.updated" ||
          entry.event === "restaurant.availability.updated"
      )
    ).toBe(true);

    // Outbox events are persisted and marked PUBLISHED
    expect(store.outboxEvents.size).toBeGreaterThanOrEqual(6);
    for (const outboxRecord of store.outboxEvents.values()) {
      expect(outboxRecord.status).toBe("PUBLISHED");
    }
  });

  it("handles outbox deduplication and delayed relay publishing safely", async () => {
    const outboxRepo = new InMemoryOutboxRepository(store);
    const sharedEventId = "11111111-1111-4111-8111-111111111111";

    const first = await outboxRepo.enqueue({
      restaurantId: restaurantAId,
      eventId: sharedEventId,
      eventName: "ready-tokens.updated",
      aggregateType: "PICKUP_BOARD",
      aggregateId: restaurantAId,
      targetRooms: [],
      payload: { readyTokens: [] },
    });
    const duplicate = await outboxRepo.enqueue({
      restaurantId: restaurantAId,
      eventId: sharedEventId,
      eventName: "ready-tokens.updated",
      aggregateType: "PICKUP_BOARD",
      aggregateId: restaurantAId,
      targetRooms: [],
      payload: { readyTokens: [] },
    });

    expect(duplicate.id).toBe(first.id);

    const relay = new OutboxRelay(outboxRepo, getSocketServer);
    const publishedCount = await relay.flushPending();
    expect(publishedCount).toBe(1);

    const secondFlush = await relay.flushPending();
    expect(secondFlush).toBe(0);
  });

  it("provides Admin dashboard summary, incoming/ready/history order views, menu availability, and sales analytics", async () => {
    const { agent: ownerAAgent } = await loginAndGetCookies(
      "owner.a@spice.test",
      "OwnerAPassword123!"
    );
    const { agent: staffAAgent } = await loginAndGetCookies(
      "staff.a@spice.test",
      "StaffAPassword123!"
    );

    // Order 1: verified -> completed (2 x 20000 = 40000 + 5% tax 2000 = 42000)
    const o1Res = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: itemAId, quantity: 2 }],
      });
    const o1Id = o1Res.body.data.order.id as string;
    const p1Id = o1Res.body.data.order.payments[0].id as string;

    await ownerAAgent
      .post(`/api/v1/restaurants/${restaurantAId}/payments/${p1Id}/verify`)
      .send({ decision: "APPROVE" })
      .expect(200);
    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${o1Id}/status`)
      .send({ status: "PREPARING" })
      .expect(200);
    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${o1Id}/status`)
      .send({ status: "READY" })
      .expect(200);

    // Ready orders endpoint returns o1 while READY
    const readyList = await ownerAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/orders/ready`
    );
    expect(readyList.status).toBe(200);
    expect(readyList.body.data).toHaveLength(1);
    expect(readyList.body.data[0].id).toBe(o1Id);

    await ownerAAgent
      .patch(`/api/v1/restaurants/${restaurantAId}/admin/orders/${o1Id}/status`)
      .send({ status: "COMPLETED" })
      .expect(200);

    // Order 2: still pending payment (incoming)
    const o2Res = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "STATIC_UPI_QR",
        items: [{ menuItemId: itemAId, quantity: 1 }],
      });
    const o2Id = o2Res.body.data.order.id as string;

    // Order in Restaurant B must NOT affect Restaurant A dashboard/analytics
    await request(app)
      .post(`/api/v1/public/restaurants/${slugB}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: itemBId, quantity: 3 }],
      })
      .expect(201);

    // Toggle menu item availability via Admin endpoint
    await ownerAAgent
      .patch(
        `/api/v1/restaurants/${restaurantAId}/admin/menu-items/${itemAId}/availability`
      )
      .send({ isAvailable: false })
      .expect(200);

    // Dashboard summary
    const dashboardRes = await ownerAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/dashboard`
    );
    expect(dashboardRes.status).toBe(200);
    expect(dashboardRes.body.data.counts.totalToday).toBe(2);
    expect(dashboardRes.body.data.counts.completed).toBe(1);
    expect(dashboardRes.body.data.counts.incomingPending).toBe(1);
    expect(dashboardRes.body.data.counts.unavailableMenuItems).toBe(1);
    expect(dashboardRes.body.data.revenue.grossSalesPaise).toBe(42000);

    // Incoming orders
    const incomingRes = await ownerAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/orders/incoming`
    );
    expect(incomingRes.status).toBe(200);
    expect(incomingRes.body.data).toHaveLength(1);
    expect(incomingRes.body.data[0].id).toBe(o2Id);

    // Order history
    const historyRes = await ownerAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/orders/history?limit=10&offset=0`
    );
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data).toHaveLength(2);

    // Sales analytics
    const analyticsRes = await ownerAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/analytics/sales`
    );
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.summary.paidOrders).toBe(1);
    expect(analyticsRes.body.data.summary.grossRevenuePaise).toBe(42000);
    expect(analyticsRes.body.data.topSellingItems[0].itemName).toBe(
      "Paneer Tikka"
    );
    expect(analyticsRes.body.data.topSellingItems[0].quantitySold).toBe(2);

    // RESTAURANT_STAFF cannot access sales analytics (lacks analytics:read)
    const staffAnalyticsRes = await staffAAgent.get(
      `/api/v1/restaurants/${restaurantAId}/admin/analytics/sales`
    );
    expect(staffAnalyticsRes.status).toBe(403);
  });
});
