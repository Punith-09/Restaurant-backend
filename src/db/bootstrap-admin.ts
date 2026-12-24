import "dotenv/config";
import { and, eq, isNull } from "drizzle-orm";
import { getLogger } from "../common/logger/logger";
import { getEnv } from "../config/env";
import { generateOpaqueToken, hashPassword } from "../modules/auth/auth.crypto";
import { SYSTEM_ROLE_CODES } from "../modules/rbac/rbac.constants";
import { roles } from "../modules/rbac/rbac.schema";
import { seedRbac } from "../modules/rbac/rbac.seed";
import {
  restaurantOperatingHours,
  restaurants,
  restaurantSettings,
} from "../modules/restaurants/restaurants.schema";
import { restaurantStaff } from "../modules/staff/staff.schema";
import { users } from "../modules/users/users.schema";
import { closeDatabasePool, getDb } from "./index";

async function bootstrapAdmin(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();
  const db = getDb();

  const rawEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  const rawPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  const fullName =
    process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Wildfryz Owner";
  const restaurantName =
    process.env.BOOTSTRAP_RESTAURANT_NAME?.trim() || "Wildfryz";
  const restaurantSlug =
    process.env.BOOTSTRAP_RESTAURANT_SLUG?.trim().toLowerCase() || "wildfryz";

  if (env.NODE_ENV === "production" && (!rawEmail || !rawPassword)) {
    throw new Error(
      "BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD are required in production"
    );
  }

  const adminEmail = (rawEmail || "admin@wildfryz.local").toLowerCase();
  const adminPassword = rawPassword || "Admin@123456";

  if (adminPassword.length < 8) {
    throw new Error("Admin password must be at least 8 characters long");
  }

  await seedRbac(db);

  const passwordHash = await hashPassword(adminPassword);

  const result = await db.transaction(async (tx) => {
    let [adminUser] = await tx
      .select()
      .from(users)
      .where(and(eq(users.email, adminEmail), isNull(users.deletedAt)))
      .limit(1);

    let userCreated = false;
    if (!adminUser) {
      const [insertedUser] = await tx
        .insert(users)
        .values({
          email: adminEmail,
          fullName,
          passwordHash,
          isEmailVerified: true,
          isPlatformAdmin: true,
          isActive: true,
        })
        .returning();
      if (!insertedUser) {
        throw new Error("Failed to create admin user");
      }
      adminUser = insertedUser;
      userCreated = true;
    }

    const [existingRestaurant] = await tx
      .select()
      .from(restaurants)
      .where(
        and(eq(restaurants.slug, restaurantSlug), isNull(restaurants.deletedAt))
      )
      .limit(1);

    let restaurant = existingRestaurant;
    let restaurantCreated = false;
    if (!restaurant) {
      const [insertedRestaurant] = await tx
        .insert(restaurants)
        .values({
          name: restaurantName,
          slug: restaurantSlug,
          qrCodeToken: generateOpaqueToken(16),
          description: "Freshly prepared meals with live QR token pickup.",
          city: "Bengaluru",
          state: "Karnataka",
          countryCode: "IN",
          timezone: "Asia/Kolkata",
          currency: "INR",
          isActive: true,
        })
        .returning();

      if (!insertedRestaurant) {
        throw new Error("Failed to create starter restaurant");
      }
      restaurant = insertedRestaurant;
      restaurantCreated = true;

      await tx.insert(restaurantSettings).values({
        restaurantId: restaurant.id,
        isAcceptingOrders: true,
        allowStaticUpiQr: true,
        staticUpiVpa: "wildfryz@okaxis",
        staticUpiMerchantName: restaurantName,
        allowPayAtCounter: true,
        estimatedPrepMinutes: 15,
        taxPercentageBasisPoints: 500,
        packagingFeePaise: 0,
      });

      await tx.insert(restaurantOperatingHours).values(
        Array.from({ length: 7 }, (_, dayOfWeek) => ({
          restaurantId: restaurant!.id,
          dayOfWeek,
          isClosed: false,
          openTime: "00:00:00",
          closeTime: "23:59:59",
        }))
      );
    }

    const [ownerRole] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(
          isNull(roles.restaurantId),
          eq(roles.code, SYSTEM_ROLE_CODES.RESTAURANT_OWNER)
        )
      )
      .limit(1);

    if (!ownerRole) {
      throw new Error("RESTAURANT_OWNER system role not found");
    }

    const [existingStaff] = await tx
      .select({ id: restaurantStaff.id })
      .from(restaurantStaff)
      .where(
        and(
          eq(restaurantStaff.restaurantId, restaurant.id),
          eq(restaurantStaff.userId, adminUser.id)
        )
      )
      .limit(1);

    if (!existingStaff) {
      await tx.insert(restaurantStaff).values({
        restaurantId: restaurant.id,
        userId: adminUser.id,
        roleId: ownerRole.id,
        status: "ACTIVE",
        joinedAt: new Date(),
      });
    }

    return {
      userCreated,
      restaurantCreated,
      email: adminUser.email,
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      restaurantSlug: restaurant.slug,
    };
  });

  logger.info(
    {
      email: result.email,
      userCreated: result.userCreated,
      restaurantSlug: result.restaurantSlug,
      restaurantCreated: result.restaurantCreated,
    },
    "Admin bootstrap completed"
  );
}

bootstrapAdmin()
  .catch((err) => {
    const logger = getLogger();
    logger.fatal({ err }, "Admin bootstrap failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabasePool();
  });
