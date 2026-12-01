import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from "@fastify/type-provider-zod";
import type { FastifyError, FastifyInstance } from "fastify";
import fp from "fastify-plugin";

async function errorHandler(app: FastifyInstance): Promise<void> {
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      request.log.info({ statusCode: 400, context: error.validationContext }, "request failed its schema");
      return reply.code(400).send({ error: "invalid_request" });
    }

    if (isResponseSerializationError(error)) {
      request.log.error(
        { err: { name: error.name, code: error.code }, method: request.method, url: request.routeOptions.url },
        "a reply failed its response schema",
      );
      return reply.code(500).send({ error: "internal" });
    }

    const status = typeof error.statusCode === "number" ? error.statusCode : 500;

    if (status >= 400 && status < 500) {
      request.log.info({ err: error, statusCode: status }, "request rejected");
      return reply.code(status).send({
        statusCode: status,
        error: error.name,
        message: error.message,
      });
    }

    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: "internal" });
  });
}

export const errorsPlugin = fp(errorHandler, { name: "ward-errors" });
