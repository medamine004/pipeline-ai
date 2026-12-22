// @vitest-environment jsdom
// The interface driven like a user, against the real core running in demo mode (no mocks of the API).
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });

async function start(hash: string, account?: RegExp) {
  localStorage.clear();
  sessionStorage.clear();
  vi.resetModules();
  window.location.hash = hash;
  const { App } = await import("./App.tsx");
  const user = userEvent.setup();
  render(<App />);
  if (account) {
    await user.click(await screen.findByRole("button", { name: account }));
    await screen.findByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), / }, { timeout: 10_000 });
  }
  return user;
}

async function go(hash: string) {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => cleanup());

describe("Pipeline AI interface (demo mode)", () => {
  it("signs in with a demo account and shows the manager's dashboard with real figures", async () => {
    await start("/login", /Use the Marcus Lindqvist account/);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Marcus");
    expect(screen.getByText("Won this quarter")).toBeInTheDocument();
    expect(screen.getByText(/Demo with fictional companies and people/)).toBeInTheDocument();
    // The forecast chart can be read as a table.
    expect(screen.getByRole("group", { name: /forecast/i })).toBeInTheDocument();
  });

  it("asks why when a deal is moved to Lost on the board, then records it", async () => {
    const user = await start("/login", /Use the Marcus Lindqvist account/);
    await go("/pipeline");
    const moveButtons = await screen.findAllByRole("button", { name: /^Move / });
    const dealName = moveButtons[0]!.getAttribute("aria-label")!.replace(/^Move /, "");
    await user.click(moveButtons[0]!);
    await user.click(screen.getByRole("menuitem", { name: /Mark lost/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(`Why was ${dealName} lost?`);
    await user.click(within(dialog).getByRole("radio", { name: "Chose a competitor" }));
    await user.click(within(dialog).getByRole("button", { name: "Mark lost" }));
    expect(await screen.findByText(`${dealName} marked lost`)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: `Move ${dealName}` })).not.toBeInTheDocument());
  });

  it("says plainly that AI is not connected in the demo instead of imitating it", async () => {
    await start("/login", /Use the Marcus Lindqvist account/);
    await go("/deals");
    const link = (await screen.findAllByRole("link")).find((a) => a.getAttribute("href")?.startsWith("#/deals/"));
    expect(link).toBeTruthy();
    await go(link!.getAttribute("href")!.slice(1));
    expect(await screen.findByText(/AI is not connected in this demo/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Log activity" })).toBeInTheDocument();
  });

  it("converts a lead into a contact, company and deal", async () => {
    const user = await start("/login", /Use the Marcus Lindqvist account/);
    await go("/leads");
    await screen.findByRole("heading", { level: 1, name: "Leads" });
    const hrefs = [...new Set(screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "").filter((h) => /^#\/leads\/./.test(h)))];
    let converted = false;
    for (const href of hrefs.slice(0, 8)) {
      await go(href.slice(1));
      await screen.findByRole("heading", { level: 2, name: /Score/ });
      const convert = screen.queryByRole("button", { name: "Convert" });
      if (!convert) continue;
      await user.click(convert);
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Convert" }));
      await waitFor(() => expect(window.location.hash).toMatch(/^#\/(deals|contacts)\//));
      converted = true;
      break;
    }
    expect(converted).toBe(true);
  });

  it("never claims an e-mail was sent when no mail server is configured", async () => {
    const user = await start("/login", /Use the Marcus Lindqvist account/);
    await go("/emails");
    await user.click(await screen.findByRole("button", { name: "Send" }));
    expect(await screen.findByText(/Not sent: no mail server is configured/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Not sent/ }));
    expect(screen.getByRole("tab", { name: /^Not sent/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findAllByText(/Not sent/)).not.toHaveLength(0);
  });

  it("keeps a sales rep out of administrator pages", async () => {
    await start("/login", /Use the Sofia Reyes account/);
    expect(screen.queryByRole("link", { name: "Audit log" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Reports" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings & team" })).toBeInTheDocument();
    await go("/audit");
    expect(await screen.findByText(/needs the Administrator role/)).toBeInTheDocument();
  });

  it("shows a field error when a sign-in fails", async () => {
    const user = await start("/login");
    await user.type(await screen.findByLabelText("E-mail"), "marcus@helio.example");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findAllByText(/incorrect|invalid/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Won this quarter")).not.toBeInTheDocument();
  });
});
