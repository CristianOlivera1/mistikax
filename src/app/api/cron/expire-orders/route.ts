import { timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { expirePendingOrders } from "@/features/orders/expiration";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

function hasValidCronSecret(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const actualBuf = Buffer.from(header);
  const expectedBuf = Buffer.from(expected);

  if (actualBuf.length !== expectedBuf.length) return false;

  return timingSafeEqual(actualBuf, expectedBuf);
}

function parseLimit(url: URL): number | undefined {
  const raw = url.searchParams.get("limit");
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return parsed;
}

async function handleExpireOrders(request: Request) {
  const secret = serverEnv.CRON_SECRET;

  if (!secret) {
    return Response.json(
      { error: "Cron not configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (!hasValidCronSecret(request, secret)) {
    return Response.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const limit = parseLimit(new URL(request.url));
    const summary = await expirePendingOrders({
      actor: "system:reservation-expired",
      limit,
    });

    if (summary.expired > 0 || summary.reconciledPaid > 0) {
      revalidatePath("/admin");
      revalidatePath("/admin/orders");
      revalidatePath("/admin/inventory");
      revalidatePath("/catalog");
      revalidatePath("/");
      for (const orderId of [
        ...summary.expiredOrderIds,
        ...summary.reconciledOrderIds,
      ]) {
        revalidatePath(`/admin/orders/${orderId}`);
      }
    }

    return Response.json(summary, { status: 200, headers: NO_STORE_HEADERS });
  } catch {
    console.error("[cron] Pending order expiration failed");
    return Response.json(
      { error: "Expiration failed" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function GET(request: Request) {
  return handleExpireOrders(request);
}

export async function POST(request: Request) {
  return handleExpireOrders(request);
}
