import { expect, storageStatePath, test } from "./fixtures";

/**
 * Attachment staging and conversation history on the assistant screen.
 *
 * The file is staged and removed without submitting: a real send would call
 * the model provider. History is opened and inspected; picking an entry is
 * covered by the unit tests for the per-conversation store.
 */
test.describe("assistant as subscriber", () => {
  test.use({ storageState: storageStatePath("subscriber") });

  test("offers attachments and history from the header, and stages a picked file", async ({
    page,
  }) => {
    await page.goto("/agent");

    await expect(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Conversation history" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New question" })).toBeVisible();

    const send = page.getByRole("button", { name: "Send" });
    await expect(send).toBeDisabled();

    // Stage a small text file through the system picker (a file input on web).
    const fileChooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach files" }).click();
    const chooser = await fileChooser;
    await chooser.setFiles({
      name: "leaflet.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Paracetamol maximum dose."),
    });
    await expect(page.getByText("leaflet.txt")).toBeVisible();
    // An attachment-only message is submittable, like the web composer.
    await expect(send).toBeEnabled();

    await page.getByRole("button", { name: "Remove leaflet.txt" }).click();
    await expect(page.getByText("leaflet.txt")).toHaveCount(0);
    await expect(send).toBeDisabled();
  });

  test("opens the history dialog with its empty state and a new-question action", async ({
    page,
  }) => {
    await page.goto("/agent");

    await page.getByRole("button", { name: "Conversation history" }).click();
    await expect(page.getByText("Recent conversations")).toBeVisible();
    // Scope to the dialog: the header also carries a "New question" button.
    await expect(
      page
        .getByRole("dialog", { name: "Recent conversations" })
        .getByRole("button", { name: "New question" }),
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByText("Recent conversations")).toHaveCount(0);
  });
});
