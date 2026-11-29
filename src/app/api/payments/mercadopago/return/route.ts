import { verifyOrderToken } from "@/features/checkout/token";
import { reconcileMercadoPagoPayment } from "@/features/payments/reconcile";
import { getMercadoPagoConfig } from "@/features/payments/config";
import { paymentIdSchema } from "@/features/payments/service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const orderId = params.get("order") ?? "";
  const number = Number(params.get("number"));
  const token = params.get("token") ?? "";
  if (
    !Number.isSafeInteger(number) ||
    !verifyOrderToken(orderId, number, token)
  ) {
    return Response.json({ error: "Invalid order link" }, { status: 400 });
  }
  const config = getMercadoPagoConfig();
  if (!config)
    return Response.json({ error: "Payments unavailable" }, { status: 503 });

  const id = paymentIdSchema.safeParse(
    params.get("payment_id") ?? params.get("collection_id"),
  );
  if (id.success) {
    try {
      await reconcileMercadoPagoPayment(id.data, orderId);
    } catch {
      console.error("[mercadopago] Return payment verification failed", {
        orderId,
      });
    }
  }
  const destination = new URL("/checkout/success", config.appUrl);
  destination.search = new URLSearchParams({
    order: orderId,
    number: String(number),
    token,
  }).toString();
  return Response.redirect(destination, 303);
}
