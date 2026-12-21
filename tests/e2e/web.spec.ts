import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const total = (page: Page) => page.getByTestId("selection-total").filter({ visible: true }).first();

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
});

test("keyboard-only selection updates the total", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab"); // skip link
  let found = false;
  for (let i = 0; i < 60 && !found; i++) {
    await page.keyboard.press("Tab");
    found = (await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Add 7-Zip";
  }
  expect(found).toBe(true);
  await page.keyboard.press("Enter");
  await expect(total(page)).toContainText("1 app");
  await expect(page.getByRole("button", { name: "Remove 7-Zip" }).first()).toBeVisible();
});

test("filters and search keep the basket, and it survives a reload", async ({ page }) => {
  await page.goto("/apps");
  await page.getByRole("button", { name: "Add 7-Zip" }).click();
  await expect(total(page)).toContainText("1 app");
  await page.getByRole("button", { name: /^Media/ }).click();
  await expect(page.getByRole("button", { name: /Add VLC/ })).toBeVisible();
  await page.getByRole("searchbox").fill("vlc");
  await expect(page.getByTestId("app-tile")).toHaveCount(1);
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: "All apps" }).click();
  await expect(total(page)).toContainText("1 app");
  await page.reload();
  await expect(total(page)).toContainText("1 app");
});

test("search matches aliases and publishers", async ({ page }) => {
  await page.goto("/apps");
  await page.getByRole("searchbox").fill("archive");
  await expect(page.getByRole("link", { name: "7-Zip" })).toBeVisible();
  await page.getByRole("searchbox").fill("VideoLAN");
  await expect(page.getByRole("link", { name: /VLC/ })).toBeVisible();
});

test("empty basket disables plan creation", async ({ page }) => {
  await page.goto("/setup");
  await expect(page.getByTestId("create-plan")).toBeDisabled();
  await page.goto("/apps/7-zip");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/setup");
  await expect(page.getByTestId("create-plan")).toBeEnabled();
  await page.getByRole("button", { name: "Remove 7-Zip" }).click();
  await expect(page.getByTestId("create-plan")).toBeDisabled();
});

test("plan handoff shows a code; an expired link offers a fresh start", async ({ page }) => {
  await page.clock.install();
  await page.goto("/apps/7-zip");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/setup");
  await page.getByTestId("create-plan").click();
  const code = await page.getByTestId("handoff-code").innerText();
  expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  await expect(page.getByRole("link", { name: "Download .ddplan" })).toBeVisible();
  await page.clock.fastForward("31:00");
  await expect(page.getByTestId("handoff-expired")).toBeVisible();
  await page.getByRole("button", { name: "Start fresh" }).click();
  await page.clock.setSystemTime(Date.now()); // back to real time so the new 30-min window is live
  await page.getByTestId("create-plan").click();
  await expect(page.getByTestId("handoff-code")).not.toHaveText(code);
});

