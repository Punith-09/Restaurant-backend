process.env.NODE_ENV = "test";
process.env.PORT = "4000";
process.env.DATABASE_URL =
  "postgresql://postgres:postgres@localhost:5432/restaurant_ordering_test";
process.env.COOKIE_SECRET = "test-cookie-secret-at-least-32-characters-long";
process.env.JWT_ACCESS_SECRET =
  "test-jwt-access-secret-at-least-32-characters-long";
process.env.JWT_REFRESH_SECRET =
  "test-jwt-refresh-secret-at-least-32-characters-long";
process.env.CORS_ORIGINS = "http://localhost:3000";
process.env.PAYMENT_GATEWAY_SECRET =
  "test-payment-gateway-secret-at-least-32-chars";
process.env.PAYMENT_WEBHOOK_SECRET =
  "test-payment-webhook-secret-at-least-32-chars";
process.env.LOG_LEVEL = "silent";
