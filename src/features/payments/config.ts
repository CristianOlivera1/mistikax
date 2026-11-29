import "server-only";

import { serverEnv } from "@/lib/env";
import { isPublicHttpsUrl } from "./service";

export function getMercadoPagoConfig() {
  const {
    MP_ENABLED,
    MP_ACCESS_TOKEN,
    MP_WEBHOOK_SECRET,
    MP_APP_URL,
    MP_MODE,
  } = serverEnv;
  if (
    MP_ENABLED !== "true" ||
    !MP_ACCESS_TOKEN ||
    !MP_WEBHOOK_SECRET ||
    !MP_APP_URL ||
    !isPublicHttpsUrl(MP_APP_URL)
  )
    return null;

  return {
    accessToken: MP_ACCESS_TOKEN,
    webhookSecret: MP_WEBHOOK_SECRET,
    appUrl: new URL(MP_APP_URL).origin,
    liveMode: MP_MODE === "live",
  };
}

export function isMercadoPagoEnabled(): boolean {
  return getMercadoPagoConfig() !== null;
}
