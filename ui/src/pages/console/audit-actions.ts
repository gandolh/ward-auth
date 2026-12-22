export type AuditSeverity = "alarm" | "notice" | "authority" | "benign";

export interface AuditActionPresentation {
  severity: AuditSeverity;
  label: string;
  explanation: string;
  isAlarm: boolean;
}

const ACTIONS: Record<string, Omit<AuditActionPresentation, "isAlarm">> = {
  "session.reuse_detected": {
    severity: "alarm",
    label: "Refresh token replayed",
    explanation:
      "A spent refresh token was presented with no live successor in its family. This is the estate's stolen-cookie signal; the whole family was revoked and everyone on it has to sign in again.",
  },
  "session.refresh_raced": {
    severity: "benign",
    label: "Refresh raced",
    explanation:
      "Two tabs refreshed at the same moment. The loser presented a token the winner had just spent. The session survived and nothing was revoked. This is not a theft signal.",
  },

  "session.login": { severity: "benign", label: "Signed in", explanation: "" },
  "session.logout": { severity: "benign", label: "Signed out", explanation: "" },
  "session.login_failed": {
    severity: "notice",
    label: "Sign-in refused",
    explanation:
      "A wrong password for an account that exists. Ward does not log attempts against usernames that do not.",
  },
  "session.refresh_denied": {
    severity: "notice",
    label: "Refresh refused",
    explanation: "A refresh token was rejected: expired, revoked, or never issued.",
  },
  "session.revoke": {
    severity: "authority",
    label: "Session ended",
    explanation: "One device's session was ended from the console.",
  },
  "session.revoke_all": {
    severity: "authority",
    label: "All sessions ended",
    explanation:
      "Every live session for the account was ended in one call from the console. The account, its grants, password and email were untouched.",
  },
  "session.revoke_others": {
    severity: "authority",
    label: "Other sessions signed out",
    explanation:
      "The account holder ended every session but the one they used to do it, as a self-service response to a suspected stolen session.",
  },

  "console.login": {
    severity: "notice",
    label: "Console opened",
    explanation:
      "The break-glass credential was used. It lives in Ward's environment, cannot be revoked or rotated without a redeploy, and this log is the only record that it was used.",
  },
  "console.login.failed": {
    severity: "notice",
    label: "Console sign-in refused",
    explanation:
      "A console credential was refused. The submitted username is deliberately not recorded. There is only one, and a username field is where a mistyped password lands.",
  },
  "console.logout": { severity: "benign", label: "Console closed", explanation: "" },

  "grant.create": {
    severity: "authority",
    label: "Grant issued",
    explanation: "An account can now reach an app it could not reach before.",
  },
  "grant.revoke": { severity: "authority", label: "Grant revoked", explanation: "" },
  "grant.revoke_app": {
    severity: "authority",
    label: "App access revoked",
    explanation: "Every role one account held in one app was removed at once.",
  },
  "user.create": {
    severity: "authority",
    label: "Account created",
    explanation: "A new account. It confers nothing until a grant is issued for it.",
  },
  "user.disable": {
    severity: "authority",
    label: "Account disabled",
    explanation:
      "The account was locked and its live sessions revoked. Its grants were left in place, so re-enabling restores exactly what was there.",
  },
  "user.enable": {
    severity: "authority",
    label: "Account re-enabled",
    explanation: "The grants came back with it. The revoked sessions did not.",
  },
  "user.delete": {
    severity: "authority",
    label: "Account deleted",
    explanation:
      "The account, its grants and its sessions were removed for good. The subject is retired and never reused; the username is free for a new account, which is a different person to every app.",
  },
  "user.rename": {
    severity: "authority",
    label: "Account renamed",
    explanation:
      "The operator changed the name the account signs in with. The subject, the grants and the sessions stayed; apps keep the name they already had.",
  },
  "user.password_rotate": {
    severity: "authority",
    label: "Password rotated",
    explanation:
      "The operator set a new password and every live session was revoked with it. The password itself is not recorded anywhere.",
  },
  "user.password_change": {
    severity: "authority",
    label: "Password changed (self-service)",
    explanation:
      "The account holder changed their own password after verifying the old one. Every other session ended with it; the session that made the change was rotated onto a fresh credential rather than revoked.",
  },
  "user.password_change_failed": {
    severity: "notice",
    label: "Password change refused",
    explanation:
      "The account holder tried to change their own password but gave the wrong current one. One wrong guess is not a theft signal by itself. A run of them against one account is worth a second look.",
  },
  "app.create": {
    severity: "authority",
    label: "App registered",
    explanation: "Closed to strangers and reachable by nobody until grants are issued.",
  },
  "app.delete": {
    severity: "authority",
    label: "App removed",
    explanation: "Every grant for the app went with it. The count in the detail is the only trace those rows existed.",
  },
  "app.update": { severity: "benign", label: "App renamed", explanation: "" },
  "app.registration": {
    severity: "notice",
    label: "Registration changed",
    explanation:
      "This is the only action in Ward that makes an app reachable by a stranger, or stops it being so. Read the detail.",
  },
  "app.oidc_client": {
    severity: "authority",
    label: "App sign-in settings changed",
    explanation:
      "The addresses this app's sign-ins may return to, or its public key, were changed from the console. If you didn't do it, check them.",
  },

  "user.register": {
    severity: "authority",
    label: "Account registered",
    explanation:
      "Someone made their own account through an app open to registration, and got that app's baseline role.",
  },
  "user.email_verified": { severity: "benign", label: "Email confirmed", explanation: "" },
  "user.verification_mail_failed": {
    severity: "notice",
    label: "Confirmation mail failed",
    explanation: "The account exists and works. Its address is not confirmed.",
  },

  "oidc.authorize": { severity: "benign", label: "Signed in to an app", explanation: "" },
  "oidc.denied": {
    severity: "notice",
    label: "App sign-in refused",
    explanation: "The account is disabled, has no grant for the app, or the person cancelled. The detail says which.",
  },

  "notify.sent": { severity: "benign", label: "Mail sent for an app", explanation: "" },
  "notify.refused": {
    severity: "benign",
    label: "Mail for an app refused",
    explanation: "The app asked Ward to write to someone it may not write to, or asked too often. The detail says why.",
  },
  "notify.failed": {
    severity: "notice",
    label: "Mail for an app failed",
    explanation: "The mail server didn't take it.",
  },
};

