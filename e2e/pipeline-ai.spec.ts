import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalScroll, fresh, signIn } from "./helpers.ts";

test.describe("Pipeline AI", () => {
  test("landing and sign-in pages pass accessibility checks in both themes", async ({ page }) => {
    for (const scheme of ["light", "dark"] as const) {
      await fresh(page, scheme);
      await expect(page.getByRole("heading", { level: 1, name: /Know which deals will close/ })).toBeVisible();
      await expect(page.getByText("Illustration")).toBeVisible();
      await expectAccessible(page, `landing ${scheme}`);
      await expectNoHorizontalScroll(page, "landing");
      await page.goto("./#/login");
      await expect(page.getByRole("button", { name: /^Use the Marcus Lindqvist/ })).toBeVisible();
      await expectAccessible(page, `login ${scheme}`);
    }
  });

  for (const scheme of ["light", "dark"] as const) test(`every screen passes accessibility checks and fits the screen (${scheme})`, async ({ page }) => {
    test.setTimeout(150_000); // 23 screens, each scanned by axe
    await fresh(page, scheme);
    await signIn(page, "admin");
    const pages: [string, RegExp][] = [
      ["/home", /^Good/], ["/pipeline", /^Pipeline$/], ["/deals", /^Deals$/], ["/leads", /^Leads$/], ["/companies", /^Companies$/],
      ["/contacts", /^Contacts$/], ["/tasks", /^Tasks$/], ["/emails", /^E-mail$/], ["/automation", /^Automation$/], ["/assistant", /^AI assistant$/],
      ["/reports", /^Reports$/], ["/ai-usage", /^AI usage/], ["/settings/profile", /^Settings/], ["/settings/team", /^Settings/],
      ["/settings/pipelines", /^Settings/], ["/settings/scoring", /^Settings/], ["/settings/company", /^Settings/], ["/audit", /^Audit log$/],
    ];
    for (const [path, heading] of pages) {
      await page.goto(`./#${path}`);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await expect(page.locator("main .state.loading")).toHaveCount(0);
      await expectAccessible(page, `${path} ${scheme}`);
      await expectNoHorizontalScroll(page, path);
    }
    // Detail pages and a dialog.
    for (const [list, prefix] of [["/deals", "#/deals/"], ["/leads", "#/leads/"], ["/companies", "#/companies/"], ["/contacts", "#/contacts/"]] as const) {
      await page.goto(`./#${list}`);
      const href = await page.locator(`main a[href^="${prefix}"]`).first().getAttribute("href");
      await page.goto(`./${href}`);
      await expect(page.locator("main h1")).toBeVisible();
      await expect(page.locator("main .state.loading")).toHaveCount(0);
      await expectAccessible(page, `${href} ${scheme}`);
      await expectNoHorizontalScroll(page, href ?? "");
    }
    await page.goto("./#/pipeline");
    await page.getByRole("button", { name: "New deal" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page, `deal dialog ${scheme}`);
  });

  test("a deal dragged to another stage moves and is recorded on the deal", async ({ page, isMobile }) => {
    test.skip(isMobile, "Dragging is a pointer feature; phones use the Move menu, covered in the UI tests.");
    await fresh(page);
    await signIn(page, "manager");
    await page.goto("./#/pipeline");
    const from = page.locator(".board-col", { has: page.getByRole("heading", { name: "Qualification" }) });
    const to = page.locator(".board-col", { has: page.getByRole("heading", { name: "Proposal" }) });
    const card = from.locator(".deal-card").first();
    const name = (await card.locator(".deal-card-link b").first().textContent())?.trim() ?? "";
    expect(name).not.toBe("");
    await card.dragTo(to);
    await expect(page.getByText("Moved to Proposal")).toBeVisible();
    await expect(to.getByText(name, { exact: true })).toBeVisible();
    await to.getByRole("link", { name: new RegExp(name) }).first().click();
    await expect(page.getByRole("heading", { level: 2, name: "Stage history" })).toBeVisible();
    const history = page.locator("section", { has: page.getByRole("heading", { level: 2, name: "Stage history" }) }).locator("li");
    await expect(history.first()).toContainText("Proposal");
    await expect(history.nth(1)).toContainText("Qualification");
  });

  test("one company never sees another's records, even through search", async ({ page }) => {
    await fresh(page);
    await page.goto("./#/login");
    await page.getByRole("button", { name: /^Use the Owen/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: /^Good/ })).toBeVisible();
    const search = page.getByRole("combobox", { name: /Search/ });
    await search.fill("Copperleaf");
    await expect(page.getByText("No matches.")).toBeVisible();
    await page.goto("./#/deals");
    await expect(page.locator("main")).not.toContainText("Copperleaf");
  });

  test("the demo keeps working after a reload and says AI and e-mail are not connected", async ({ page }) => {
    await fresh(page);
    await signIn(page, "manager");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: /^Good/ })).toBeVisible();
    await expect(page.getByText(/AI needs an OpenAI key on a server/)).toBeVisible();
    await page.goto("./#/assistant");
    await expect(page.getByText(/AI is not connected in this demo/)).toBeVisible();
  });
});
