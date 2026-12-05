import { z } from "zod";
import { withApi } from "@/lib/http/api.js";
import { getStreak } from "@/lib/services/streak.js";

const querySchema = z.object({
  refresh: z.string().optional(),
});

export const GET = withApi(
  {
    permission: "streak.read",
    schemas: { query: querySchema },
  },
  async ({ actor, correlationId, now, input }) => {
    const forceSync = ["1", "true", "yes"].includes(String(input.query?.refresh ?? "").toLowerCase());
    return getStreak({ actor, correlationId, now }, { forceSync });
  },
);
