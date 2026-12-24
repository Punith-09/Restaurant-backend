import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { getEnv } from "../src/config/env";
import {
  signGatewayPayload,
  signWebhookBody,
} from "../src/modules/payments/providers/online-gateway.provider";
import { SYSTEM_ROLE_CODES } from "../src/modules/rbac/rbac.constants";
import {
  InMemoryAuthRepository,
  InMemoryDataStore,
  InMemoryMenuRepository,
  InMemoryOrdersRepository,
  InMemoryPasswordResetNotifier,
  InMemoryRbacRepository,
  InMemoryRestaurantsRepository,
  InMemoryStaffRepository,
} from "./helpers/in-memory-repos";

describe("Menu, Customer Ordering, Payments & Token Management", () => {
  let store: InMemoryDataStore;
  let app: ReturnType<typeof createApp>;

  let restaurantAId: string;
  let restaurantBId: string;
  const slugA = "spice-garden";
  const slugB = "curry-house";

  let dosaCategoryId: string;
  let masalaDosaId: string;
  let chutneyUnavailableId: string;
  let fullSizeVariantId: string;
  let extraCheeseAddonId: string;
  let restaurantBItemId: string;

  beforeEach(async () => {
    store = new InMemoryDataStore();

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

    // Make restaurants open 24h for deterministic test ordering regardless of test clock
    store.operatingHours.set(
      restA.id,
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        id: `hr-a-${dayOfWeek}`,
        restaurantId: restA.id,
        dayOfWeek,
        isClosed: false,
        openTime: "00:00:00",
        closeTime: "23:59:59",
      }))
    );
    store.operatingHours.set(
      restB.id,
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        id: `hr-b-${dayOfWeek}`,
        restaurantId: restB.id,
        dayOfWeek,
        isClosed: false,
        openTime: "00:00:00",
        closeTime: "23:59:59",
      }))
    );

    const settingsA = store.settings.get(restA.id)!;
    settingsA.allowStaticUpiQr = true;
    settingsA.staticUpiVpa = "spicegarden@okaxis";
    settingsA.staticUpiMerchantName = "Spice Garden";
    settingsA.allowOnlineGateway = true;
    settingsA.allowPayAtCounter = true;
    settingsA.taxPercentageBasisPoints = 500; // 5%
    settingsA.packagingFeePaise = 1000; // Rs 10

    const settingsB = store.settings.get(restB.id)!;
    settingsB.allowPayAtCounter = true;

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

    app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
      dependencies: {
        authRepository: new InMemoryAuthRepository(store),
        restaurantsRepository: new InMemoryRestaurantsRepository(store),
        staffRepository: new InMemoryStaffRepository(store),
        rbacRepository: new InMemoryRbacRepository(store),
        menuRepository: new InMemoryMenuRepository(store),
        ordersRepository: new InMemoryOrdersRepository(store),
        passwordResetNotifier: new InMemoryPasswordResetNotifier(store),
      },
    });

    const menuRepo = new InMemoryMenuRepository(store);
    const dosaCat = await menuRepo.createCategory({
      restaurantId: restA.id,
      name: "Dosas",
      sortOrder: 1,
    });
    dosaCategoryId = dosaCat.id;

    const masalaDosa = await menuRepo.createMenuItem({
      restaurantId: restA.id,
      categoryId: dosaCat.id,
      name: "Masala Dosa",
      description: "Crispy dosa with spiced potato filling",
      basePricePaise: 12000, // Rs 120
      foodType: "VEG",
      isAvailable: true,
    });
    masalaDosaId = masalaDosa.id;

    const chutneyItem = await menuRepo.createMenuItem({
      restaurantId: restA.id,
      categoryId: dosaCat.id,
      name: "Special Chutney",
      basePricePaise: 3000,
      isAvailable: false,
    });
    chutneyUnavailableId = chutneyItem.id;

    const fullVariant = await menuRepo.createVariant({
      restaurantId: restA.id,
      menuItemId: masalaDosa.id,
      groupName: "Size",
      selectionType: "SINGLE",
      name: "Family Size",
      priceDeltaPaise: 6000, // +Rs 60
      isAvailable: true,
    });
    fullSizeVariantId = fullVariant.id;

    const cheeseAddon = await menuRepo.createVariant({
      restaurantId: restA.id,
      menuItemId: masalaDosa.id,
      groupName: "Add-ons",
      selectionType: "MULTIPLE",
      name: "Extra Cheese",
      priceDeltaPaise: 4000, // +Rs 40
      isAvailable: true,
    });
    extraCheeseAddonId = cheeseAddon.id;

    const catB = await menuRepo.createCategory({
      restaurantId: restB.id,
      name: "Curries",
    });
    const itemB = await menuRepo.createMenuItem({
      restaurantId: restB.id,
      categoryId: catB.id,
      name: "Paneer Butter Masala",
      basePricePaise: 24000,
      isAvailable: true,
    });
    restaurantBItemId = itemB.id;
  });

  async function loginAs(email: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post("/api/v1/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    return agent;
  }

  it("allows staff menu management and hides unavailable items from public customers", async () => {
    const ownerA = await loginAs("owner.a@spice.test", "OwnerAPassword123!");

    // Search items as staff
    const searchStaff = await ownerA.get(
      `/api/v1/restaurants/${restaurantAId}/menu-items?q=dosa`
    );
    expect(searchStaff.status).toBe(200);
    expect(searchStaff.body.data).toHaveLength(1);
    expect(searchStaff.body.data[0].variants).toHaveLength(2);

    // Public menu only includes available items
    const publicMenu = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/menu`
    );
    expect(publicMenu.status).toBe(200);
    expect(publicMenu.body.data.items).toHaveLength(1);
    expect(publicMenu.body.data.items[0].id).toBe(masalaDosaId);

    // Staff marks Masala Dosa unavailable -> disappears from public menu
    const toggleRes = await ownerA
      .patch(
        `/api/v1/restaurants/${restaurantAId}/menu-items/${masalaDosaId}/availability`
      )
      .send({ isAvailable: false });
    expect(toggleRes.status).toBe(200);

    const publicMenuAfter = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/menu`
    );
    expect(publicMenuAfter.body.data.items).toHaveLength(0);

    // Cross-tenant menu modification is blocked
    const crossCreate = await ownerA
      .post(`/api/v1/restaurants/${restaurantBId}/categories`)
      .send({ name: "Stolen Category" });
    expect(crossCreate.status).toBe(403);
  });

  it("computes totals on backend, blocks unavailable/cross-tenant items, and preserves order snapshots", async () => {
    // Reject unavailable item
    const unavailableOrder = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: chutneyUnavailableId, quantity: 1 }],
      });
    expect(unavailableOrder.status).toBe(400);

    // Reject item from Restaurant B when ordering from Restaurant A
    const crossItemOrder = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: restaurantBItemId, quantity: 1 }],
      });
    expect(crossItemOrder.status).toBe(400);

    // Valid order with variant + customisation:
    // base 12000 + Family 6000 + Cheese 4000 = 22000 * 2 = 44000 subtotal
    // tax 5% of 44000 = 2200, packaging = 1000 -> total = 47200
    const createRes = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .set("Idempotency-Key", "order-key-1")
      .send({
        paymentMethod: "STATIC_UPI_QR",
        customerName: "Ananya",
        items: [
          {
            menuItemId: masalaDosaId,
            selectedVariantIds: [fullSizeVariantId, extraCheeseAddonId],
            quantity: 2,
          },
        ],
      });

    expect(createRes.status).toBe(201);
    const order = createRes.body.data.order;
    const accessToken = createRes.body.data.customerAccessToken as string;
    expect(order.subtotalPaise).toBe(44000);
    expect(order.taxPaise).toBe(2200);
    expect(order.packagingFeePaise).toBe(1000);
    expect(order.totalPaise).toBe(47200);
    expect(order.status).toBe("PAYMENT_PENDING");
    expect(order.tokenNumber).toBeNull();
    expect(order.items[0].itemNameSnapshot).toBe("Masala Dosa");
    expect(order.items[0].customizationsSnapshot).toHaveLength(2);

    // Idempotent replay returns existing order without creating a second one
    const replayRes = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .set("Idempotency-Key", "order-key-1")
      .send({
        paymentMethod: "STATIC_UPI_QR",
        items: [{ menuItemId: masalaDosaId, quantity: 1 }],
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.idempotentReplay).toBe(true);
    expect(replayRes.body.data.order.id).toBe(order.id);

    // Owner updates menu item name and price; existing order snapshot must stay unchanged
    const ownerA = await loginAs("owner.a@spice.test", "OwnerAPassword123!");
    await ownerA
      .patch(`/api/v1/restaurants/${restaurantAId}/menu-items/${masalaDosaId}`)
      .send({ name: "Ghee Masala Dosa", basePricePaise: 19900 });

    const customerOrderRes = await request(app)
      .get(`/api/v1/public/restaurants/${slugA}/orders/${order.id}`)
      .set("X-Order-Access-Token", accessToken);
    expect(customerOrderRes.status).toBe(200);
    expect(customerOrderRes.body.data.items[0].itemNameSnapshot).toBe(
      "Masala Dosa"
    );
    expect(customerOrderRes.body.data.items[0].unitPricePaise).toBe(22000);

    // Customer isolation: accessing without token or wrong token or wrong restaurant fails
    const noTokenRes = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/orders/${order.id}`
    );
    expect(noTokenRes.status).toBe(403);

    const wrongRestaurantRes = await request(app)
      .get(`/api/v1/public/restaurants/${slugB}/orders/${order.id}`)
      .set("X-Order-Access-Token", accessToken);
    expect(wrongRestaurantRes.status).toBe(404);
  });

  it("enforces manual UPI verification before token generation and tracks Ready for Pickup lifecycle", async () => {
    // Customer places Static UPI QR order
    const orderRes = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "STATIC_UPI_QR",
        items: [{ menuItemId: masalaDosaId, quantity: 1 }],
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order.id as string;
    const paymentId = orderRes.body.data.order.payments[0].id as string;
    const customerToken = orderRes.body.data.customerAccessToken as string;
    expect(orderRes.body.data.order.payments[0].metadata.upiIntentUri).toContain(
      "upi://pay?pa=spicegarden%40okaxis"
    );

    // Customer submits UTR reference -> MUST NOT confirm order or generate token
    const utrRes = await request(app)
      .post(
        `/api/v1/public/restaurants/${slugA}/orders/${orderId}/payment/upi-reference`
      )
      .set("X-Order-Access-Token", customerToken)
      .send({ upiReferenceNumber: "UTR412345678901" });
    expect(utrRes.status).toBe(200);
    expect(utrRes.body.data.orderStatus).toBe("PAYMENT_PENDING");
    expect(utrRes.body.data.tokenNumber).toBeNull();

    // Staff cannot manually force CONFIRMED without payment verification
    const staffA = await loginAs("staff.a@spice.test", "StaffAPassword123!");
    const illegalConfirm = await staffA
      .patch(`/api/v1/restaurants/${restaurantAId}/orders/${orderId}/status`)
      .send({ status: "CONFIRMED" });
    expect(illegalConfirm.status).toBe(400);

    // Staff verifies UPI payment -> token 001 generated & order CONFIRMED
    const verifyRes = await staffA
      .post(`/api/v1/restaurants/${restaurantAId}/payments/${paymentId}/verify`)
      .send({ decision: "APPROVE" });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.payment.status).toBe("VERIFIED");
    expect(verifyRes.body.data.order.status).toBe("CONFIRMED");
    expect(verifyRes.body.data.order.tokenNumber).toBe(1);
    expect(verifyRes.body.data.order.tokenDisplay).toBe("001");

    // CONFIRMED -> PREPARING -> READY -> Ready for Pickup shows 001
    await staffA
      .patch(`/api/v1/restaurants/${restaurantAId}/orders/${orderId}/status`)
      .send({ status: "PREPARING" })
      .expect(200);

    await staffA
      .patch(`/api/v1/restaurants/${restaurantAId}/orders/${orderId}/status`)
      .send({ status: "READY" })
      .expect(200);

    const readyBoard1 = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/ready-tokens`
    );
    expect(readyBoard1.status).toBe(200);
    expect(readyBoard1.body.data.readyTokens).toHaveLength(1);
    expect(readyBoard1.body.data.readyTokens[0].tokenDisplay).toBe("001");

    // READY -> COMPLETED -> disappears from Ready for Pickup automatically
    await staffA
      .patch(`/api/v1/restaurants/${restaurantAId}/orders/${orderId}/status`)
      .send({ status: "COMPLETED" })
      .expect(200);

    const readyBoard2 = await request(app).get(
      `/api/v1/public/restaurants/${slugA}/ready-tokens`
    );
    expect(readyBoard2.body.data.readyTokens).toHaveLength(0);

    // Tracking endpoint shows full history
    const trackRes = await request(app)
      .get(`/api/v1/public/restaurants/${slugA}/orders/${orderId}/track`)
      .set("X-Order-Access-Token", customerToken);
    expect(trackRes.status).toBe(200);
    expect(trackRes.body.data.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual([
      "PAYMENT_PENDING",
      "CONFIRMED",
      "PREPARING",
      "READY",
      "COMPLETED",
    ]);
  });

  it("verifies gateway signatures and deduplicates webhooks while maintaining independent per-restaurant token sequences", async () => {
    const env = getEnv();

    // Place simultaneous online gateway orders for Restaurant A
    const [order1Res, order2Res, orderBRes] = await Promise.all([
      request(app)
        .post(`/api/v1/public/restaurants/${slugA}/orders`)
        .send({
          paymentMethod: "ONLINE_GATEWAY",
          items: [{ menuItemId: masalaDosaId, quantity: 1 }],
        }),
      request(app)
        .post(`/api/v1/public/restaurants/${slugA}/orders`)
        .send({
          paymentMethod: "ONLINE_GATEWAY",
          items: [{ menuItemId: masalaDosaId, quantity: 1 }],
        }),
      request(app)
        .post(`/api/v1/public/restaurants/${slugB}/orders`)
        .send({
          paymentMethod: "PAY_AT_COUNTER",
          items: [{ menuItemId: restaurantBItemId, quantity: 1 }],
        }),
    ]);

    expect(order1Res.status).toBe(201);
    expect(order2Res.status).toBe(201);
    expect(orderBRes.status).toBe(201);

    const o1 = order1Res.body.data.order;
    const o1Token = order1Res.body.data.customerAccessToken as string;
    const o1ProviderOrderId = o1.payments[0].providerOrderId as string;

    const o2 = order2Res.body.data.order;
    const o2ProviderOrderId = o2.payments[0].providerOrderId as string;

    // Invalid checkout signature is rejected
    const badVerify = await request(app)
      .post(
        `/api/v1/public/restaurants/${slugA}/orders/${o1.id}/payment/verify-gateway`
      )
      .set("X-Order-Access-Token", o1Token)
      .send({
        providerOrderId: o1ProviderOrderId,
        providerPaymentId: "pay_111",
        signature: "0".repeat(64),
      });
    expect(badVerify.status).toBe(403);

    // Valid checkout signature confirms order 1 and allocates token 001
    const goodSig = signGatewayPayload(
      o1ProviderOrderId,
      "pay_111",
      env.PAYMENT_GATEWAY_SECRET!
    );
    const goodVerify = await request(app)
      .post(
        `/api/v1/public/restaurants/${slugA}/orders/${o1.id}/payment/verify-gateway`
      )
      .set("X-Order-Access-Token", o1Token)
      .send({
        providerOrderId: o1ProviderOrderId,
        providerPaymentId: "pay_111",
        signature: goodSig,
      });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.data.order.tokenDisplay).toBe("001");

    // Signed webhook confirms order 2 and allocates token 002; duplicate webhook is deduplicated
    const webhookPayload = JSON.stringify({
      eventId: "evt_capture_222",
      eventType: "payment.captured",
      providerOrderId: o2ProviderOrderId,
      providerPaymentId: "pay_222",
      amountPaise: o2.totalPaise,
    });
    const webhookSig = signWebhookBody(
      webhookPayload,
      env.PAYMENT_WEBHOOK_SECRET!
    );

    const webhook1 = await request(app)
      .post("/api/v1/webhooks/payments/hmac_gateway")
      .set("Content-Type", "application/json")
      .set("X-Webhook-Signature", webhookSig)
      .send(webhookPayload);
    expect(webhook1.status).toBe(200);
    expect(webhook1.body.data.processed).toBe(true);
    expect(webhook1.body.data.tokenDisplay).toBe("002");

    const webhookDuplicate = await request(app)
      .post("/api/v1/webhooks/payments/hmac_gateway")
      .set("Content-Type", "application/json")
      .set("X-Webhook-Signature", webhookSig)
      .send(webhookPayload);
    expect(webhookDuplicate.status).toBe(200);
    expect(webhookDuplicate.body.data.deduplicated).toBe(true);

    // Restaurant B has its own independent token sequence starting at 001
    const ownerB = await loginAs("owner.b@curry.test", "OwnerBPassword123!");
    const payBId = orderBRes.body.data.order.payments[0].id as string;
    const verifyB = await ownerB
      .post(`/api/v1/restaurants/${restaurantBId}/payments/${payBId}/verify`)
      .send({ decision: "APPROVE" });
    expect(verifyB.status).toBe(200);
    expect(verifyB.body.data.order.tokenDisplay).toBe("001");
  });

  it("blocks new orders when restaurant is paused and resumes cleanly", async () => {
    const ownerA = await loginAs("owner.a@spice.test", "OwnerAPassword123!");

    await ownerA
      .post(`/api/v1/restaurants/${restaurantAId}/orders/pause`)
      .send({ reason: "Kitchen rush" })
      .expect(200);

    const pausedOrder = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: masalaDosaId, quantity: 1 }],
      });
    expect(pausedOrder.status).toBe(409);
    expect(pausedOrder.body.error.message).toBe("Kitchen rush");

    await ownerA
      .post(`/api/v1/restaurants/${restaurantAId}/orders/resume`)
      .expect(200);

    const resumedOrder = await request(app)
      .post(`/api/v1/public/restaurants/${slugA}/orders`)
      .send({
        paymentMethod: "PAY_AT_COUNTER",
        items: [{ menuItemId: masalaDosaId, quantity: 1 }],
      });
    expect(resumedOrder.status).toBe(201);
    void dosaCategoryId;
  });
});
