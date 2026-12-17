import { expect, test, type Browser } from "@playwright/test";
import { apiCall, signIn } from "./helpers";

/** Ada, editor of a new space with the page "VPN". */
async function vpnPage(browser: Browser) {
  const ada = await signIn(browser, "ada");
  await expect(ada.getByRole("link", { name: "Open the administration" })).toBeVisible();
  await apiCall(ada, "PUT", "/modules/handbook", { enabled: true });
  const space = `drafts-${Date.now().toString(36)}`;
  const me = await apiCall<{ id: string }>(ada, "GET", "/me");
  await apiCall(ada, "POST", "/handbook/spaces", { slug: space, name: "Drafts", ownerIds: [me.id] });
  const page = await apiCall<{ id: string; path: string }>(ada, "POST", `/handbook/spaces/${space}/pages`, {
    markdown: "---\ntitle: VPN\n---\n\nConnect first.\n",
  });
  return { ada, space, page };
}

/*
 * Unsaved text in the page editor stays as the person's draft: also when
 * they leave right after typing and come back to the editor in the same
 * tab. Until they restore or discard it, nothing they type replaces it.
 */

test("the page editor keeps unsaved text as a draft", async ({ browser }) => {
  const { ada, space, page } = await vpnPage(browser);

  await ada.goto(`/handbook/${space}/${page.path}`);
  await ada.getByRole("link", { name: "Edit", exact: true }).click();
  const text = ada.getByRole("textbox", { name: "Page text" });
  await expect(text).toHaveAttribute("contenteditable", "true");
  await text.click();
  await ada.keyboard.press("ControlOrMeta+End");
  await ada.keyboard.type(" Then sign in.");

  // Leaving before the autosave: the text still becomes the draft.
  await ada.getByRole("link", { name: "Back to the page" }).click();
  await ada.getByRole("alertdialog").getByRole("button", { name: "Leave" }).click();
  await ada.getByRole("link", { name: "Continue editing" }).click();

  // Back in the editor (same tab): the draft is offered, and the text can't change until a choice.
  await expect(ada.getByText("You have unsaved changes")).toBeVisible();
  await expect(text).toHaveAttribute("contenteditable", "false");
  await ada.getByRole("button", { name: "Restore them" }).click();
  await expect(text).toContainText("Connect first. Then sign in.");
  await expect(text).toHaveAttribute("contenteditable", "true");
});

/*
 * Opened for a change set that does not change the page (yet), e.g. from a
 * link, the editor starts from the page, also when this tab read it before.
 */
test("the editor of a change set starts from the page it doesn't change yet", async ({ browser }) => {
  const { ada, space, page } = await vpnPage(browser);
  const changeSet = await apiCall<{ number: number }>(ada, "POST", "/handbook/change-sets", {
    space,
    title: "VPN steps",
  });

  await ada.goto(`/handbook/${space}/${page.path}`);
  await ada.getByRole("link", { name: "Edit", exact: true }).click();
  const text = ada.getByRole("textbox", { name: "Page text" });
  await expect(text).toHaveAttribute("contenteditable", "true");
  // Within the app, as a link would.
  await ada.evaluate((url) => {
    window.history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, `/handbook/pages/${page.id}/edit?changeSet=${changeSet.number}`);
  await expect(ada.getByText("VPN steps")).toBeVisible();
  await expect(text).toContainText("Connect first.");
});

test("publishing waits for an autosave and removes the draft exactly once", async ({ browser }) => {
  const { ada, space, page } = await vpnPage(browser);
  const url = `/api/v1/handbook/pages/${page.id}`;
  const writes: string[] = [];
  const release = Promise.withResolvers<void>();
  await ada.route(`**${url}/draft`, async (route) => {
    const method = route.request().method();
    if (method === "PUT") {
      writes.push("draft");
      await release.promise;
    }
    if (method === "DELETE") writes.push("delete");
    await route.continue();
  });
  await ada.route(`**${url}`, async (route) => {
    if (route.request().method() === "PUT") writes.push("page");
    await route.continue();
  });
  await ada.goto(`/handbook/${space}/${page.path}`);
  await ada.getByRole("link", { name: "Edit", exact: true }).click();
  const text = ada.getByRole("textbox", { name: "Page text" });
  await expect(text).toHaveAttribute("contenteditable", "true");
  await text.click();
  await ada.keyboard.press("ControlOrMeta+End");
  await ada.keyboard.type(" Then sign in.");
  try {
    await expect.poll(() => writes, { timeout: 10_000 }).toEqual(["draft"]);
    await ada.keyboard.press("ControlOrMeta+s");
    await expect(text).toHaveAttribute("contenteditable", "false");
    expect(writes).toEqual(["draft"]);
  } finally {
    release.resolve();
  }
  await expect(ada.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
  expect(writes).toEqual(["draft", "page"]);
  expect((await ada.request.get(`${url}/draft`)).status()).toBe(404);
});

test("a size rejection keeps the text visible and explains both draft and page failures", async ({
  browser,
}) => {
  const { ada, space, page } = await vpnPage(browser);
  const url = `/api/v1/handbook/pages/${page.id}`;
  await ada.route(
    (request) => request.pathname === url || request.pathname === `${url}/draft`,
    (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 413 }) : route.continue()),
  );
  await ada.goto(`/handbook/${space}/${page.path}`);
  await ada.getByRole("link", { name: "Edit", exact: true }).click();
  const text = ada.getByRole("textbox", { name: "Page text" });
  await expect(text).toHaveAttribute("contenteditable", "true");
  await text.click();
  await ada.keyboard.press("ControlOrMeta+End");
  await ada.keyboard.type(" Then sign in.");
  await expect(ada.getByText(/The draft couldn't be saved.*512 KiB/)).toBeVisible({ timeout: 10_000 });
  await ada.keyboard.press("ControlOrMeta+s");
  await expect(ada.getByText(/The page couldn't be saved.*512 KiB/)).toBeVisible();
  await expect(text).toHaveAttribute("contenteditable", "true");
  await expect(text).toContainText("Connect first. Then sign in.");
  await expect(ada.getByRole("button", { name: "Copy my text" })).toBeVisible();
});
