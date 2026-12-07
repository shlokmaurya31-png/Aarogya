import type { z } from "zod";
import { BadRequestError } from "@/lib/auth/rbac";

/** Every clinic and messaging API body is parsed by its zod schema here: unknown keys are refused (strict schemas). */
export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new BadRequestError("Invalid request.", { issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  }
  return r.data;
}
