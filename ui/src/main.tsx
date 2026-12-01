import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { App } from "./app.js";
import { startTheme } from "./theme.js";

startTheme();

const root = document.getElementById("root");
if (root === null) throw new Error("Ward UI: #root is missing from index.html");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
