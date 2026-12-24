import compression from "compression";
import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import { createHttpLogger } from "./common/logger/logger";
import { errorHandler } from "./common/middleware/error-handler";
import { notFoundHandler } from "./common/middleware/not-found";
import { requestIdMiddleware } from "./common/middleware/request-id";
import {
  createCorsMiddleware,
  createHelmetMiddleware,
  createRateLimitMiddleware,
} from "./common/middleware/security";
import { getEnv } from "./config/env";
import { getDb, type checkDatabaseHealth, type Database } from "./db";
import { createAdminRouter } from "./modules/admin/admin.routes";
import { AdminService } from "./modules/admin/admin.service";
import { createAuthMiddleware } from "./modules/auth/auth.middleware";
import {
  DrizzleAuthRepository,
  type AuthRepository,
} from "./modules/auth/auth.repository";
import { createAuthRouter } from "./modules/auth/auth.routes";
import { AuthService } from "./modules/auth/auth.service";
import {
  LoggingPasswordResetNotifier,
  type PasswordResetNotifier,
} from "./modules/auth/password-reset.notifier";
import { createHealthRouter } from "./modules/health/health.routes";
import {
  DrizzleMenuRepository,
  type MenuRepository,
} from "./modules/menu/menu.repository";
import { createMenuRouter } from "./modules/menu/menu.routes";
import { MenuService } from "./modules/menu/menu.service";
import {
  DrizzleOrdersRepository,
  type OrdersRepository,
} from "./modules/orders/orders.repository";
import { createStaffOrdersRouter } from "./modules/orders/orders.routes";
import { OrdersService } from "./modules/orders/orders.service";
import { PaymentProviderRegistry } from "./modules/payments/payment-provider.registry";
import {
  createPaymentWebhookRouter,
  createStaffPaymentsRouter,
} from "./modules/payments/payments.routes";
import { PaymentsService } from "./modules/payments/payments.service";
import { createPublicRouter } from "./modules/public/public.routes";
import {
  DrizzleRbacRepository,
  type RbacRepository,
} from "./modules/rbac/rbac.repository";
import {
  createGlobalRbacRouter,
  createTenantRbacRouter,
} from "./modules/rbac/rbac.routes";
import { RbacService } from "./modules/rbac/rbac.service";
import {
  DrizzleRestaurantsRepository,
  type RestaurantsRepository,
} from "./modules/restaurants/restaurants.repository";
import { createRestaurantsRouter } from "./modules/restaurants/restaurants.routes";
import { RestaurantsService } from "./modules/restaurants/restaurants.service";
import {
  DrizzleStaffRepository,
  type StaffRepository,
} from "./modules/staff/staff.repository";
import { createStaffRouter } from "./modules/staff/staff.routes";
import { StaffService } from "./modules/staff/staff.service";
import { createUsersRouter } from "./modules/users/users.routes";
import {
  DrizzleOutboxRepository,
  type OutboxRepository,
} from "./realtime/outbox.repository";
import {
  SocketOrderRealtimeEmitter,
  type OrderRealtimeEmitter,
} from "./realtime/order-events";

export interface CreateAppDependencies {
  db?: Database;
  authRepository?: AuthRepository;
  restaurantsRepository?: RestaurantsRepository;
  staffRepository?: StaffRepository;
  rbacRepository?: RbacRepository;
  menuRepository?: MenuRepository;
  ordersRepository?: OrdersRepository;
  outboxRepository?: OutboxRepository;
  passwordResetNotifier?: PasswordResetNotifier;
  paymentProviderRegistry?: PaymentProviderRegistry;
  realtimeEmitter?: OrderRealtimeEmitter;
}

export interface CreateAppOptions {
  isShuttingDown?: () => boolean;
  checkDatabase?: typeof checkDatabaseHealth;
  dependencies?: CreateAppDependencies;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const env = getEnv();
  const app = express();

  app.disable("x-powered-by");
  if (env.TRUST_PROXY) {
    app.set("trust proxy", 1);
  }

  app.use(requestIdMiddleware);
  app.use(createHttpLogger());
  app.use(createHelmetMiddleware());
  app.use(createCorsMiddleware());
  app.use(createRateLimitMiddleware());
  app.use(compression());
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody =
          buf.toString("utf8");
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(cookieParser(env.COOKIE_SECRET));

  const deps = options.dependencies ?? {};
  const resolveDb = (): Database => deps.db ?? getDb();

  const authRepo =
    deps.authRepository ?? new DrizzleAuthRepository(resolveDb());
  const restaurantsRepo =
    deps.restaurantsRepository ?? new DrizzleRestaurantsRepository(resolveDb());
  const staffRepo =
    deps.staffRepository ?? new DrizzleStaffRepository(resolveDb());
  const rbacRepo =
    deps.rbacRepository ?? new DrizzleRbacRepository(resolveDb());
  const menuRepo =
    deps.menuRepository ?? new DrizzleMenuRepository(resolveDb());
  const ordersRepo =
    deps.ordersRepository ?? new DrizzleOrdersRepository(resolveDb());
  const outboxRepo =
    deps.outboxRepository ?? new DrizzleOutboxRepository(resolveDb());
  const passwordResetNotifier =
    deps.passwordResetNotifier ?? new LoggingPasswordResetNotifier();
  const paymentRegistry =
    deps.paymentProviderRegistry ?? new PaymentProviderRegistry();
  const realtimeEmitter =
    deps.realtimeEmitter ??
    new SocketOrderRealtimeEmitter(ordersRepo, outboxRepo);

  const authMiddleware = createAuthMiddleware(authRepo);
  const authService = new AuthService(authRepo, passwordResetNotifier);
  const restaurantsService = new RestaurantsService(
    restaurantsRepo,
    realtimeEmitter
  );
  const staffService = new StaffService(staffRepo);
  const rbacService = new RbacService(rbacRepo);
  const menuService = new MenuService(menuRepo, realtimeEmitter);
  const ordersService = new OrdersService(
    restaurantsRepo,
    menuRepo,
    ordersRepo,
    paymentRegistry,
    realtimeEmitter
  );
  const paymentsService = new PaymentsService(
    restaurantsRepo,
    ordersRepo,
    paymentRegistry,
    realtimeEmitter
  );
  const adminService = new AdminService(restaurantsRepo, menuRepo, ordersRepo);

  const healthRouter = createHealthRouter({
    isShuttingDown: options.isShuttingDown,
    checkDatabase: options.checkDatabase,
  });

  app.use("/health", healthRouter);
  app.use(`${env.API_PREFIX}/health`, healthRouter);

  app.use(
    `${env.API_PREFIX}/auth`,
    createAuthRouter(authService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/users`,
    createUsersRouter(authService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/rbac`,
    createGlobalRbacRouter(rbacService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants`,
    createRestaurantsRouter(restaurantsService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId/staff`,
    createStaffRouter(staffService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId/roles`,
    createTenantRbacRouter(rbacService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId`,
    createMenuRouter(menuService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId/orders`,
    createStaffOrdersRouter(ordersService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId/payments`,
    createStaffPaymentsRouter(paymentsService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/restaurants/:restaurantId/admin`,
    createAdminRouter(adminService, ordersService, menuService, authMiddleware)
  );
  app.use(
    `${env.API_PREFIX}/public`,
    createPublicRouter(ordersService, menuService, paymentsService)
  );
  app.use(
    `${env.API_PREFIX}/webhooks/payments`,
    createPaymentWebhookRouter(paymentsService)
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
