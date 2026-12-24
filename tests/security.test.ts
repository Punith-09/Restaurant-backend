import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { getEnv } from "../src/config/env";
import { SYSTEM_ROLE_CODES } from "../src/modules/rbac/rbac.constants";
import {
  InMemoryAuthRepository,
  InMemoryDataStore,
  InMemoryPasswordResetNotifier,
  InMemoryRbacRepository,
  InMemoryRestaurantsRepository,
  InMemoryStaffRepository,
} from "./helpers/in-memory-repos";

describe("Authentication, RBAC & Multi-Tenant Security", () => {
  let store: InMemoryDataStore;
  let app: ReturnType<typeof createApp>;

  let restaurantAId: string;
  let restaurantBId: string;
  let staffBRecordId: string;
  let staffARecordId: string;

  beforeEach(async () => {
    store = new InMemoryDataStore();

    const superAdmin = await store.seedUser({
      email: "superadmin@platform.test",
      fullName: "Platform Super Admin",
      password: "SuperSecretPassword123!",
      isPlatformAdmin: true,
    });
    void superAdmin;

    const ownerA = await store.seedUser({
      email: "owner.a@spice.test",
      fullName: "Owner A",
      password: "OwnerAPassword123!",
    });
    const managerA = await store.seedUser({
      email: "manager.a@spice.test",
      fullName: "Manager A",
      password: "ManagerAPassword123!",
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

    const restaurantA = store.seedRestaurant({
      name: "Spice Garden",
      slug: "spice-garden",
    });
    const restaurantB = store.seedRestaurant({
      name: "Curry House",
      slug: "curry-house",
    });

    restaurantAId = restaurantA.id;
    restaurantBId = restaurantB.id;

    store.assignStaff({
      restaurantId: restaurantA.id,
      userId: ownerA.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
    });
    store.assignStaff({
      restaurantId: restaurantA.id,
      userId: managerA.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_MANAGER,
    });
    staffARecordId = store.assignStaff({
      restaurantId: restaurantA.id,
      userId: staffA.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
    }).id;

    staffBRecordId = store.assignStaff({
      restaurantId: restaurantB.id,
      userId: ownerB.id,
      roleCode: SYSTEM_ROLE_CODES.RESTAURANT_OWNER,
    }).id;

    app = createApp({
      checkDatabase: async () => ({ ok: true, latencyMs: 1 }),
      dependencies: {
        authRepository: new InMemoryAuthRepository(store),
        restaurantsRepository: new InMemoryRestaurantsRepository(store),
        staffRepository: new InMemoryStaffRepository(store),
        rbacRepository: new InMemoryRbacRepository(store),
        passwordResetNotifier: new InMemoryPasswordResetNotifier(store),
      },
    });
  });

  async function loginAs(email: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post("/api/v1/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]).toBeDefined();
    return { agent, body: res.body };
  }

  describe("1. Unauthenticated users cannot access protected routes", () => {
    it("rejects all protected auth, user, restaurant, staff, and RBAC routes with 401", async () => {
      const checks = await Promise.all([
        request(app).get("/api/v1/auth/me"),
        request(app).get("/api/v1/users/me"),
        request(app).get("/api/v1/restaurants"),
        request(app).post("/api/v1/restaurants").send({
          name: "Unauthorized Diner",
          slug: "unauthorized-diner",
        }),
        request(app).get(`/api/v1/restaurants/${restaurantAId}`),
        request(app).get(`/api/v1/restaurants/${restaurantAId}/staff`),
        request(app).get(`/api/v1/restaurants/${restaurantAId}/roles`),
        request(app).get("/api/v1/rbac/permissions"),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe("UNAUTHORIZED");
      }
    });
  });

  describe("2. Restaurant A cannot access Restaurant B's data", () => {
    it("forbids Restaurant A owner from reading or modifying Restaurant B resources", async () => {
      const { agent: ownerA } = await loginAs(
        "owner.a@spice.test",
        "OwnerAPassword123!"
      );

      // Listing restaurants only returns Restaurant A
      const listRes = await ownerA.get("/api/v1/restaurants");
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].id).toBe(restaurantAId);

      // Accessing Restaurant B directly is rejected with 403
      const getB = await ownerA.get(`/api/v1/restaurants/${restaurantBId}`);
      expect(getB.status).toBe(403);

      const patchB = await ownerA
        .patch(`/api/v1/restaurants/${restaurantBId}`)
        .send({ name: "Hijacked Name" });
      expect(patchB.status).toBe(403);

      const getStaffB = await ownerA.get(
        `/api/v1/restaurants/${restaurantBId}/staff`
      );
      expect(getStaffB.status).toBe(403);

      const addStaffB = await ownerA
        .post(`/api/v1/restaurants/${restaurantBId}/staff`)
        .send({
          email: "intruder@spice.test",
          fullName: "Intruder",
          password: "Password123!",
          roleCode: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
        });
      expect(addStaffB.status).toBe(403);

      const getRolesB = await ownerA.get(
        `/api/v1/restaurants/${restaurantBId}/roles`
      );
      expect(getRolesB.status).toBe(403);

      // Trying to mutate a Restaurant B staff ID via Restaurant A's URL yields 404 (tenant-scoped DB query)
      const crossDelete = await ownerA.delete(
        `/api/v1/restaurants/${restaurantAId}/staff/${staffBRecordId}`
      );
      expect(crossDelete.status).toBe(404);
    });
  });

  describe("3. Staff cannot perform owner-only operations", () => {
    it("blocks RESTAURANT_STAFF and RESTAURANT_MANAGER from owner-only mutations", async () => {
      const { agent: staffA } = await loginAs(
        "staff.a@spice.test",
        "StaffAPassword123!"
      );

      // Staff can read own restaurant
      const readRes = await staffA.get(`/api/v1/restaurants/${restaurantAId}`);
      expect(readRes.status).toBe(200);

      // Staff cannot update restaurant, read/write staff, or create custom roles
      const updateRestaurant = await staffA
        .patch(`/api/v1/restaurants/${restaurantAId}`)
        .send({ name: "Staff Renamed" });
      expect(updateRestaurant.status).toBe(403);

      const listStaff = await staffA.get(
        `/api/v1/restaurants/${restaurantAId}/staff`
      );
      expect(listStaff.status).toBe(403);

      const addStaff = await staffA
        .post(`/api/v1/restaurants/${restaurantAId}/staff`)
        .send({
          email: "new.staff@spice.test",
          fullName: "New Staff",
          password: "Password123!",
          roleCode: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
        });
      expect(addStaff.status).toBe(403);

      const removeStaff = await staffA.delete(
        `/api/v1/restaurants/${restaurantAId}/staff/${staffARecordId}`
      );
      expect(removeStaff.status).toBe(403);

      const createRole = await staffA
        .post(`/api/v1/restaurants/${restaurantAId}/roles`)
        .send({
          code: "CUSTOM_ADMIN",
          name: "Custom Admin",
          permissionCodes: ["staff:write"],
        });
      expect(createRole.status).toBe(403);

      // Manager can list staff, but cannot add/modify staff or update restaurant
      const { agent: managerA } = await loginAs(
        "manager.a@spice.test",
        "ManagerAPassword123!"
      );
      const managerReadStaff = await managerA.get(
        `/api/v1/restaurants/${restaurantAId}/staff`
      );
      expect(managerReadStaff.status).toBe(200);

      const managerAddStaff = await managerA
        .post(`/api/v1/restaurants/${restaurantAId}/staff`)
        .send({
          email: "new.staff@spice.test",
          fullName: "New Staff",
          password: "Password123!",
          roleCode: SYSTEM_ROLE_CODES.RESTAURANT_STAFF,
        });
      expect(managerAddStaff.status).toBe(403);

      // Restaurant owner cannot create platform restaurants or assign SUPER_ADMIN
      const { agent: ownerA } = await loginAs(
        "owner.a@spice.test",
        "OwnerAPassword123!"
      );
      const ownerCreateRestaurant = await ownerA
        .post("/api/v1/restaurants")
        .send({
          name: "Rogue Restaurant",
          slug: "rogue-restaurant",
        });
      expect(ownerCreateRestaurant.status).toBe(403);

      const ownerEscalate = await ownerA
        .post(`/api/v1/restaurants/${restaurantAId}/staff`)
        .send({
          email: "escalated@spice.test",
          fullName: "Escalated",
          password: "Password123!",
          roleCode: SYSTEM_ROLE_CODES.SUPER_ADMIN,
        });
      expect(ownerEscalate.status).toBe(403);
    });
  });

  describe("4. Invalid and expired sessions are rejected", () => {
    it("rejects tampered tokens, expired JWTs, expired DB sessions, logged-out sessions, and reused refresh tokens", async () => {
      const env = getEnv();

      // Tampered Bearer token
      const tamperedRes = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", "Bearer invalid.jwt.token");
      expect(tamperedRes.status).toBe(401);

      // Expired JWT access token
      const ownerUser = Array.from(store.users.values()).find(
        (u) => u.email === "owner.a@spice.test"
      )!;
      const expiredJwt = jwt.sign(
        {
          sub: ownerUser.id,
          sid: "non-existent",
          email: ownerUser.email,
          isPlatformAdmin: false,
          type: "access",
        },
        env.JWT_ACCESS_SECRET,
        {
          expiresIn: -30,
          issuer: env.APP_NAME,
          audience: "restaurant-ordering-api",
        }
      );
      const expiredRes = await request(app)
        .get("/api/v1/auth/me")
        .set("Authorization", `Bearer ${expiredJwt}`);
      expect(expiredRes.status).toBe(401);

      // Logout invalidates the session immediately even for a previously captured cookie
      const loginRes = await request(app).post("/api/v1/auth/login").send({
        email: "owner.a@spice.test",
        password: "OwnerAPassword123!",
      });
      expect(loginRes.status).toBe(200);
      const cookies = loginRes.headers["set-cookie"] as unknown as string[];
      const accessCookie = cookies.find((c) => c.startsWith("ro_access_token="))!;
      const refreshCookie = cookies.find((c) =>
        c.startsWith("ro_refresh_token=")
      )!;

      // Verify cookie works before logout
      const meBefore = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", [accessCookie]);
      expect(meBefore.status).toBe(200);

      // Refresh rotates token; reusing old refresh cookie must fail & revoke session
      const refreshRes = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [refreshCookie]);
      expect(refreshRes.status).toBe(200);

      const reuseOldRefresh = await request(app)
        .post("/api/v1/auth/refresh")
        .set("Cookie", [refreshCookie]);
      expect(reuseOldRefresh.status).toBe(401);

      // Session was revoked by reuse detection -> access token is now rejected
      const afterReuseDetection = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", [accessCookie]);
      expect(afterReuseDetection.status).toBe(401);

      // Explicit logout flow
      const secondLogin = await request(app).post("/api/v1/auth/login").send({
        email: "owner.a@spice.test",
        password: "OwnerAPassword123!",
      });
      const secondCookies = secondLogin.headers[
        "set-cookie"
      ] as unknown as string[];
      const secondAccess = secondCookies.find((c) =>
        c.startsWith("ro_access_token=")
      )!;

      const logoutRes = await request(app)
        .post("/api/v1/auth/logout")
        .set("Cookie", [secondAccess]);
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", [secondAccess]);
      expect(meAfterLogout.status).toBe(401);

      // Expired session record in DB
      const thirdLogin = await request(app).post("/api/v1/auth/login").send({
        email: "owner.a@spice.test",
        password: "OwnerAPassword123!",
      });
      const sessionId = thirdLogin.body.data.session.id as string;
      store.sessions.get(sessionId)!.expiresAt = new Date(Date.now() - 1000);
      const thirdCookies = thirdLogin.headers[
        "set-cookie"
      ] as unknown as string[];
      const thirdAccess = thirdCookies.find((c) =>
        c.startsWith("ro_access_token=")
      )!;

      const meExpiredDbSession = await request(app)
        .get("/api/v1/auth/me")
        .set("Cookie", [thirdAccess]);
      expect(meExpiredDbSession.status).toBe(401);
    });

    it("supports password reset and revokes all existing sessions", async () => {
      const { agent: ownerA } = await loginAs(
        "owner.a@spice.test",
        "OwnerAPassword123!"
      );

      const forgotRes = await request(app)
        .post("/api/v1/auth/forgot-password")
        .send({ email: "owner.a@spice.test" });
      expect(forgotRes.status).toBe(200);
      expect(store.sentResetTokens).toHaveLength(1);

      const resetToken = store.sentResetTokens[0]!.resetToken;
      const resetRes = await request(app)
        .post("/api/v1/auth/reset-password")
        .send({ token: resetToken, newPassword: "NewOwnerPassword456!" });
      expect(resetRes.status).toBe(200);

      // Prior active session must now be rejected
      const staleSessionRes = await ownerA.get("/api/v1/auth/me");
      expect(staleSessionRes.status).toBe(401);

      // Old password fails; new password succeeds
      const oldPwdLogin = await request(app).post("/api/v1/auth/login").send({
        email: "owner.a@spice.test",
        password: "OwnerAPassword123!",
      });
      expect(oldPwdLogin.status).toBe(401);

      const newPwdLogin = await request(app).post("/api/v1/auth/login").send({
        email: "owner.a@spice.test",
        password: "NewOwnerPassword456!",
      });
      expect(newPwdLogin.status).toBe(200);
    });
  });

  describe("5. Users cannot change their restaurant identity through request parameters", () => {
    it("rejects X-Restaurant-Id header, query parameter, and body restaurantId spoofing with 403", async () => {
      const { agent: ownerA } = await loginAs(
        "owner.a@spice.test",
        "OwnerAPassword123!"
      );

      const headerSpoof = await ownerA
        .get(`/api/v1/restaurants/${restaurantAId}/staff`)
        .set("X-Restaurant-Id", restaurantBId);
      expect(headerSpoof.status).toBe(403);

      const querySpoof = await ownerA.get(
        `/api/v1/restaurants/${restaurantAId}/staff?restaurantId=${restaurantBId}`
      );
      expect(querySpoof.status).toBe(403);

      const bodySpoof = await ownerA
        .patch(`/api/v1/restaurants/${restaurantAId}`)
        .send({
          restaurantId: restaurantBId,
          name: "Spoofed Name",
        });
      expect(bodySpoof.status).toBe(403);
    });
  });

  describe("Super Admin restaurant onboarding & tenant staff/role management", () => {
    it("allows SUPER_ADMIN to create a restaurant with owner and allows owner to manage staff and custom roles", async () => {
      const { agent: superAdmin } = await loginAs(
        "superadmin@platform.test",
        "SuperSecretPassword123!"
      );

      const createRes = await superAdmin.post("/api/v1/restaurants").send({
        name: "Dosa Plaza",
        slug: "dosa-plaza",
        city: "Mumbai",
        owner: {
          email: "owner@dosaplaza.test",
          fullName: "Dosa Owner",
          password: "DosaOwnerPass123!",
        },
      });
      expect(createRes.status).toBe(201);
      const newRestaurantId = createRes.body.data.id as string;

      const { agent: dosaOwner } = await loginAs(
        "owner@dosaplaza.test",
        "DosaOwnerPass123!"
      );

      const roleRes = await dosaOwner
        .post(`/api/v1/restaurants/${newRestaurantId}/roles`)
        .send({
          code: "CASHIER",
          name: "Cashier",
          permissionCodes: ["orders:read", "payments:read", "payments:verify"],
        });
      expect(roleRes.status).toBe(201);
      expect(roleRes.body.data.code).toBe("CASHIER");

      const addStaffRes = await dosaOwner
        .post(`/api/v1/restaurants/${newRestaurantId}/staff`)
        .send({
          email: "cashier@dosaplaza.test",
          fullName: "Cashier One",
          password: "CashierPass123!",
          roleId: roleRes.body.data.id,
        });
      expect(addStaffRes.status).toBe(201);
      expect(addStaffRes.body.data.roleCode).toBe("CASHIER");
    });
  });
});
