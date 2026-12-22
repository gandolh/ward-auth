import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { MailTransport } from "../config.js";
import { mailboxAddress, sendMail } from "./transport.js";

let dir: string;

const fileTransport = (target: string): MailTransport => ({
  kind: "file",
  dir: target,
  from: "Ward <ward@gandolh.ro>",
});

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ward-mail-transport-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function onlyMessage(subdir: string): Promise<{ path: string; body: string }> {
  const files = await readdir(subdir);
  expect(files).toHaveLength(1);
  const path = join(subdir, files[0]!);
  return { path, body: await readFile(path, "utf8") };
}

describe("file transport", () => {
  it("writes a real message, headers and all, including the From:", async () => {
    const target = join(dir, "outbox-basic");
    const result = await sendMail(
      { to: "alice@example.com", subject: "Confirm your email address", text: "a link\n" },
      fileTransport(target),
    );

    expect(result.kind).toBe("file");
    const { body } = await onlyMessage(target);

    expect(body).toContain("From: Ward <ward@gandolh.ro>");
    expect(body).toContain("To: alice@example.com");
    expect(body).toContain("Subject: Confirm your email address");
    expect(body).toMatch(/^Date: .+$/m);
    expect(body).toMatch(/^Message-ID: <.+>$/m);
    expect(body).toContain("MIME-Version: 1.0");
    expect(body).toContain("Content-Type: text/plain");
    expect(body).toMatch(/\n\na link/);
  });

  it("creates the outbox and keeps the message readable only by its owner", async () => {
    const target = join(dir, "nested", "outbox");
    const result = await sendMail({ to: "alice@example.com", subject: "s", text: "t" }, fileTransport(target));

    const mode = (await stat(result.kind === "file" ? result.path : "")).mode & 0o777;
    expect(mode).toBe(0o600);
    expect((await stat(target)).mode & 0o777).toBe(0o700);
  });

  it("names files by time and randomness, never by recipient", async () => {
    const target = join(dir, "outbox-names");
    await sendMail({ to: "alice@example.com", subject: "s", text: "t" }, fileTransport(target));
    await sendMail({ to: "bob@example.com", subject: "s", text: "t" }, fileTransport(target));

    const files = await readdir(target);
    expect(files).toHaveLength(2);
    for (const name of files) {
      expect(name.endsWith(".eml")).toBe(true);
      expect(name).not.toContain("alice");
      expect(name).not.toContain("bob");
    }
  });

  it("strips control characters out of header values", async () => {
    const target = join(dir, "outbox-injection");
    await sendMail(
      {
        to: "alice@example.com\r\nBcc: attacker@example.net",
        subject: "line one\nline two",
        text: "t",
      },
      fileTransport(target),
    );

    const { body } = await onlyMessage(target);
    expect(body).not.toMatch(/^Bcc:/m);
    expect(body).toMatch(/^Subject: line oneline two$/m);
  });
});

describe("a From display name override", () => {
  it("keeps Ward's address and quotes a name that needs it", async () => {
    const target = join(dir, "outbox-from-name");
    await sendMail(
      { to: "alice@example.com", subject: "s", text: "t", fromName: 'Smith, "Jones" via Ward' },
      fileTransport(target),
    );

    const { body } = await onlyMessage(target);
    expect(body).toContain('From: "Smith, \\"Jones\\" via Ward" <ward@gandolh.ro>');
  });

  it("strips control characters out of the name", async () => {
    const target = join(dir, "outbox-from-name-control");
    await sendMail(
      {
        to: "alice@example.com",
        subject: "s",
        text: "t",
        fromName: "Atrium\r\nBcc: x@example.net",
      },
      fileTransport(target),
    );

    const { body } = await onlyMessage(target);
    expect(body).not.toMatch(/^Bcc:/m);
  });

  it("reads the address out of either form of WARD_MAIL_FROM", () => {
    expect(mailboxAddress("Ward <ward@gandolh.ro>")).toBe("ward@gandolh.ro");
    expect(mailboxAddress("ward@gandolh.ro")).toBe("ward@gandolh.ro");
    expect(mailboxAddress('"Ward <x>" <ward@gandolh.ro>')).toBe("ward@gandolh.ro");
  });
});

describe("an SMTP server that falls silent", () => {
  // sign-up waits for the mail, and its page waits ten seconds in all
  async function failsAfter(greeting: string): Promise<number> {
    const sockets: Socket[] = [];
    const server = createServer((socket) => {
      sockets.push(socket);
      socket.write(greeting);
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const smtp: MailTransport = { kind: "smtp", host: "127.0.0.1", port, user: "u", password: "p", from: "w@x.test" };

    const started = performance.now();
    try {
      await expect(sendMail({ to: "alice@example.com", subject: "s", text: "t" }, smtp)).rejects.toThrow();
      return performance.now() - started;
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  }

  it("is given up on when it never greets", async () => {
    expect(await failsAfter("")).toBeLessThan(8_000);
  });

  it("is given up on when it stops after its greeting", async () => {
    expect(await failsAfter("220 ready\r\n")).toBeLessThan(8_000);
  });
});
