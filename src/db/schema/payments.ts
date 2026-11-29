import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { orders } from "./orders";

export const orderPayments = pgTable("order_payments", {
  orderId: text("order_id")
    .primaryKey()
    .references(() => orders.id, { onDelete: "restrict" }),
  preferenceId: text("preference_id").notNull().unique(),
  collectorId: text("collector_id").notNull(),
  checkoutUrl: text("checkout_url").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  paymentId: text("payment_id").unique(),
  status: text("status").notNull().default("pending"),
  providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();
