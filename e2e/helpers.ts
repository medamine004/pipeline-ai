import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export const ACCOUNTS = { admin: "Nadia", manager: "Marcus Lindqvist", rep: "Sofia Reyes" } as const;

/** Fresh demo data, a clean session and the given colour scheme for every test. */
export async function fresh(page: Page, scheme: "light" | "dark" = "light") {
  // Reduced motion turns off fades, so axe never measures contrast halfway through an animation.
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
  await page.goto("./");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto("./#/");
}

export async function signIn(page: Page, who: keyof typeof ACCOUNTS) {
  await page.goto("./#/login");
  await page.getByRole("button", { name: new RegExp(`^Use the ${ACCOUNTS[who]}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

/** WCAG 2.1 A/AA checks with axe-core; returns a readable list so failures explain themselves. */
export async function expectAccessible(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const found = r.violations.map((v) => `${label}: ${v.id} (${v.impact}) ${v.help} -> ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(found, found.join("\n")).toEqual([]);
}

export async function expectNoHorizontalScroll(page: Page, label = "") {
  const { sw, cw, wide } = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > cw + 1)
      .slice(-4).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ").join(".")} right=${Math.round(e.getBoundingClientRect().right)}`);
    return { sw: document.documentElement.scrollWidth, cw, wide };
  });
  expect(sw, `${label}: page is wider than the screen (${cw}px): ${wide.join(", ")}`).toBeLessThanOrEqual(cw + 1);
}
