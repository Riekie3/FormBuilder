import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_ACCESS_SECRET: z.string().min(16, "JWT_ACCESS_SECRET must be at least 16 chars"),
  JWT_REFRESH_SECRET: z.string().min(16, "JWT_REFRESH_SECRET must be at least 16 chars"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  // Creates the first administrator on a fresh install (no users yet).
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  // Which proxies to believe about the client IP: an address list, or a number
  // of hops. Anything listed here can claim to be any visitor.
  TRUST_PROXY: z.string().default("loopback"),
  // Set "false" only when serving a production build over plain HTTP.
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
});

export const env = envSchema.parse(process.env);
export type Env = typeof env;
