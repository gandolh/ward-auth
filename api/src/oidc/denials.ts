export type Denial = "account_disabled" | "no_grant" | "cancelled";

export const DENIAL_DESCRIPTIONS: Readonly<Record<Denial, string>> = {
  account_disabled: "the account is disabled",
  no_grant: "the account holds no grant for this app",
  cancelled: "the person cancelled the sign-in",
};
