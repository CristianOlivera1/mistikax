import "server-only";
import { z } from "zod";

const optionalPaymentValue = z.preprocess(
  (value) => (typeof value === "string" && !value.trim() ? undefined : value),
  z.string().trim().min(1).optional(),
);

const optionalCronSecret = z.preprocess(
  (value) => (typeof value === "string" && !value.trim() ? undefined : value),
  z.string().trim().min(16).optional(),
);

const reservationTtlHours = z.preprocess(
  (value) => (typeof value === "string" && !value.trim() ? undefined : value),
  z.coerce.number().int().min(1).max(720).default(24),
);

const serverEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  DIRECT_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("mistikax-media"),
  CART_COOKIE_SECRET: z.string().min(32),
  UPLOAD_DIR: z.string().min(1).default("./storage/uploads"),
  MP_ENABLED: z.enum(["true", "false"]).default("false"),
  MP_ACCESS_TOKEN: optionalPaymentValue,
  MP_WEBHOOK_SECRET: optionalPaymentValue,
  MP_APP_URL: optionalPaymentValue,
  MP_MODE: z.enum(["test", "live"]).default("test"),
  CRON_SECRET: optionalCronSecret,
  ORDER_RESERVATION_TTL_HOURS: reservationTtlHours,
});

export const serverEnv = serverEnvSchema.parse(process.env);
