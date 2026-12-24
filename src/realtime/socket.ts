import crypto from "node:crypto";
import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import { getLogger } from "../common/logger/logger";
import { getEnv } from "../config/env";
import { getBusinessDateInTimeZone } from "../common/utils/timezone";
import {
  AUTH_COOKIES,
  hashOpaqueToken,
  verifyAccessToken,
} from "../modules/auth/auth.crypto";
import {
  DrizzleAuthRepository,
  type AuthRepository,
} from "../modules/auth/auth.repository";
import type { AuthenticatedUser } from "../modules/auth/auth.types";
import {
  DrizzleOrdersRepository,
  type OrdersRepository,
} from "../modules/orders/orders.repository";
import { PERMISSIONS, SYSTEM_ROLE_CODES } from "../modules/rbac/rbac.constants";
import {
  DrizzleRestaurantsRepository,
  type RestaurantsRepository,
} from "../modules/restaurants/restaurants.repository";
import { getDb } from "../db";

let ioInstance: SocketIOServer | null = null;

export const SocketRooms = {
  restaurantStaff: (restaurantId: string) => `restaurant:${restaurantId}:staff`,
  restaurantPickupBoard: (restaurantId: string) =>
    `restaurant:${restaurantId}:pickup`,
  orderTracker: (restaurantId: string, orderId: string) =>
    `restaurant:${restaurantId}:order:${orderId}`,
} as const;

export interface SocketAckResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

export interface SocketDependencies {
  authRepository?: AuthRepository;
  restaurantsRepository?: RestaurantsRepository;
  ordersRepository?: OrdersRepository;
}

interface SocketData {
  auth: AuthenticatedUser | null;
  cookies: Record<string, string>;
}

