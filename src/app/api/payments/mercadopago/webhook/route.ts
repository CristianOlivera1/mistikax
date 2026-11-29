import { WebhookSignatureValidator } from "mercadopago";
import { getMercadoPagoConfig } from "@/features/payments/config";
import { reconcileMercadoPagoPayment } from "@/features/payments/reconcile";
import { paymentIdSchema } from "@/features/payments/service";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = getMercadoPagoConfig();
  if (!config)
    return Response.json({ error: "Payments unavailable" }, { status: 503 });

  const url = new URL(request.url);
  const id = paymentIdSchema.safeParse(url.searchParams.get("data.id"));
  if (!id.success || !request.headers.get("x-request-id")) {
    return Response.json({ error: "Invalid notification" }, { status: 400 });
  }
  try {
    WebhookSignatureValidator.validate({
      xSignature: request.headers.get("x-signature"),
      xRequestId: request.headers.get("x-request-id"),
      dataId: id.data,
      secret: config.webhookSecret,
    });
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  if (
    url.searchParams.has("type") &&
    url.searchParams.get("type") !== "payment"
  ) {
    return Response.json({ received: true });
  }
  try {
    // Acknowledge only after persistence so a failed update is retried by Mercado Pago.
    await reconcileMercadoPagoPayment(id.data);
    return Response.json({ received: true });
  } catch {
    console.error("[mercadopago] Notification could not be reconciled", {
      paymentId: id.data,
    });
    return Response.json({ error: "Retry notification" }, { status: 503 });
  }
}
