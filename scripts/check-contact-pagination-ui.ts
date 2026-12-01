import assert from "node:assert/strict";
import { join } from "node:path";
import type { Page } from "@playwright/test";

// Browser-only synthetic rows, never written to any database. Called by the guarded isolated runner.
export async function checkContactPaginationUi(page: Page, base: string, fixture: Record<string, unknown>, reportDir: string) {
  const contacts = Array.from({ length: 125 }, (_, index) => ({
    ...fixture, id: crypto.randomUUID(), name: `Recette pagination ${String(index + 1).padStart(3, "0")}`,
    email: `pagination-${index + 1}@example.test`, phone: "0600000000", city: index < 23 ? "Hyères" : "Toulon",
    archived: false, qualification_status: "TO_REVIEW", active_prospect: false, pipeline_lead_id: null,
  }));
  const longName = "Recette pagination Madeleine Anne-Marie de la Plaine et des Terrasses Provençales";
  Object.assign(contacts[0], { name: longName, email: "madeleine-anne-marie.de-la-plaine-et-des-terrasses-provencales@example.test" });
  Object.assign(contacts[1], { email: "", phone: "06 11 22 33 44" });
  Object.assign(contacts[2], { email: "", phone: "" });
  await page.route("**/api/admin/leads", route => route.request().method() === "GET"
    ? route.fulfill({ json: { success: true, contacts, estimations: [], activities: [] } })
    : route.continue());
  try {
    await page.goto(`${base}/admin?tab=contacts`, { waitUntil: "domcontentloaded" });
    const nav = page.getByRole("navigation", { name: "Pagination des contacts" });
    await nav.waitFor({ timeout: 60000 });
    const size = nav.getByLabel("Contacts par page"), jump = nav.getByLabel("Aller à la page");
    const rows = page.locator("table tbody tr");
    await page.getByRole("columnheader", { name: "Projet / budget", exact: true }).waitFor();
    assert.equal(await page.getByRole("columnheader").count(), 7);
    await page.getByRole("button", { name: longName, exact: true }).waitFor();
    assert.match(await page.getByRole("link", { name: /^Écrire à Recette pagination Madeleine/ }).getAttribute("href") ?? "", /^mailto:/);
    assert.equal(await page.getByRole("link", { name: /^Appeler Recette pagination 002/ }).getAttribute("href"), "tel:0611223344");
    const missing = rows.filter({ hasText: "Recette pagination 003" });
    await missing.getByText("Non renseigné", { exact: true }).waitFor();
    assert.equal(await missing.getByRole("link").count(), 0);
    assert(await page.getByRole("button", { name: "Carte · Bientôt", exact: true }).isDisabled());
    assert.equal(await rows.count(), 20);
    await page.screenshot({ path: join(reportDir, "contacts-liste-1440.png") });
    await page.setViewportSize({ width: 1280, height: 900 });
    const directoryCards = page.getByRole("article").filter({ has: page.getByRole("heading", { name: /^Recette pagination/ }) });
    await directoryCards.first().waitFor();
    const firstCards = await directoryCards.evaluateAll(cards => cards.slice(0, 3).map(card => {
      const { x, y, width } = card.getBoundingClientRect();
      return { x, y, width };
    }));
    assert(firstCards.every(card => card.y === firstCards[0].y && card.width >= 280));
    assert(firstCards[0].x < firstCards[1].x && firstCards[1].x < firstCards[2].x);
    await page.screenshot({ path: join(reportDir, "contacts-bento-1280.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await rows.first().waitFor();
    for (const amount of [10, 50, 100, 20]) {
      await size.selectOption(String(amount));
      assert.equal(await rows.count(), amount);
      assert.equal(await jump.inputValue(), "1");
    }
    await jump.selectOption("7");
    assert.equal(await rows.count(), 5);
    assert.equal(await nav.getByRole("button", { name: "Suivant", exact: true }).isDisabled(), true);
    await nav.getByRole("button", { name: "Précédent", exact: true }).click();
    assert.equal(await jump.inputValue(), "6");
    await nav.getByRole("button", { name: "Page 1", exact: true }).click();
    assert.equal(await rows.count(), 20);
    await jump.selectOption("6");
    await page.getByRole("textbox", { name: "Rechercher un contact", exact: true }).fill("hyeres");
    assert.equal(await jump.inputValue(), "1");
    assert.match(await nav.innerText(), /23 contacts/);
    await jump.selectOption("2");
    assert.equal(await rows.count(), 3);
    await size.selectOption("50");
    assert.equal(await rows.count(), 23);
    assert.equal(await jump.inputValue(), "1");
    await page.getByRole("textbox", { name: "Rechercher un contact", exact: true }).fill("Aucun résultat pagination");
    await page.getByText("Aucun résultat", { exact: true }).waitFor();
    assert.equal(await nav.count(), 0);
    await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
    assert.equal(await size.inputValue(), "50");
    await size.selectOption("10");
    await page.getByRole("button", { name: "Vue Bento", exact: true }).click();
    assert.equal(await page.getByRole("heading", { name: /^Recette pagination/ }).count(), 10);
    await jump.selectOption("13");
    assert.equal(await page.getByRole("heading", { name: /^Recette pagination/ }).count(), 5);
    const cardSelection = directoryCards.first().getByRole("checkbox");
    const selectedName = await cardSelection.getAttribute("aria-label");
    assert(selectedName);
    await cardSelection.check();
    await page.getByRole("button", { name: "Vue liste", exact: true }).click();
    assert.equal(await jump.inputValue(), "13");
    assert(await page.getByRole("checkbox", { name: selectedName, exact: true }).isChecked());
    await page.getByRole("checkbox", { name: selectedName, exact: true }).uncheck();
    await page.getByRole("button", { name: "Vue Bento", exact: true }).click();
    for (const width of [320, 375, 390, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await nav.scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Horizontal overflow ${width}`);
      await nav.screenshot({ path: join(reportDir, `pagination-${width}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await nav.getByRole("button", { name: /^Options de pagination/ }).click();
    assert.equal(await nav.getByRole("combobox", { name: "Aller à la page" }).inputValue(), "13");
    const mobileBounds = await nav.boundingBox();
    assert(mobileBounds && Math.abs(mobileBounds.y + mobileBounds.height - (844 - 72)) <= 1);
    await nav.getByRole("button", { name: /^Options de pagination/ }).click();
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    await page.getByRole("combobox", { name: "Filtrer par rôle" }).waitFor();
    await page.getByRole("combobox", { name: "Champ manquant" }).waitFor();
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    const menu = page.getByRole("dialog", { name: "Menu du CRM" });
    await menu.getByRole("link", { name: "Statistiques", exact: true }).waitFor();
    await menu.getByRole("button", { name: "Dédoublonnage", exact: true }).click();
    await menu.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Doublons potentiels", exact: true, pressed: true }).waitFor();
    await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
    await page.getByRole("button", { name: "Filtres", exact: true }).click();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: join(reportDir, "contacts-bento-390.png") });
    await page.getByRole("button", { name: "Créer un contact", exact: true }).click();
    const create = page.getByRole("dialog", { name: "Créer un nouveau contact" });
    await create.getByRole("button", { name: "Fermer le formulaire", exact: true }).click();
  } finally {
    await page.unroute("**/api/admin/leads");
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
}
