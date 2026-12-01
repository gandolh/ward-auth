import { lazy, Suspense } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";

import { link, prose } from "./components/looks.js";
import { Threshold } from "./components/Threshold.js";
import { WARD_BASENAME } from "./lib/next.js";
import { Account } from "./pages/Account.js";
import { Login } from "./pages/Login.js";
import { Register } from "./pages/Register.js";
import { Verify } from "./pages/Verify.js";

const ConsoleRoutes = lazy(() => import("./pages/console/routes.js").then((m) => ({ default: m.ConsoleRoutes })));

export function App(): React.JSX.Element {
  return (
    <BrowserRouter basename={WARD_BASENAME}>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify" element={<Verify />} />
        <Route path="/account" element={<Account />} />
        <Route
          path="/console/*"
          element={
            <div data-ward-surface="console">
              <Suspense fallback={<ConsoleLoading />}>
                <ConsoleRoutes />
              </Suspense>
            </div>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}

function ConsoleLoading(): React.JSX.Element {
  return (
    <p className="max-w-[38ch] px-6 py-8 text-sm text-ward-text-muted" role="status">
      Loading the console…
    </p>
  );
}

function NotFound(): React.JSX.Element {
  return (
    <Threshold
      heading="Nothing here"
      lede="That address isn't one of Ward's pages. If you were on your way somewhere, sign in and you'll be sent on."
    >
      <p className={prose}>
        <Link className={link} to="/login">
          Sign in
        </Link>
      </p>
    </Threshold>
  );
}