export function presentAuditAction(action: string): AuditActionPresentation {
  const known = ACTIONS[action];
  if (known === undefined) {
    return { severity: "notice", label: action, explanation: "", isAlarm: false };
  }
  return { ...known, isAlarm: action === "session.reuse_detected" };
}

export const AUDIT_ACTION_GROUPS: { group: string; actions: string[] }[] = [
  {
    group: "Sessions",
    actions: [
      "session.login",
      "session.login_failed",
      "session.logout",
      "session.refresh_denied",
      "session.refresh_raced",
      "session.reuse_detected",
      "session.revoke",
      "session.revoke_all",
      "session.revoke_others",
    ],
  },
  { group: "Console", actions: ["console.login", "console.login.failed", "console.logout"] },
  { group: "Grants", actions: ["grant.create", "grant.revoke", "grant.revoke_app"] },
  {
    group: "Accounts",
    actions: [
      "user.create",
      "user.disable",
      "user.enable",
      "user.rename",
      "user.delete",
      "user.password_rotate",
      "user.password_change",
      "user.password_change_failed",
      "user.register",
      "user.email_verified",
      "user.verification_mail_failed",
    ],
  },
  { group: "Apps", actions: ["app.create", "app.update", "app.registration", "app.oidc_client", "app.delete"] },
  { group: "App sign-ins", actions: ["oidc.authorize", "oidc.denied"] },
  { group: "Mail", actions: ["notify.sent", "notify.refused", "notify.failed"] },
];

export function parseGrantTarget(targetId: string): { subject: string; appSlug: string; role: string } | undefined {
  const parts = targetId.split(":");
  if (parts.length !== 3) return undefined;
  try {
    const [subject, appSlug, role] = parts.map((part) => decodeURIComponent(part)) as [string, string, string];
    return { subject, appSlug, role };
  } catch {
    return undefined;
  }
}
