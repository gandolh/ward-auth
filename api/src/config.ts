import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { z } from "zod";

import { parseTrustedProxies, type TrustedProxies } from "./auth/lockout.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const API_ROOT = resolve(HERE, "..");
const REPO_ROOT = resolve(API_ROOT, "..");

const ENV_FILE = resolve(REPO_ROOT, ".env");
if (existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const externalUrl = z
  .string()
  .min(1)
  .transform((value) => value.trim().replace(/\/+$/, ""))
  .refine(
    (value) => {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        return false;
      }
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.search === "" &&
        url.hash === "" &&
        url.href.replace(/\/+$/, "") === value
      );
    },
    {
      message:
        'must be an absolute http(s) URL, lowercase host, with no query, fragment or trailing slash (e.g. "https://example.com/ward-api/oidc")',
    },
  );

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().max(65_535),

  HOST: z.string().min(1).default("127.0.0.1"),

  WARD_TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((value, ctx) => {
      try {
        return parseTrustedProxies(value ?? "");
      } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    }),

  WARD_DB_PATH: z.string().min(1),

  WARD_ADMIN_USERNAME: z.string().min(1),
  WARD_ADMIN_PASSWORD: z.string().min(1),

  WARD_SIGNING_KEY_PATH: z.string().min(1),

  WARD_MAIL_TRANSPORT: z.enum(["smtp", "file"]),

  WARD_MAIL_FILE_DIR: z.string().min(1).optional(),

  WARD_SMTP_HOST: z.string().min(1).optional(),
  WARD_SMTP_PORT: z.coerce.number().int().positive().max(65_535).optional(),
  WARD_SMTP_USER: z.string().min(1).optional(),
  WARD_SMTP_PASSWORD: z.string().min(1).optional(),

  WARD_MAIL_FROM: z.string().min(1),

  WARD_OIDC_ISSUER: externalUrl.optional(),

  WARD_UI_URL: externalUrl.optional(),

  WARD_PUBLIC_ORIGIN: z
    .string()
    .min(1)
    .transform((value) => value.trim().replace(/\/+$/, ""))
    .refine(
      (value) => {
        let url: URL;
        try {
          url = new URL(value);
        } catch {
          return false;
        }
        return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
      },
      {
        message:
          'must be a bare origin — scheme://host[:port], lowercase, with no path, query or fragment (e.g. "https://gandolh.ro")',
      },
    ),
});

const mailAwareSchema = envSchema.superRefine((env, ctx) => {
  if (env.WARD_OIDC_ISSUER !== undefined) {
    if (!new URL(env.WARD_OIDC_ISSUER).pathname.endsWith("/oidc")) {
      ctx.addIssue({
        code: "custom",
        path: ["WARD_OIDC_ISSUER"],
        message:
          'must end in "/oidc", Ward\'s internal mount; the part before it is the prefix the proxy strips (e.g. "https://example.com/ward-api/oidc")',
      });
    }
    if (env.WARD_UI_URL === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["WARD_UI_URL"],
        message: "is required when WARD_OIDC_ISSUER is set",
      });
    } else if (new URL(env.WARD_UI_URL).origin !== new URL(env.WARD_OIDC_ISSUER).origin) {
      ctx.addIssue({
        code: "custom",
        path: ["WARD_UI_URL"],
        message: "must be on the same origin as WARD_OIDC_ISSUER",
      });
    }
  }

  if (env.WARD_MAIL_TRANSPORT === "smtp") {
    for (const key of ["WARD_SMTP_HOST", "WARD_SMTP_PORT", "WARD_SMTP_USER", "WARD_SMTP_PASSWORD"] as const) {
      if (env[key] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: 'is required when WARD_MAIL_TRANSPORT is "smtp"',
        });
      }
    }
  } else if (env.WARD_MAIL_FILE_DIR === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["WARD_MAIL_FILE_DIR"],
      message: 'is required when WARD_MAIL_TRANSPORT is "file"',
    });
  }
});

const parsed = mailAwareSchema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((issue) => `  - ${issue.path.join(".") || "(env)"}: ${issue.message}`);
  console.error(
    "\n============================================================\n" +
      "  Ward: invalid or missing environment configuration.\n" +
      "  Set these variables (copy .env.example to .env) and retry:\n\n" +
      lines.join("\n") +
      "\n============================================================\n",
  );
  process.exit(1);
}

const env = parsed.data;

export const PORT: number = env.PORT;
export const HOST: string = env.HOST;

export const WARD_TRUSTED_PROXIES: TrustedProxies = env.WARD_TRUSTED_PROXIES;

export const WARD_DB_PATH: string = resolve(REPO_ROOT, env.WARD_DB_PATH);
export const WARD_SIGNING_KEY_PATH: string = resolve(REPO_ROOT, env.WARD_SIGNING_KEY_PATH);

export const WARD_ADMIN_USERNAME: string = env.WARD_ADMIN_USERNAME;
export const WARD_ADMIN_PASSWORD: string = env.WARD_ADMIN_PASSWORD;

export const WARD_PUBLIC_ORIGIN: string = env.WARD_PUBLIC_ORIGIN;

export type MailTransport =
  | { kind: "file"; dir: string; from: string }
  | { kind: "smtp"; host: string; port: number; user: string; password: string; from: string };

function refined<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} passed the refinement unset`);
  return value;
}

export const MAIL: MailTransport =
  env.WARD_MAIL_TRANSPORT === "file"
    ? {
        kind: "file",
        dir: resolve(REPO_ROOT, refined(env.WARD_MAIL_FILE_DIR, "WARD_MAIL_FILE_DIR")),
        from: env.WARD_MAIL_FROM,
      }
    : {
        kind: "smtp",
        host: refined(env.WARD_SMTP_HOST, "WARD_SMTP_HOST"),
        port: refined(env.WARD_SMTP_PORT, "WARD_SMTP_PORT"),
        user: refined(env.WARD_SMTP_USER, "WARD_SMTP_USER"),
        password: refined(env.WARD_SMTP_PASSWORD, "WARD_SMTP_PASSWORD"),
        from: env.WARD_MAIL_FROM,
      };

export interface OidcSettings {
  issuer: string;
  uiUrl: string;
}

export const OIDC: OidcSettings | undefined =
  env.WARD_OIDC_ISSUER === undefined
    ? undefined
    : { issuer: env.WARD_OIDC_ISSUER, uiUrl: refined(env.WARD_UI_URL, "WARD_UI_URL") };