test("pack merge requires an explicit choice", async ({ page }) => {
  await page.goto("/apps/vlc");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/packs/creator");
  await page.getByRole("button", { name: "Use this pack" }).click();
  const dialog = page.getByTestId("conflict-dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible(); // blocks until a choice is made
  await dialog.getByRole("button", { name: "Merge" }).click();
  await expect(total(page)).toContainText("2 apps"); // VLC deduplicated, 7-Zip added (other pack apps are candidates)
});

test("dark mode applies", async ({ page }) => {
  await page.goto("/");
  const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.getByTestId("theme-toggle").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(before);
});

test("private pages are noindex and robots disallows them", async ({ page, request }) => {
  await page.goto("/setup");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const robots = await (await request.get("/robots.txt")).text();
  for (const p of ["/setup", "/admin", "/p/", "/account", "/tech", "/approve/", "/org"]) expect(robots).toContain(`Disallow: ${p}`);
});

for (const path of ["/", "/apps", "/apps/7-zip", "/packs/essentials", "/setup", "/help", "/trust", "/admin", "/account", "/tech", "/org"]) {
  test(`axe: no serious or critical violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}

test("account: save the selection as a collection and get a plan code", async ({ page }) => {
  await page.goto("/apps/7-zip");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/account");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Email").fill(`e2e-${Date.now()}@t.local`);
  await page.getByLabel(/Password/).fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Collection name").fill("E2E PC");
  await page.getByTestId("save-collection").click();
  const card = page.getByTestId("collection").filter({ hasText: "E2E PC" });
  await card.getByRole("button", { name: "Open" }).click();
  await card.getByTestId("collection-plan").click();
  await expect(card.getByTestId("collection-code")).toHaveText(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
});

test("technician: customer approves via the link, technician gets a code", async ({ page }) => {
  await page.goto("/apps/7-zip");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/account");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Email").fill(`tech-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@t.local`);
  await page.getByLabel(/Password/).fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Signed in as")).toBeVisible();
  await page.goto("/tech");
  await page.getByLabel("Business name").fill("Fix-It Computers");
  await page.getByRole("button", { name: "Save profile" }).click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.getByText("Business profile (shown to customers and on reports)").click(); // the form folds away once saved
  await page.getByTestId("logo-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect(page.getByTestId("logo-preview")).toBeVisible();
  await page.getByLabel("Customer name").fill("Sara");
  await page.getByTestId("create-job").click();
  const link = await page.getByTestId("approval-link").innerText();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Fix-It Computers" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Fix-It Computers logo" })).toBeVisible();
  await page.getByLabel(/Your name/).fill("Sara A.");
  await page.getByTestId("approve").click();
  await expect(page.getByTestId("approve-status")).toContainText("You approved");
  await page.goto("/tech");
  await page.getByTestId("job").first().getByTestId("job-plan").click();
  await expect(page.getByTestId("job-code")).toHaveText(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
});

test("fleet: create an org, enrollment token, draft and self-approve a policy", async ({ page }) => {
  await page.goto("/apps/7-zip");
  await page.getByRole("button", { name: "Add to selection" }).click();
  await page.goto("/account");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Email").fill(`fleet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@t.local`);
  await page.getByLabel(/Password/).fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Signed in as")).toBeVisible();
  await page.goto("/org");
  await page.getByLabel("New organisation name").fill("Acme Fleet");
  await page.getByTestId("create-org").click();
  await page.getByTestId("new-token").click();
  await expect(page.getByTestId("enroll-cmd")).toContainText("ddotshub-engine enroll --token");
  await page.getByTestId("draft-policy").click();
  await page.getByTestId("approve-policy").click();
  await expect(page.getByTestId("rollout-stage")).toContainText("pilot");
  await expect(page.getByTestId("billing")).toHaveCount(0); // launch is free: no plans or pricing shown
});

test("account email: confirm the address, then reset a forgotten password", async ({ page }) => {
  const email = `mail-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@t.local`;
  const link = async (kind: "verify" | "reset") => {
    const box = await (await page.request.get(`/v1/account/dev-outbox?to=${encodeURIComponent(email)}`)).json();
    const m = box.map((e: { text: string }) => e.text.match(new RegExp(`/account/${kind}\\?t=[\\w-]+`))).find(Boolean);
    expect(m).toBeTruthy();
    return m[0] as string;
  };
  await page.goto("/account");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("verify-banner")).toBeVisible();
  await page.goto(await link("verify"));
  await page.getByTestId("verify-btn").click();
  await expect(page.getByTestId("verify-done")).toBeVisible();
  await page.goto("/account");
  await expect(page.getByText("Signed in as")).toBeVisible();
  await expect(page.getByTestId("verify-banner")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByTestId("forgot-info")).toContainText("If an account uses this email");
  await page.goto(await link("reset"));
  await page.getByLabel("New password (at least 12 characters)").fill("a new strong passphrase");
  await page.getByLabel("Repeat new password").fill("a new strong passphrase");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByTestId("reset-done")).toBeVisible();
  await page.goto("/account");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill("a new strong passphrase");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Signed in as")).toBeVisible();
});
