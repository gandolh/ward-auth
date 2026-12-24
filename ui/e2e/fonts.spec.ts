import { expect, test } from "@playwright/test";

import { stubWard } from "./fixtures";

test("the letters ș, ț and ă bring Ward's second font file, and a page without them doesn't", async ({ page }) => {
  const answered: number[] = [];
  let asked = 0;
  page.on("request", (request) => {
    if (request.url().includes("latin-ext")) asked += 1;
  });
  page.on("response", (response) => {
    if (response.url().includes("latin-ext")) answered.push(response.status());
  });

  await stubWard(page, {});
  await page.goto("/login");
  await page.getByLabel("Username").waitFor();
  await page.waitForLoadState("networkidle");
  expect(asked).toBe(0);

  await page.getByLabel("Username").fill("Ștefan");
  await expect.poll(() => answered).toEqual([200]);
  await page.evaluate(() => document.fonts.ready);
  expect(asked).toBe(1);
});
