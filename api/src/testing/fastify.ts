import { serializerCompiler, validatorCompiler } from "@fastify/type-provider-zod";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { z } from "zod";

import { errorsPlugin } from "../plugins/errors.js";

export async function testFastify(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify(options);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(errorsPlugin);
  return app;
}

export function encodeReply(schema: z.ZodType, body: unknown, status = 200): string {
  return serializerCompiler({ schema, method: "GET", url: "/test", httpStatus: String(status) })(body);
}
