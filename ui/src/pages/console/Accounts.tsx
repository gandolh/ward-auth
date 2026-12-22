import * as Collapsible from "./ui/Collapsible.js";
import { useState } from "react";
import { Link } from "react-router-dom";

import { consoleApi, type AccountView } from "../../console-api.js";
import { consoleHref } from "./nav.js";
import { formatWhen, plural } from "./format.js";
import { useConsole, useConsoleLoad, useWriter } from "./session.js";
import { Alert, Empty, TableScroll, TextField } from "./ui.js";
import * as look from "./looks.js";

export function AccountsScreen(): React.JSX.Element {
  const { basePath } = useConsole();
  const { result, reload } = useConsoleLoad("accounts", () => consoleApi.listAccounts({ limit: 200 }));
  const [creating, setCreating] = useState(false);

  return (
    <>
      <Collapsible.Root open={creating} onOpenChange={setCreating}>
        <div className={look.head}>
          <h1>Accounts</h1>
          <div className={look.headActions}>
            <Collapsible.Trigger className={look.btn} data-tone="primary">
              {creating ? "Close the new-account form" : "New account"}
            </Collapsible.Trigger>
          </div>
        </div>

        <p className={look.lede}>
          Every person who uses the estate is a row here, including the owner account. An account on its own confers
          nothing: it can sign in to Ward and reach no app at all until a grant is issued for one.
        </p>

        <Collapsible.Panel>
          <NewAccountForm
            onCreated={() => {
              setCreating(false);
              reload();
            }}
          />
        </Collapsible.Panel>
      </Collapsible.Root>

      {result.state === "loading" ? <p className={look.lede}>Loading the account list…</p> : null}

      {result.state === "failed" ? (
        <Alert tone="error" title="The account list did not load" takeFocus>
          {result.message}
        </Alert>
      ) : null}

      {result.state === "ready" ? (
        result.data.accounts.length === 0 ? (
          <Empty title="No accounts yet">
            <p>
              Ward holds no accounts. The break-glass credential you are signed in with is not one. It has no row in
              this table by design.
            </p>
            <p>
              Create the owner account here: an ordinary account with explicit admin grants across the apps, which is
              what should be used day to day.
            </p>
          </Empty>
        ) : (
          <AccountTable accounts={result.data.accounts} total={result.data.total} basePath={basePath} />
        )
      ) : null}
    </>
  );
}

function AccountTable({
  accounts,
  total,
  basePath,
}: {
  accounts: AccountView[];
  total: number;
  basePath: string;
}): React.JSX.Element {
  const count = `${plural(total, "account", "accounts")}${accounts.length < total ? `, showing the first ${String(accounts.length)}` : ""}.`;

  return (
    <section className={look.listCard} aria-label="Accounts">
      <TableScroll
        label="Accounts table"
        className="rounded-[inherit] focus-visible:-outline-offset-2 max-ward-list:hidden"
      >
        <table className={look.accountTable}>
          <caption className={look.listCount}>{count}</caption>
          <thead>
            <tr>
              <th scope="col">Username</th>
              <th scope="col">Subject</th>
              <th scope="col">State</th>
              <th scope="col">Created</th>
              <th scope="col">
                <span className={look.sr}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account) => (
              <tr key={account.subject}>
                <th scope="row" className={look.accountName}>
                  <Link to={consoleHref(basePath, { kind: "account", subject: account.subject })}>
                    {account.username}
                  </Link>
                </th>
                <td>
                  <span className={look.accountSubject}>{account.subject}</span>
                </td>
                <td>
                  <AccountState account={account} />
                </td>
                <td className={look.accountWhen}>
                  <time dateTime={account.createdAt} title={account.createdAt}>
                    {formatWhen(account.createdAt)}
                  </time>
                </td>
                <td className="text-right">
                  <Link
                    className={look.btnAsLink}
                    to={consoleHref(basePath, { kind: "account", subject: account.subject })}
                  >
                    Access and state
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>

      <div className={look.accountList}>
        <p className={look.listCount}>{count}</p>
        <ul>
          {accounts.map((account) => (
            <li key={account.subject} className={look.accountRow}>
              <span className={look.rowName}>
                <Link to={consoleHref(basePath, { kind: "account", subject: account.subject })}>
                  {account.username}
                </Link>
              </span>
              <span className={look.rowState}>
                <AccountState account={account} />
              </span>
              <span className={look.rowSubject}>{account.subject}</span>
              <time className={look.rowWhen} dateTime={account.createdAt} title={account.createdAt}>
                {formatWhen(account.createdAt)}
              </time>
              <span className={look.rowAction}>
                <Link
                  className={look.btnAsLink}
                  to={consoleHref(basePath, { kind: "account", subject: account.subject })}
                >
                  Access and state
                </Link>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function AccountState({ account }: { account: AccountView }): React.JSX.Element {
  return account.disabled ? (
    <span className={look.state} data-state="disabled">
      Disabled
      {account.disabledAt === null ? "" : ` since ${formatWhen(account.disabledAt)}`}
    </span>
  ) : (
    <span className={look.state}>Active</span>
  );
}

function NewAccountForm({ onCreated }: { onCreated: () => void }): React.JSX.Element {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState<string | undefined>(undefined);
  const writer = useWriter();

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();

    if (password !== confirm) {
      setMismatch("The two passwords do not match.");
      return;
    }
    setMismatch(undefined);

    const created = await writer.run(
      () => consoleApi.createAccount({ username, password }),
      (account) => `Created ${account.username}. It holds no grants and can reach no app until one is issued.`,
    );

    setPassword("");
    setConfirm("");
    if (created) {
      setUsername("");
      onCreated();
    }
  }

  return (
    <section className={look.panel}>
      <h2>New account</h2>
      <p className={look.panelNote}>
        A username and a password. <strong>No email address.</strong> Ward collects one only on public
        self-registration, so an account created here has no reset link. If the password is forgotten, rotate it from
        the account&rsquo;s own page and tell the person out of band.
      </p>
      <p className={look.panelNote}>
        Creating an account grants nothing. To make this the owner account, create it and then issue one admin grant per
        app on its page; there is no wildcard.
      </p>

      {writer.error === undefined ? null : (
        <Alert tone="error" title={writer.errorTitle("Ward refused the account")} takeFocus>
          {writer.error}
        </Alert>
      )}

      <form
        className={look.form}
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <TextField
          label="Username"
          name="username"
          value={username}
          onChange={setUsername}
          autoComplete="off"
          spellCheck={false}
          opaque
          required
          disabled={writer.busy}
          hint="Ward folds case and Unicode form before comparing, so Alice and alice are the same account."
        />
        <TextField
          label="Password"
          name="new-password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          required
          disabled={writer.busy}
          hint="At least 8 characters. It is never shown again. Pass it on before you leave this page."
        />
        <TextField
          label="Password again"
          name="confirm-password"
          type="password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          required
          disabled={writer.busy}
          error={mismatch}
        />
        <div className={look.actions}>
          <button type="submit" className={look.btn} data-tone="primary" disabled={writer.busy}>
            {writer.busy ? "Creating…" : "Create account"}
          </button>
        </div>
      </form>
    </section>
  );
}
