import type { FastifyPluginAsyncZod } from "@fastify/type-provider-zod";
import { z } from "zod";

import { recordConsoleAudit } from "../../audit.js";
import { requireConsoleSession } from "../../auth/console-guard.js";
import { errorReply } from "../../lib/replies.js";
import { hashPassword, PasswordPolicyError } from "../../auth/password.js";
import { listGrantsForSubject } from "../../db/grants.js";
import { listLiveTokensForSubject, revokeAllForSubject } from "../../db/refresh-tokens.js";
import {
  countUsers,
  createUser,
  deleteUser,
  findUserBySubject,
  listUsers,
  setDisabled,
  setPasswordHash,
  setUsername,
  UsernameLookalikeError,
  type UserRow,
} from "../../db/users.js";
import {
  accountView,
  accountViewSchema,
  databaseResolver,
  grantView,
  grantViewSchema,
  isUniqueViolation,
  type AdminRoutesOptions,
} from "./support.js";

const subjectParams = z.object({
  subject: z.string().min(1).max(64),
});

const username = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{C}\p{Zs}]+(?: [^\p{C}\p{Zs}]+)*$/u, {
    message: "username contains a control character or unusual whitespace",
  });

const password = z.string();

const createAccountBody = z.object({ username, password });
const passwordBody = z.object({ password });
const usernameBody = z.object({ username });

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const listSchema = { 200: z.object({ accounts: z.array(accountViewSchema), total: z.number() }), 400: errorReply };
const detailSchema = {
  200: z.object({ account: accountViewSchema, grants: z.array(grantViewSchema), liveSessions: z.number() }),
  400: errorReply,
  404: errorReply,
};
const createSchema = { 201: z.object({ account: accountViewSchema }), 400: errorReply, 409: errorReply };
const disableSchema = {
  200: z.object({ account: accountViewSchema, sessionsRevoked: z.number() }),
  400: errorReply,
  404: errorReply,
};
const enableSchema = {
  200: z.object({ account: accountViewSchema, changed: z.boolean() }),
  400: errorReply,
  404: errorReply,
};
const renameSchema = { ...enableSchema, 409: errorReply };
const passwordSchema = {
  200: z.object({ subject: z.string(), sessionsRevoked: z.number() }),
  400: errorReply,
  404: errorReply,
};
const deleteSchema = {
  200: z.object({ deleted: z.string(), username: z.string(), grantsRevoked: z.number(), sessionsRevoked: z.number() }),
  400: errorReply,
  404: errorReply,
};

