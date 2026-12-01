import type { OutgoingMail } from "./transport.js";

export const WARD_API_PREFIX = "/ward-api";

export const WARD_UI_VERIFY_PATH = "/verify";

export function verificationLink(publicOrigin: string, token: string): string {
  return `${publicOrigin}${WARD_UI_VERIFY_PATH}?token=${encodeURIComponent(token)}`;
}

export interface VerificationMailParams {
  to: string;
  username: string;
  appName: string;
  link: string;
  expiresInHours: number;
}

export function verificationMail(params: VerificationMailParams): OutgoingMail {
  const hours = params.expiresInHours;
  const plural = hours === 1 ? "hour" : "hours";

  return {
    to: params.to,
    subject: `Confirm your email address for ${params.appName}`,
    text: [
      `Hello ${params.username},`,
      ``,
      `An account was created for ${params.appName} using this email address.`,
      `Open this link to confirm the address is yours:`,
      ``,
      `  ${params.link}`,
      ``,
      `The link works once and stops working after ${hours} ${plural}.`,
      ``,
      `If you did not create this account you can ignore this message. An`,
      `unconfirmed address is not used for anything, and nobody can sign in as`,
      `you without your password.`,
      ``,
      `— sent by Ward, the sign-in service for gandolh.ro`,
      ``,
    ].join("\n"),
  };
}

export const NOTIFY_MAIL_SUBJECT_MAX = 200;
export const NOTIFY_TEXT_MAX = 20_000;

export interface AppNotificationParams {
  to: string;
  appName: string;
  mailSubject: string;
  text: string;
}

export function appNotificationMail(params: AppNotificationParams): OutgoingMail {
  const app = params.appName;
  const body = params.text.replace(/\r\n?/g, "\n").trimEnd();

  return {
    to: params.to,
    fromName: `${app} via Ward`,
    subject: `[${app}] ${params.mailSubject}`,
    text: [
      body,
      ``,
      `-- `,
      `${app} sent you this message through Ward, the sign-in service for gandolh.ro.`,
      `You get it because your account has access to ${app} and this email address is confirmed on it.`,
      `${app} does not see your email address. Ward delivered the message for it.`,
      ``,
    ].join("\n"),
  };
}
