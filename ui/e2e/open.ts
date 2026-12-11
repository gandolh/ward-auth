import type { Page } from "@playwright/test";

import { stubWard } from "./fixtures";
import type { Screen } from "./screens";

export async function open(page: Page, screen: Screen, theme?: "light" | "dark" | "system"): Promise<void> {
  if (theme !== undefined) {
    await page.addInitScript((value) => {
      localStorage.setItem("ward.theme", value);
    }, theme);
  }
  await stubWard(page, screen.stub);
  await page.goto(screen.path);
  await page.waitForLoadState("networkidle");
  await page.locator("h1").first().waitFor();
  await screen.act?.(page);
}
