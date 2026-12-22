import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createTransport } from "nodemailer";

import type { MailTransport } from "../config.js";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  fromName?: string;
}

export type SentMail = { kind: "file"; messageId: string; path: string } | { kind: "smtp"; messageId: string };

export async function sendMail(message: OutgoingMail, transport?: MailTransport): Promise<SentMail> {
  const target = transport ?? (await import("../config.js")).MAIL;

  const envelope: Envelope = {
    from:
      message.fromName === undefined
        ? headerSafe(target.from)
        : { name: headerSafe(message.fromName), address: mailboxAddress(target.from) },
    to: headerSafe(message.to),
    subject: headerSafe(message.subject),
    text: message.text,
  };

  if (target.kind === "file") {
    return writeToOutbox(target.dir, envelope);
  }
  return sendOverSmtp(target, envelope);
}

interface Envelope {
  from: string | { name: string; address: string };
  to: string;
  subject: string;
  text: string;
}

async function writeToOutbox(dir: string, envelope: Envelope): Promise<SentMail> {
  const mailer = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await mailer.sendMail(envelope);

  if (!Buffer.isBuffer(info.message)) {
    throw new Error("nodemailer stream transport returned a stream despite buffer: true");
  }

  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, outboxFilename());
  await writeFile(path, info.message, { mode: 0o600 });

  return { kind: "file", messageId: info.messageId, path };
}

// Sign-up waits for the mail, and the page gives up after ten seconds. A silent server has to fail well inside that,
// even when each of these runs to its end.
const SMTP_TIME_LIMITS = { connectionTimeout: 2_500, greetingTimeout: 2_000, socketTimeout: 3_000 };

async function sendOverSmtp(target: Extract<MailTransport, { kind: "smtp" }>, envelope: Envelope): Promise<SentMail> {
  const secure = target.port === 465;
  const mailer = createTransport({
    host: target.host,
    port: target.port,
    secure,
    requireTLS: !secure,
    ...SMTP_TIME_LIMITS,
    auth: { user: target.user, pass: target.password },
  });

  const info = await mailer.sendMail(envelope);
  return { kind: "smtp", messageId: info.messageId };
}

function outboxFilename(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomBytes(4).toString("hex")}.eml`;
}

export function mailboxAddress(from: string): string {
  const bracketed = /<([^<>]+)>\s*$/.exec(from)?.[1];
  return headerSafe(bracketed ?? from);
}

function headerSafe(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
}
