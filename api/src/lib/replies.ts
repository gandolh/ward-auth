import { z } from "zod";

export const errorReply = z.object({
  statusCode: z.number().optional(),
  error: z.string(),
  message: z.string().optional(),
});

export const lockedOutReply = z.object({ error: z.string(), retryAfterSeconds: z.number() });
