ALTER TYPE "public"."payment_method" ADD VALUE IF NOT EXISTS 'mercadopago';
--> statement-breakpoint
CREATE TABLE "order_payments" (
  "order_id" text PRIMARY KEY REFERENCES "orders"("id") ON DELETE RESTRICT,
  "preference_id" text NOT NULL UNIQUE,
  "collector_id" text NOT NULL,
  "checkout_url" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "payment_id" text UNIQUE,
  "status" text NOT NULL DEFAULT 'pending',
  "provider_updated_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "order_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON "order_payments" FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "order_payments" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "order_payments" FROM authenticated;
  END IF;
END $$;
