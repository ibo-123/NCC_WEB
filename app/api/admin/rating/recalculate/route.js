import { z } from "zod";
import { withApi } from "@/lib/http/api.js";
import { ok } from "@/lib/http/response.js";
import { recalculateRatings } from "@/lib/services/rating.js";

const bodySchema = z
  .object({
    division: z.enum(["div1", "div2"]).optional(),
  })
  .default({});

export const POST = withApi(
  {
    permission: "rating.recalculate",
    schemas: { body: bodySchema },
  },
  async ({ actor, input, correlationId, now }) => {
    const result = await recalculateRatings(
      { actor, correlationId, now },
      { division: input.body?.division },
    );
    return ok(result);
  },
);