export const adminAccountsRoutes: FastifyPluginAsyncZod<AdminRoutesOptions> = async (app, options) => {
  const database = databaseResolver(options);

  app.addHook("preValidation", requireConsoleSession);

  app.get("/console/accounts", { schema: { querystring: listQuery, response: listSchema } }, async (request, reply) => {
    const db = await database();
    return reply.code(200).send({
      accounts: listUsers(db, request.query.limit, request.query.offset).map(accountView),
      total: countUsers(db),
    });
  });

  app.get(
    "/console/accounts/:subject",
    { schema: { params: subjectParams, response: detailSchema } },
    async (request, reply) => {
      const db = await database();
      const row = findUserBySubject(db, request.params.subject);
      if (row === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      return reply.code(200).send({
        account: accountView(row),
        grants: listGrantsForSubject(db, row.subject).map(grantView),
        liveSessions: listLiveTokensForSubject(db, row.subject).length,
      });
    },
  );

  app.post(
    "/console/accounts",
    { schema: { body: createAccountBody, response: createSchema } },
    async (request, reply) => {
      let passwordHash: string;
      try {
        passwordHash = await hashPassword(request.body.password);
      } catch (error) {
        if (error instanceof PasswordPolicyError) {
          return reply.code(400).send({ error: error.code });
        }
        throw error;
      }

      const db = await database();

      let created: UserRow;
      try {
        created = db.transaction((): UserRow => {
          const row = createUser(db, { username: request.body.username, passwordHash });

          recordConsoleAudit(db, request, {
            action: "user.create",
            targetKind: "user",
            targetId: row.subject,
            detail: { username: row.username },
          });

          return row;
        })();
      } catch (error) {
        if (isUniqueViolation(error) || error instanceof UsernameLookalikeError) {
          return reply.code(409).send({ error: "username_taken" });
        }
        throw error;
      }

      return reply.code(201).send({ account: accountView(created) });
    },
  );

  app.post(
    "/console/accounts/:subject/disable",
    { schema: { params: subjectParams, response: disableSchema } },
    async (request, reply) => {
      const db = await database();
      const before = findUserBySubject(db, request.params.subject);
      if (before === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      const alreadyDisabled = before.disabled_at !== null;

      const result = db.transaction((): { account: UserRow | undefined; sessionsRevoked: number } => {
        if (!alreadyDisabled) {
          setDisabled(db, before.subject, true);
        }

        const sessionsRevoked = revokeAllForSubject(db, before.subject, "admin");

        if (!alreadyDisabled || sessionsRevoked > 0) {
          recordConsoleAudit(db, request, {
            action: "user.disable",
            targetKind: "user",
            targetId: before.subject,
            detail: { username: before.username, sessionsRevoked, alreadyDisabled },
          });
        }

        return { account: findUserBySubject(db, before.subject), sessionsRevoked };
      })();
      if (result.account === undefined) throw new Error("the account was gone after its own disable");

      return reply.code(200).send({
        account: accountView(result.account),
        sessionsRevoked: result.sessionsRevoked,
      });
    },
  );

  app.post(
    "/console/accounts/:subject/enable",
    { schema: { params: subjectParams, response: enableSchema } },
    async (request, reply) => {
      const db = await database();
      const before = findUserBySubject(db, request.params.subject);
      if (before === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      if (before.disabled_at === null) {
        return reply.code(200).send({ account: accountView(before), changed: false });
      }

      const after = db.transaction((): UserRow | undefined => {
        setDisabled(db, before.subject, false);

        recordConsoleAudit(db, request, {
          action: "user.enable",
          targetKind: "user",
          targetId: before.subject,
          detail: { username: before.username, disabledSince: before.disabled_at },
        });

        return findUserBySubject(db, before.subject);
      })();
      if (after === undefined) throw new Error("the account was gone after its own enable");

      return reply.code(200).send({ account: accountView(after), changed: true });
    },
  );

  app.post(
    "/console/accounts/:subject/password",
    { schema: { params: subjectParams, body: passwordBody, response: passwordSchema } },
    async (request, reply) => {
      const db = await database();
      const account = findUserBySubject(db, request.params.subject);
      if (account === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      let passwordHash: string;
      try {
        passwordHash = await hashPassword(request.body.password);
      } catch (error) {
        if (error instanceof PasswordPolicyError) {
          return reply.code(400).send({ error: error.code });
        }
        throw error;
      }

      const sessionsRevoked = db.transaction((): number => {
        setPasswordHash(db, account.subject, passwordHash);
        const revoked = revokeAllForSubject(db, account.subject, "admin");

        recordConsoleAudit(db, request, {
          action: "user.password_rotate",
          targetKind: "user",
          targetId: account.subject,
          detail: { username: account.username, sessionsRevoked: revoked },
        });

        return revoked;
      })();

      return reply.code(200).send({ subject: account.subject, sessionsRevoked });
    },
  );
  app.post(
    "/console/accounts/:subject/username",
    { schema: { params: subjectParams, body: usernameBody, response: renameSchema } },
    async (request, reply) => {
      const db = await database();
      const before = findUserBySubject(db, request.params.subject);
      if (before === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      if (before.username === request.body.username) {
        return reply.code(200).send({ account: accountView(before), changed: false });
      }

      let after: UserRow;
      try {
        after = db.transaction((): UserRow => {
          const row = setUsername(db, before.subject, request.body.username);
          if (row === undefined) throw new Error("the account was gone during its own rename");

          recordConsoleAudit(db, request, {
            action: "user.rename",
            targetKind: "user",
            targetId: before.subject,
            detail: { from: before.username, to: row.username },
          });

          return row;
        })();
      } catch (error) {
        if (isUniqueViolation(error) || error instanceof UsernameLookalikeError) {
          return reply.code(409).send({ error: "username_taken" });
        }
        throw error;
      }

      return reply.code(200).send({ account: accountView(after), changed: true });
    },
  );
  app.delete(
    "/console/accounts/:subject",
    { schema: { params: subjectParams, response: deleteSchema } },
    async (request, reply) => {
      const db = await database();
      const row = findUserBySubject(db, request.params.subject);
      if (row === undefined) {
        return reply.code(404).send({ error: "account_not_found" });
      }

      const counts = db.transaction((): { grantsRevoked: number; sessionsRevoked: number } => {
        const grantsRevoked = listGrantsForSubject(db, row.subject).length;
        const sessionsRevoked = listLiveTokensForSubject(db, row.subject).length;
        deleteUser(db, row.subject);

        recordConsoleAudit(db, request, {
          action: "user.delete",
          targetKind: "user",
          targetId: row.subject,
          detail: { username: row.username, grantsRevoked, sessionsRevoked },
        });

        return { grantsRevoked, sessionsRevoked };
      })();

      return reply.code(200).send({ deleted: row.subject, username: row.username, ...counts });
    },
  );
};
