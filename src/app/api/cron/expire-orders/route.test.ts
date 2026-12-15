import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cronSecret: "super-secret-cron-token-1234567890" as string | undefined,
  expirePendingOrders: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  serverEnv: {
    get CRON_SECRET() {
      return mocks.cronSecret;
    },
  },
}));
vi.mock("@/features/orders/expiration", () => ({
  expirePendingOrders: mocks.expirePendingOrders,
}));
vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

import { GET, POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cronSecret = "super-secret-cron-token-1234567890";
  mocks.expirePendingOrders.mockResolvedValue({
    checked: 2,
    expired: 1,
    reconciledPaid: 1,
    skipped: 0,
    failed: 0,
    hasMore: false,
    expiredOrderIds: ["ord_1001"],
    reconciledOrderIds: ["ord_1002"],
    skippedDetails: [],
    failedOrderIds: [],
  });
});

describe("/api/cron/expire-orders", () => {
  it("returns 503 when CRON_SECRET is not configured", async () => {
    mocks.cronSecret = undefined;
    const response = await GET(
      new Request("https://mistikax.vercel.app/api/cron/expire-orders"),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.expirePendingOrders).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid bearer tokens with 401", async () => {
    const missing = await GET(
      new Request("https://mistikax.vercel.app/api/cron/expire-orders"),
    );
    expect(missing.status).toBe(401);

    const wrong = await POST(
      new Request("https://mistikax.vercel.app/api/cron/expire-orders", {
        method: "POST",
        headers: { authorization: "Bearer wrong-token-1234567890" },
      }),
    );
    expect(wrong.status).toBe(401);
    expect(mocks.expirePendingOrders).not.toHaveBeenCalled();
  });

  it("runs expiration with valid bearer token and revalidates affected paths", async () => {
    const response = await GET(
      new Request(
        "https://mistikax.vercel.app/api/cron/expire-orders?limit=10",
        {
          headers: { authorization: `Bearer ${mocks.cronSecret}` },
        },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.expirePendingOrders).toHaveBeenCalledWith({
      actor: "system:reservation-expired",
      limit: 10,
    });
    expect(await response.json()).toMatchObject({
      expired: 1,
      reconciledPaid: 1,
      expiredOrderIds: ["ord_1001"],
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/orders");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/orders/ord_1001");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/orders/ord_1002");
  });
});
