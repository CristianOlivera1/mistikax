import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db";
import { profiles } from "@/db/schema";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { resolveCustomerName } from "./customer-name";

export type CustomerSession = {
  id: string;
  email: string;
  fullName: string;
};

export const getCustomerSession = cache(
  async (): Promise<CustomerSession | null> => {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user?.email) return null;

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);

    if (!profile || !profile.active) return null;

    return {
      id: user.id,
      email: user.email,
      fullName: resolveCustomerName(
        profile?.fullName,
        user.user_metadata,
        user.email,
      ),
    };
  },
);
