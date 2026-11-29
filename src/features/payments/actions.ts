"use server";

import { getOrderConfirmation } from "@/features/checkout/queries";
import { checkRateLimit } from "@/lib/rate-limit";
import { getMercadoPagoCheckout } from "./checkout";
import { refreshMercadoPagoOrder } from "./reconcile";

export async function resumeMercadoPagoCheckoutAction(
  orderId: string,
  number: number,
  token: string,
) {
  const order = await getOrderConfirmation(orderId, number, token);
  if (!order || order.paymentMethod !== "mercadopago") {
    return {
      status: "error" as const,
      message: "El enlace del pedido no es válido o venció.",
    };
  }
  if (!checkRateLimit(`payment-resume:${orderId}`, 5, 60_000).ok) {
    return {
      status: "error" as const,
      message: "Espera un minuto antes de volver a intentar.",
    };
  }
  try {
    const url = await getMercadoPagoCheckout(orderId, number, token);
    return { status: "success" as const, url };
  } catch {
    return {
      status: "error" as const,
      message:
        "No pudimos abrir el pago. Tu pedido sigue guardado; inténtalo de nuevo o contáctanos.",
    };
  }
}

export async function refreshMercadoPagoOrderAction(
  orderId: string,
  number: number,
  token: string,
) {
  const order = await getOrderConfirmation(orderId, number, token);
  if (!order || order.paymentMethod !== "mercadopago") {
    return {
      status: "error" as const,
      message: "El enlace del pedido no es válido o venció.",
    };
  }
  if (!checkRateLimit(`payment-refresh:${orderId}`, 5, 60_000).ok) {
    return {
      status: "error" as const,
      message: "Espera un minuto antes de actualizar otra vez.",
    };
  }
  try {
    await refreshMercadoPagoOrder(orderId);
    return { status: "success" as const };
  } catch {
    return {
      status: "error" as const,
      message:
        "No pudimos consultar el pago. Vuelve a actualizar en unos momentos.",
    };
  }
}
