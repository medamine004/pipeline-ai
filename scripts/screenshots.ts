// Captures the README and social-preview screenshots from the demo build (fictional data).
// Usage: npm run build && npx vite preview --port 4173 & node scripts/screenshots.ts
import { chromium } from "@playwright/test";

const base = process.env.BASE_URL ?? "http://localhost:4173/";
const shots: { name: string; path: string; width: number; height: number; scheme: "light" | "dark"; mobile?: boolean; full?: boolean }[] = [
  { name: "dashboard", path: "/home", width: 1440, height: 900, scheme: "light" },
  { name: "pipeline", path: "/pipeline", width: 1440, height: 900, scheme: "light" },
  { name: "deal", path: "DEAL", width: 1440, height: 900, scheme: "light" },
  { name: "reports", path: "/reports", width: 1440, height: 900, scheme: "dark" },
  { name: "automation", path: "/automation", width: 1440, height: 900, scheme: "light" },
  { name: "ai-usage", path: "/ai-usage", width: 1440, height: 900, scheme: "dark" },
  { name: "mobile-dashboard", path: "/home", width: 390, height: 844, scheme: "light", mobile: true },
];

const browser = await chromium.launch(process.env.CI ? {} : { channel: "msedge" });
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.mobile ? 2 : 1, isMobile: !!s.mobile, hasTouch: !!s.mobile, colorScheme: s.scheme, reducedMotion: "reduce", timezoneId: "Africa/Tunis" });
  const page = await ctx.newPage();
  await page.goto(base + "#/login");
  await page.getByRole("button", { name: /^Use the Nadia Haddad/ }).click();
  await page.getByRole("heading", { level: 1, name: /^Good/ }).waitFor();
  let path = s.path;
  if (path === "DEAL") {
    await page.goto(base + "#/deals");
    path = ((await page.locator('main a[href^="#/deals/"]').first().getAttribute("href")) ?? "#/deals").slice(1);
  }
  await page.goto(base + "#" + path);
  await page.locator("main h1").waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `docs/screenshots/${s.name}.png` });
  if (s.name === "dashboard") await page.screenshot({ path: "public/screenshots/dashboard.png" });
  await ctx.close();
}
await browser.close();
console.log(`Saved ${shots.length} screenshots.`);
