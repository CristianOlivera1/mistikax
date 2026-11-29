import "server-only";

import { MercadoPagoConfig, Payment, Preference } from "mercadopago";
import { getMercadoPagoConfig } from "./config";
import { isMercadoPagoCheckoutUrl } from "./service";

export function mercadoPagoClients() {
  const config = getMercadoPagoConfig();
  if (!config) throw new Error("MERCADO_PAGO_NOT_CONFIGURED");
  const client = new MercadoPagoConfig({
    accessToken: config.accessToken,
    options: { timeout: 8000, maxRetries: 0 },
  });
  return {
    config,
    preference: new Preference(client),
    payment: new Payment(client),
  };
}

export async function createMercadoPagoPreference(order: {
  id: string;
  number: number;
  totalCents: number;
  token: string;
}) {
  const { config, preference } = mercadoPagoClients();
  if (!Number.isSafeInteger(order.totalCents) || order.totalCents <= 0) {
    throw new Error("INVALID_PAYMENT_AMOUNT");
  }
  const returnUrl = new URL("/api/payments/mercadopago/return", config.appUrl);
  returnUrl.search = new URLSearchParams({
    order: order.id,
    number: String(order.number),
    token: order.token,
  }).toString();
  const expiresAt = new Date(Date.now() + 23 * 60 * 60 * 1000);
  const result = await preference.create({
    body: {
      items: [
        {
          id: order.id,
          title: `Mistikax · Pedido #${order.number} (incluye envío y descuentos)`,
          quantity: 1,
          unit_price: order.totalCents / 100,
          currency_id: "PEN",
        },
      ],
      external_reference: order.id,
      back_urls: {
        success: returnUrl.toString(),
        pending: returnUrl.toString(),
        failure: returnUrl.toString(),
      },
      auto_return: "approved",
      notification_url: `${config.appUrl}/api/payments/mercadopago/webhook`,
      expires: true,
      expiration_date_to: expiresAt.toISOString(),
      statement_descriptor: "MISTIKAX",
    },
    requestOptions: { idempotencyKey: `checkout-${order.id}` },
  });
  if (
    !result.id ||
    !result.init_point ||
    !result.collector_id ||
    !isMercadoPagoCheckoutUrl(result.init_point)
  ) {
    throw new Error("INVALID_PAYMENT_PREFERENCE");
  }
  return {
    preferenceId: result.id,
    checkoutUrl: result.init_point,
    collectorId: String(result.collector_id),
    expiresAt,
  };
}