function parseCookieHeader(
  rawCookie: string | undefined
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!rawCookie) return result;

  for (const part of rawCookie.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function extractSocketAccessToken(
  socket: Socket,
  cookies: Record<string, string>
): string | null {
  const authPayload = socket.handshake.auth as
    | Record<string, unknown>
    | undefined;
  if (
    authPayload &&
    typeof authPayload.token === "string" &&
    authPayload.token.trim().length > 0
  ) {
    return authPayload.token.trim();
  }

  const cookieToken = cookies[AUTH_COOKIES.ACCESS_TOKEN];
  if (cookieToken && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  const authHeader = socket.handshake.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }

  return null;
}

async function resolveSocketAuth(
  socket: Socket,
  cookies: Record<string, string>,
  authRepo: AuthRepository
): Promise<AuthenticatedUser | null> {
  const token = extractSocketAccessToken(socket, cookies);
  if (!token) return null;

  const claims = verifyAccessToken(token);
  if (!claims) return null;

  const sessionContext = await authRepo.findActiveSessionContext(
    claims.sid,
    claims.sub
  );
  if (!sessionContext) return null;

  return {
    userId: sessionContext.user.id,
    email: sessionContext.user.email,
    fullName: sessionContext.user.fullName,
    isPlatformAdmin: sessionContext.user.isPlatformAdmin,
    sessionId: sessionContext.session.id,
  };
}

export function initSocketServer(
  httpServer: HttpServer,
  deps: SocketDependencies = {}
): SocketIOServer {
  const env = getEnv();
  const logger = getLogger();

  const authRepo = deps.authRepository ?? new DrizzleAuthRepository(getDb());
  const restaurantsRepo =
    deps.restaurantsRepository ?? new DrizzleRestaurantsRepository(getDb());
  const ordersRepo =
    deps.ordersRepository ?? new DrizzleOrdersRepository(getDb());

  ioInstance = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
      methods: ["GET", "POST"],
    },
    transports: ["websocket", "polling"],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  ioInstance.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const auth = await resolveSocketAuth(socket, cookies, authRepo);
      const data: SocketData = { auth, cookies };
      socket.data = data;
      next();
    } catch (err) {
      logger.warn({ err }, "Socket authentication middleware failed");
      next(new Error("Authentication error"));
    }
  });

  ioInstance.on("connection", (socket) => {
    const socketData = socket.data as SocketData;
    logger.debug(
      {
        socketId: socket.id,
        authenticatedUserId: socketData.auth?.userId ?? null,
      },
      "Socket client connected"
    );

    socket.emit("connection:ready", {
      socketId: socket.id,
      authenticated: Boolean(socketData.auth),
      serverTime: new Date().toISOString(),
    });

    socket.on(
      "join:staff",
      async (
        payload: { restaurantId?: string } | undefined,
        ack?: (res: SocketAckResponse) => void
      ) => {
        try {
          const auth = socketData.auth;
          if (!auth) {
            ack?.({
              ok: false,
              error: {
                code: "UNAUTHORIZED",
                message: "Staff authentication is required",
              },
            });
            return;
          }

          const restaurantId = payload?.restaurantId?.trim();
          if (!restaurantId) {
            ack?.({
              ok: false,
              error: {
                code: "BAD_REQUEST",
                message: "restaurantId is required",
              },
            });
            return;
          }

          if (auth.isPlatformAdmin) {
            const restaurant =
              await authRepo.findActiveRestaurantById(restaurantId);
            if (!restaurant) {
              ack?.({
                ok: false,
                error: {
                  code: "NOT_FOUND",
                  message: "Restaurant not found",
                },
              });
              return;
            }
          } else {
            const membership = await authRepo.findTenantMembership(
              auth.userId,
              restaurantId
            );
            const hasAccess =
              membership &&
              (membership.roleCode === SYSTEM_ROLE_CODES.RESTAURANT_OWNER ||
                membership.permissions.includes(PERMISSIONS.ORDERS_READ) ||
                membership.permissions.includes(PERMISSIONS.RESTAURANTS_READ));

            if (!hasAccess) {
              ack?.({
                ok: false,
                error: {
                  code: "FORBIDDEN",
                  message:
                    "You do not have permission to join this restaurant's staff room",
                },
              });
              return;
            }
          }

          const room = SocketRooms.restaurantStaff(restaurantId);
          await socket.join(room);
          ack?.({ ok: true, data: { room } });
        } catch (err) {
          logger.error({ err }, "Failed join:staff");
          ack?.({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to join staff room",
            },
          });
        }
      }
    );

    socket.on(
      "join:pickup",
      async (
        payload: { slug?: string; restaurantId?: string } | undefined,
        ack?: (res: SocketAckResponse) => void
      ) => {
        try {
          let restaurant = null;
          if (payload?.slug?.trim()) {
            restaurant = await restaurantsRepo.findPublicBySlugWithDetails(
              payload.slug.trim()
            );
          } else if (payload?.restaurantId?.trim()) {
            const candidate = await restaurantsRepo.findByIdWithDetails(
              payload.restaurantId.trim()
            );
            if (candidate && candidate.isActive) {
              restaurant = candidate;
            }
          }

          if (!restaurant) {
            ack?.({
              ok: false,
              error: {
                code: "NOT_FOUND",
                message: "Restaurant not found",
              },
            });
            return;
          }

          const room = SocketRooms.restaurantPickupBoard(restaurant.id);
          await socket.join(room);

          const businessDate = getBusinessDateInTimeZone(restaurant.timezone);
          const readyTokens = await ordersRepo.listReadyPickupTokens(
            restaurant.id,
            businessDate
          );

          ack?.({
            ok: true,
            data: {
              room,
              restaurantId: restaurant.id,
              businessDate,
              readyTokens,
              isAcceptingOrders:
                restaurant.settings?.isAcceptingOrders ?? true,
            },
          });
        } catch (err) {
          logger.error({ err }, "Failed join:pickup");
          ack?.({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to join pickup board room",
            },
          });
        }
      }
    );

    socket.on(
      "join:order",
      async (
        payload:
          | {
              slug?: string;
              restaurantId?: string;
              orderId?: string;
              accessToken?: string;
            }
          | undefined,
        ack?: (res: SocketAckResponse) => void
      ) => {
        try {
          const orderId = payload?.orderId?.trim();
          if (!orderId) {
            ack?.({
              ok: false,
              error: {
                code: "BAD_REQUEST",
                message: "orderId is required",
              },
            });
            return;
          }

          let restaurantId = payload?.restaurantId?.trim();
          if (!restaurantId && payload?.slug?.trim()) {
            const restaurant = await restaurantsRepo.findPublicBySlugWithDetails(
              payload.slug.trim()
            );
            restaurantId = restaurant?.id;
          }

          if (!restaurantId) {
            ack?.({
              ok: false,
              error: {
                code: "NOT_FOUND",
                message: "Restaurant not found",
              },
            });
            return;
          }

          const order = await ordersRepo.findOrderByIdInRestaurant(
            restaurantId,
            orderId
          );
          if (!order) {
            ack?.({
              ok: false,
              error: {
                code: "NOT_FOUND",
                message: "Order not found",
              },
            });
            return;
          }

          let authorized = false;

          if (socketData.auth) {
            if (socketData.auth.isPlatformAdmin) {
              authorized = true;
            } else {
              const membership = await authRepo.findTenantMembership(
                socketData.auth.userId,
                restaurantId
              );
              if (
                membership &&
                membership.permissions.includes(PERMISSIONS.ORDERS_READ)
              ) {
                authorized = true;
              }
            }
          }

          if (!authorized) {
            const presentedToken =
              payload?.accessToken?.trim() ??
              socketData.cookies[`ro_order_${orderId}`];

            if (presentedToken) {
              const presentedHash = hashOpaqueToken(presentedToken);
              const bufA = Buffer.from(presentedHash, "utf8");
              const bufB = Buffer.from(order.customerAccessTokenHash, "utf8");
              if (
                bufA.length === bufB.length &&
                crypto.timingSafeEqual(bufA, bufB)
              ) {
                authorized = true;
              }
            }
          }

          if (!authorized) {
            ack?.({
              ok: false,
              error: {
                code: "FORBIDDEN",
                message: "You do not have permission to track this order",
              },
            });
            return;
          }

          const room = SocketRooms.orderTracker(restaurantId, orderId);
          await socket.join(room);

          ack?.({
            ok: true,
            data: {
              room,
              orderId: order.id,
              status: order.status,
              tokenNumber: order.tokenNumber,
              tokenDisplay: order.tokenDisplay,
            },
          });
        } catch (err) {
          logger.error({ err }, "Failed join:order");
          ack?.({
            ok: false,
            error: {
              code: "INTERNAL_ERROR",
              message: "Failed to join order tracking room",
            },
          });
        }
      }
    );

    socket.on(
      "leave:room",
      async (
        payload: { room?: string } | undefined,
        ack?: (res: SocketAckResponse) => void
      ) => {
        const room = payload?.room?.trim();
        if (room) {
          await socket.leave(room);
        }
        ack?.({ ok: true });
      }
    );

    socket.on("disconnect", (reason) => {
      logger.debug(
        { socketId: socket.id, reason },
        "Socket client disconnected"
      );
    });
  });

  logger.info("Socket.IO server initialized");
  return ioInstance;
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

export async function closeSocketServer(): Promise<void> {
  if (!ioInstance) {
    return;
  }

  const io = ioInstance;
  ioInstance = null;

  await new Promise<void>((resolve, reject) => {
    io.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}
