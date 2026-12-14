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
