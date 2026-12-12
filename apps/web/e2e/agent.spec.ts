import { expect, test, type Page } from "@playwright/test";
import { storageStatePath } from "./fixtures";

/**
 * The assistant workspace.
 *
 * These tests never send a prompt: the model provider has no real key in this
 * environment, and a sent turn creates a durable conversation. They cover what
 * is reachable without a turn - the hero composer, the suggestion grid, the
 * saved-conversation list, the conversation deep link and the sponsored admin.
 *
 * Share links are covered by share.spec.ts and are not duplicated here.
 */

const HOME_HEADING = "What would you like to verify today?";
const COMPOSER_LABEL = "Ask Pharmeazor";

async function expectHome(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: HOME_HEADING })).toBeVisible({
    timeout: 30_000,
  });
}

test.describe("subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("the workspace renders an enabled composer that gates the send button", async ({ page }) => {
    await page.goto("/agent");
    await expectHome(page);

    const composer = page.getByLabel(COMPOSER_LABEL);
    const send = page.getByRole("button", { name: "Send" });

    await expect(composer).toBeVisible();
    await expect(composer).toBeEnabled();
    // Empty input: nothing to send.
    await expect(send).toBeDisabled();

    // Type only: submitting would start a model turn.
    await composer.click();
    await composer.pressSequentially("Dose maximale du paracétamol");
    await expect(composer).toHaveValue("Dose maximale du paracétamol");
    await expect(send).toBeEnabled();

    await composer.clear();
    await expect(composer).toHaveValue("");
    await expect(send).toBeDisabled();

    // The empty conversation offers starting points as well.
    await expect(page.getByRole("button", { name: /Interactions/ })).toBeVisible();
  });

  test("a suggestion drafts its question into the composer", async ({ page }) => {
    await page.goto("/agent");
    await expectHome(page);

    await page.getByRole("button", { name: /Interactions/ }).click();

    // Drafting only fills the field; it does not send.
    await expect(page.getByLabel(COMPOSER_LABEL)).toHaveValue(
      "Can I combine two drugs, and what is the level?",
    );
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  test("an unknown conversation id redirects to the assistant home", async ({ page }) => {
    await page.goto("/agent?c=does-not-exist");

    await expect(page).toHaveURL((url) => url.pathname === "/agent" && !url.searchParams.has("c"));
    await expectHome(page);
  });

  /**
   * `?q=` is not a composer pre-fill: the route hands the question to
   * use-agent-conversation, which sends it on mount and rewrites the address
   * back to /agent. A whitespace-only question walks that same path and stops
   * inside send() before any provider request, so the observable contract (no
   * draft is left behind, the address is cleared) can be asserted without a
   * model call or a new conversation.
   */
  test("a q deep link is consumed instead of drafted into the composer", async ({ page }) => {
    await page.goto("/agent?q=%20%20");

    await expect(page).toHaveURL((url) => url.pathname === "/agent" && !url.searchParams.has("q"));
    await expect(page.getByLabel(COMPOSER_LABEL)).toHaveValue("");
  });

  // A real question in `?q=` is auto-sent by the hook, which would start a
  // model turn and create a conversation - both forbidden in this suite. The
  // behavior is verified by reading use-agent-conversation.ts instead.
  test.skip("a real q deep link is submitted on mount, not pre-filled", async ({ page }) => {
    await page.goto("/agent?q=paracetamol");
    await expect(page.getByLabel(COMPOSER_LABEL)).toHaveValue("");
  });

  test("the history surface lists saved conversations or its empty state", async ({ page }) => {
    await page.goto("/agent");
    await expectHome(page);

    const savedConversations = page.getByRole("navigation").getByRole("link");
    const historyButton = page.getByRole("button", { name: "Conversation history" });

    // The workspace streams in, and its saved list can arrive after the hero,
    // replacing the rail's history trigger. Retry the branch as a whole: a
    // trigger that disappears mid-click means the list won the race.
    await expect(async () => {
      if ((await savedConversations.count()) > 0) {
        // Opening an entry resumes a durable Eve session, which can continue a
        // pending turn, so the link is asserted without being followed.
        await expect(savedConversations.first()).toBeVisible();
        await expect(savedConversations.first()).toHaveAttribute("href", /^\/agent\?c=/);
        return;
      }
      // A previous retry may already have opened the sheet; the trigger then
      // sits behind the overlay and clicking it again times out.
      const historyPanel = page.getByRole("heading", { name: "Recent conversations" });
      if (!(await historyPanel.isVisible())) {
        await historyButton.click({ timeout: 2_000 });
      }
      await expect(historyPanel).toBeVisible();
      await expect(page.getByText("No conversations yet")).toBeVisible();
      await expect(page.getByText("Ask a question and it will appear here.")).toBeVisible();
    }).toPass({ timeout: 45_000 });
  });
});

test.describe("admin", () => {
  test.use({ storageState: storageStatePath("admin") });

  test("the sponsored admin can open the assistant workspace", async ({ page }) => {
    await page.goto("/agent");
    await expectHome(page);
    await expect(page.getByLabel(COMPOSER_LABEL)).toBeEnabled();
  });
});
