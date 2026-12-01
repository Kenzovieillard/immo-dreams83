import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { cleanupContactRecipe } from "./cleanup-contact-recipe";
import { checkContactPaginationUi } from "./check-contact-pagination-ui";
import type { Database } from "../src/types/supabase";

// Explicit opt-in, verified project identity, no .env loading and no production fallback.
const ref = process.env.CRM_E2E_PROJECT_REF;
assert.equal(process.env.CRM_E2E_ALLOW_MUTATIONS, "isolated-project");
assert.equal(ref, "ddflbwfxebiytkxhshel");
assert.notEqual(ref, readFileSync("supabase/.temp/project-ref", "utf8").trim());
const cli = process.env.CRM_E2E_SUPABASE_CLI_PATH!;
assert(cli);
function cliJson(args: string[]) {
  const result = spawnSync(cli, [...args, "--output", "json"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
  });
  assert.equal(
    result.status,
    0,
    `Supabase CLI ${args[0]} failed (output withheld)`,
  );
  return JSON.parse(result.stdout);
}
const projects = cliJson(["projects", "list"]) as Array<{
  id: string;
  name: string;
}>;
assert.equal(
  projects.find((project) => project.id === ref)?.name,
  "immo-dreams83-e2e-20260909143411",
);
const keys = cliJson(["projects", "api-keys", "--project-ref", ref]) as Array<{
  name: string;
  api_key: string;
}>;
const anonKey = keys.find((key) => key.name === "anon")?.api_key;
const serviceKey = keys.find((key) => key.name === "service_role")?.api_key;
assert(anonKey && serviceKey);
const url = `https://${ref}.supabase.co`;
const db = createClient<Database>(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const run = `CONTACT_E2E_${Date.now()}`;
const password = `Test!${crypto.randomUUID()}Aa9`;
const port = Number(process.env.CRM_E2E_PORT ?? 3057);
const base = `http://127.0.0.1:${port}`;
const users: string[] = [],
  contacts: string[] = [],
  checks: string[] = [];
const propertyIds: string[] = [],
  offerIds: string[] = [],
  projectIds: string[] = [],
  visitIds: string[] = [];
let server: ReturnType<typeof spawn> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const reportDir = join("work", "contacts-e2e", run);
mkdirSync(reportDir, { recursive: true });
const pass = (name: string) => {
  checks.push(name);
  console.log(`PASS ${name}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(
  path: string,
  method: string,
  body?: unknown,
  cookie = "",
  status = 200,
) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const payload = await response.json();
  assert.equal(
    response.status,
    status,
    `${method} ${path}: ${JSON.stringify(payload)}`,
  );
  return payload;
}
async function user(role: "ADMIN" | "AGENT" | "READ_ONLY") {
  const email = `${run.toLowerCase()}-${role.toLowerCase()}@example.test`;
  const created = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert.ifError(created.error);
  const id = created.data.user!.id;
  users.push(id);
  assert.ifError(
    (
      await db
        .from("profiles")
        .upsert({
          id,
          email,
          full_name: `${run} ${role}`,
          role,
          is_active: true,
        })
    ).error,
  );
  const response = await fetch(base + "/api/admin/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, `Login ${role}`);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
  assert(cookie.includes("immo_admin_access_token="));
  return { id, cookie };
}
async function createContact(
  cookie: string,
  suffix: string,
  assignedTo?: string,
  requestType = "Achat",
) {
  const result = await api(
    "/api/admin/leads",
    "POST",
    {
      firstName: run,
      lastName: suffix,
      phone: "0600000011",
      email: `${run.toLowerCase()}-${suffix}@example.test`,
      requestType,
      city: "Hyères",
      estimatedBudget: "450000",
      source: "AGENCY",
      assignedTo: assignedTo ?? "UNASSIGNED",
      message: `${run} projet`,
    },
    cookie,
  );
  contacts.push(result.contact.id);
  return result.contact.id as string;
}
async function main() {
  let failure: unknown;
  try {
    const marker = await fetch(
      `${url}/rest/v1/crm_e2e_environment?select=project_ref`,
      {
        headers: { apikey: serviceKey!, Authorization: `Bearer ${serviceKey}` },
      },
    );
    assert.equal(marker.status, 200, "Isolated database marker is required");
    assert.deepEqual(await marker.json(), [{ project_ref: ref }]);
    if (process.env.CRM_E2E_CLEANUP_RUN) {
      const previous = process.env.CRM_E2E_CLEANUP_RUN;
      await cleanupContactRecipe(db, previous);
      pass(
        "Nettoyage du contact isolé créé lors du précédent essai interrompu",
      );
    }
    server = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "--hostname",
        "127.0.0.1",
        "-p",
        String(port),
      ],
      {
        windowsHide: true,
        stdio: "pipe",
        env: {
          ...process.env,
          NEXT_PUBLIC_SUPABASE_URL: url,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
          SUPABASE_SERVICE_ROLE_KEY: serviceKey,
          ADMIN_BOOTSTRAP_EMAILS: "",
          NEXT_PUBLIC_SITE_URL: base,
          CRM_TRANSACTIONAL_COMMUNICATION_WEBHOOK_URL: "",
          CRM_TRANSACTIONAL_COMMUNICATION_WEBHOOK_TOKEN: "",
        },
      },
    );
    server.stdout?.on("data", () => undefined);
    server.stderr?.on("data", chunk => {
      const message = String(chunk);
      if (message.includes("Contact merge failed")) console.error(message.trim());
    });
    let ready = false;
    for (let i = 0; i < 90; i++) {
      try {
        if ((await fetch(base + "/admin/login")).status === 200) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(1000);
    }
    assert(ready, "Server did not start");
    const admin = await user("ADMIN"),
      agent = await user("AGENT"),
      reader = await user("READ_ONLY");
    const id = await createContact(admin.cookie, "principal", admin.id);
    const other = await createContact(admin.cookie, "second", agent.id);
    const disposable = await createContact(
      admin.cookie,
      "suppression",
      admin.id,
      "Autre",
    );
    pass("Création réelle de trois contacts");
    if (process.env.CRM_E2E_ONLY_MERGE === "1") {
      await api("/api/admin/leads", "PATCH", { table: "contacts", id, action: "merge-contacts", secondaryContactId: other }, admin.cookie);
      pass("Fusion atomique ciblée");
      return;
    }
    await api(`/api/admin/contacts/${id}`, "GET", undefined, "", 401);
    await api(`/api/admin/contacts/${id}`, "GET", undefined, agent.cookie, 403);
    await api(`/api/admin/contacts/${other}`, "GET", undefined, agent.cookie);
    const agentList = await api(
      "/api/admin/leads",
      "GET",
      undefined,
      agent.cookie,
    );
    assert(
      agentList.contacts.every(
        (row: { assigned_to: string }) => row.assigned_to === agent.id,
      ),
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      { table: "contacts", id, notes: "forbidden" },
      agent.cookie,
      403,
    );
    await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      { action: "log-activity", kind: "CALL", description: "forbidden" },
      reader.cookie,
      403,
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      { table: "contacts", id: other, assignedTo: admin.id },
      agent.cookie,
      403,
    );
    pass("Permissions API : anonyme, lecture seule et agent hors périmètre");
    await api(
      "/api/admin/leads",
      "PATCH",
      {
        table: "contacts",
        id,
        interestScore: 80,
        profession: "Architecte",
        estimatedBudget: 480000,
        qualificationStatus: "QUALIFIED",
        contactRole: "BUYER",
        activeProspect: true,
      },
      admin.cookie,
    );
    const task = await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      {
        action: "create-task",
        title: `${run} rappeler`,
        dueAt: new Date(Date.now() - 3600000).toISOString(),
        description: "Confirmer le projet",
        assignedTo: admin.id,
      },
      admin.cookie,
    );
    const stored = await db
      .from("tasks")
      .select("contact_id,status")
      .eq("id", task.id)
      .single();
    assert.ifError(stored.error);
    assert.equal(stored.data!.contact_id, id);
    await api(
      `/api/admin/contacts/${other}/actions`,
      "POST",
      { action: "complete-task", taskId: task.id, completed: true },
      admin.cookie,
      403,
    );
    await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      { action: "complete-task", taskId: task.id, completed: true },
      admin.cookie,
    );
    assert.equal(
      (await db.from("tasks").select("status").eq("id", task.id).single()).data
        ?.status,
      "COMPLETED",
    );
    await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      { action: "complete-task", taskId: task.id, completed: false },
      admin.cookie,
    );
    const activity = await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      {
        action: "log-activity",
        kind: "CALL",
        description: `${run} appel réel consigné pour recette`,
      },
      admin.cookie,
    );
    assert.equal(
      (await db.from("activities").select("id").eq("id", activity.id).single())
        .data?.id,
      activity.id,
    );
    assert(
      (
        await db
          .from("contacts")
          .select("last_contacted_at")
          .eq("id", id)
          .single()
      ).data?.last_contacted_at,
    );
    pass("Qualification, tâche créée/terminée/rouverte et échange persistés");
    await api(
      "/api/admin/leads",
      "DELETE",
      { id, confirmation: true },
      admin.cookie,
      409,
    );
    await api(
      "/api/admin/leads",
      "DELETE",
      { id: disposable, confirmation: true },
      admin.cookie,
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      { table: "contacts", id, archived: true },
      admin.cookie,
    );
    await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      { action: "log-activity", kind: "NOTE", description: "blocked archive" },
      admin.cookie,
      409,
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      { table: "contacts", id, archived: false },
      admin.cookie,
    );
    pass(
      "Suppression protégée, suppression sans dépendance, archivage/restauration",
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      {
        table: "contacts",
        id,
        qualificationStatus: "QUALIFIED",
        contactRole: "BUYER",
        activeProspect: true,
      },
      admin.cookie,
    );
    const prospect = await api(
      "/api/admin/pipeline",
      "POST",
      { action: "create-lead-from-contact", contactId: id },
      admin.cookie,
    );
    projectIds.push(prospect.leadId);
    await api(
      `/api/admin/contacts/${id}/actions`,
      "POST",
      {
        action: "update-project",
        projectId: prospect.leadId,
        budgetMin: 400000,
        budgetMax: 480000,
        financingApproved: true,
        city: "Hyères, Toulon",
        notes: "3 pièces, terrasse et stationnement",
      },
      admin.cookie,
    );
    await api(
      `/api/admin/contacts/${other}/actions`,
      "POST",
      {
        action: "update-project",
        projectId: prospect.leadId,
        budgetMin: null,
        budgetMax: null,
        financingApproved: false,
        city: "",
        notes: "",
      },
      admin.cookie,
      403,
    );
    const project = await db
      .from("leads")
      .select("budget_min,financing_approved")
      .eq("id", prospect.leadId)
      .single();
    assert.equal(project.data?.budget_min, 400000);
    assert.equal(project.data?.financing_approved, true);
    pass("Projet : budget, financement, critères et isolation entre contacts");
    const propertyId = crypto.randomUUID();
    propertyIds.push(propertyId);
    assert.ifError(
      (
        await db
          .from("properties")
          .insert({
            id: propertyId,
            reference: run,
            slug: run.toLowerCase(),
            title: `${run} appartement`,
            city: "Hyères",
            postal_code: "83400",
            price: 450000,
            surface: 80,
            type: "apartment",
            status: "available",
            publication_status: "DRAFT",
            created_by: admin.id,
          })
      ).error,
    );
    for (const contactId of [id, other]) {
      const visitId = crypto.randomUUID();
      visitIds.push(visitId);
      assert.ifError(
        (
          await db
            .from("appointments")
            .insert({
              id: visitId,
              contact_id: contactId,
              appointment_type: "VISIT",
              lead_id: contactId === id ? prospect.leadId : null,
              assigned_to: admin.id,
              property_id: propertyId,
              title: `${run} visite`,
              starts_at: new Date(Date.now() + 86400000).toISOString(),
              ends_at: new Date(Date.now() + 90000000).toISOString(),
            })
        ).error,
      );
    }
    const draftOffer = await api(
      "/api/admin/commercial/offres",
      "POST",
      {
        action: "create",
        submission: "draft",
        propertyId,
        buyerDossierId: prospect.leadId,
        buyerContactId: id,
        visitId: visitIds[0],
        responsibleUserId: admin.id,
        amount: 430000,
        offerDate: new Date().toISOString().slice(0, 10),
        validUntil: new Date(Date.now() + 14 * 86400000)
          .toISOString()
          .slice(0, 10),
        financingType: "CASH",
      },
      admin.cookie,
      201,
    );
    offerIds.push(draftOffer.result.offer_id);
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("CONTACT RECIPE ONLY");
    const form = new FormData();
    form.set("offerId", offerIds[0]);
    form.set(
      "file",
      new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }),
      `${run}.pdf`,
    );
    const upload = await fetch(base + "/api/admin/commercial/offres", {
      method: "POST",
      headers: { Cookie: admin.cookie },
      body: form,
    });
    const uploadBody = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(uploadBody));
    const linked = await api(
      `/api/admin/contacts/${id}`,
      "GET",
      undefined,
      admin.cookie,
    );
    assert(
      linked.data.properties.some(
        (row: { id: string }) => row.id === propertyId,
      ),
    );
    assert(
      linked.data.visits.some((row: { id: string }) => row.id === visitIds[0]),
    );
    assert(
      linked.data.documents.some(
        (row: { id: string }) => row.id === uploadBody.id,
      ),
    );
    const signed = await api(
      `/api/admin/commercial/offres?documentId=${uploadBody.id}`,
      "GET",
      undefined,
      admin.cookie,
    );
    assert.equal((await fetch(signed.url)).status, 200);
    pass(
      "Biens, visites et document PDF privé liés, téléchargement signé réel",
    );
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    await context.addCookies(
      admin.cookie.split("; ").map((value) => {
        const index = value.indexOf("=");
        return {
          name: value.slice(0, index),
          value: value.slice(index + 1),
          url: base,
        };
      }),
    );
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/admin?tab=contacts", { waitUntil: "domcontentloaded" });
    const surfaceName = run + " principal";
    await page.getByRole("textbox", { name: "Rechercher un contact", exact: true }).fill(surfaceName);
    const surfaceRow = page.getByRole("row").filter({ has: page.getByRole("button", { name: surfaceName, exact: true }) });
    const surfaceDetail = page.getByRole("heading", { name: surfaceName, exact: true, level: 2 });
    const rowCheckbox = surfaceRow.getByRole("checkbox");
    await rowCheckbox.check();
    assert(await rowCheckbox.isChecked());
    assert(!(await surfaceDetail.isVisible()));
    await rowCheckbox.uncheck();
    await surfaceRow.getByRole("cell").nth(3).click();
    await surfaceDetail.waitFor();
    await page.getByRole("button", { name: "Contacts", exact: true }).last().click();
    await page.getByRole("button", { name: "Vue Bento", exact: true }).click();
    const surfaceCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: surfaceName, exact: true, level: 3 }) });
    const cardCheckbox = surfaceCard.getByRole("checkbox");
    await cardCheckbox.check();
    assert(await cardCheckbox.isChecked());
    assert(!(await surfaceDetail.isVisible()));
    await cardCheckbox.uncheck();
    await surfaceCard.getByText(/^Activité ·/).click();
    await surfaceDetail.waitFor();
    await page.getByRole("button", { name: "Contacts", exact: true }).last().click();
    await surfaceCard.getByRole("button", { name: "Voir la fiche", exact: true }).press("Enter");
    await surfaceDetail.waitFor();
    pass("Clic sur les surfaces Liste et Bento, sélection distincte et ouverture au clavier");
    const paginationFixture = await db.from("contacts").select("*").eq("id", id).single();
    assert.ifError(paginationFixture.error);
    await checkContactPaginationUi(page, base, paginationFixture.data!, reportDir);
    pass("Pagination : 4 tailles, accès direct, filtres, cartes, bornes et 7 largeurs (lignes synthétiques navigateur uniquement)");
    await page.goto(`${base}/admin?tab=contacts&contact=${id}`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("heading", { name: `${run} principal`, exact: true })
      .waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await page
      .getByRole("button", { name: "Modifier la fiche", exact: true })
      .click();
    const editableName = page.getByRole("dialog").getByRole("textbox", { name: "Nom *", exact: true });
    await editableName.fill("Brouillon annulé");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Continuer la saisie", exact: true }).click();
    assert.equal(await editableName.inputValue(), "Brouillon annulé");
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    await page.getByRole("button", { name: "Abandonner", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Plus d'actions");
    await page
      .getByRole("heading", { name: `${run} principal`, exact: true })
      .waitFor();
    assert.equal(
      (await db.from("contacts").select("name").eq("id", id).single()).data
        ?.name,
      `${run} principal`,
    );
    pass("Annulation : aucun brouillon conservé ni enregistré");
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await page
      .getByRole("button", { name: "Modifier la fiche", exact: true })
      .click();
    await page.locator("#contact-profession").fill("Architecte confirmé");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Enregistrer les modifications", exact: true })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(
      (await db.from("contacts").select("profession").eq("id", id).single())
        .data?.profession,
      "Architecte confirmé",
    );
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await page
      .getByRole("button", { name: "Changer de responsable", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByLabel("Choisir le nouveau responsable")
      .selectOption(agent.id);
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    assert.equal(
      (await db.from("contacts").select("assigned_to").eq("id", id).single())
        .data?.assigned_to,
      admin.id,
    );
    pass(
      "Modification enregistrée et changement de responsable annulé par l’interface",
    );
    for (const tab of [
      "Aperçu",
      "Projet",
      "Activités",
      "Biens",
      "Visites",
      "Documents",
    ]) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await page.screenshot({
        path: join(reportDir, `${tab}.png`),
        fullPage: true,
      });
    }
    await page.getByRole("tab", { name: "Aperçu", exact: true }).click();
    await page
      .getByRole("button", { name: "Créer une tâche", exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog")
      .locator('input[name="title"]')
      .fill(`${run} tâche UI`);
    await page
      .getByRole("dialog")
      .locator('input[name="dueAt"]')
      .fill("2026-09-12T10:00");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Créer la tâche", exact: true })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByText(`${run} tâche UI`, { exact: true }).filter({ visible: true }).waitFor();
    pass("Six onglets et création de tâche par le navigateur");
    for (const width of [320, 375, 390, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `Débordement à ${width}px`,
      );
      await page.screenshot({
        path: join(reportDir, `contact-${width}.png`),
        fullPage: true,
      });
    }
    assert.deepEqual(errors, []);
    pass("Responsive 7 largeurs et absence d’erreur JavaScript");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/admin?tab=contacts`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("textbox", { name: "Rechercher un contact", exact: true })
      .fill("hyeres");
    await page.getByRole("button", { name: "Vue Bento", exact: true }).click();
    assert.match(await page.getByRole("combobox", { name: "Filtrer par rôle" }).innerText(), /Tous les rôles/);
    assert.match(await page.getByRole("combobox", { name: "Filtrer par vendeur" }).innerText(), /Tous les vendeurs/);
    await page
      .getByRole("heading", { name: `${run} principal`, exact: true })
      .waitFor();
    await page.screenshot({
      path: join(reportDir, "contacts-cartes.png"),
      fullPage: true,
    });
    await page
      .getByRole("textbox", { name: "Rechercher un contact", exact: true })
      .fill("aucune-correspondance-recette");
    await page.getByText("Aucun résultat", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Réinitialiser", exact: true })
      .click();
    await page
      .getByRole("heading", { name: `${run} principal`, exact: true })
      .waitFor();
    pass("Recherche accentuée, cartes et aucun résultat/réinitialisation");
    await page.getByRole("checkbox", { name: `Sélectionner ${run} principal`, exact: true }).check();
    await page.getByRole("checkbox", { name: `Sélectionner ${run} second`, exact: true }).check();
    await page.route("**/api/admin/leads", async route => {
      if (route.request().method() === "PATCH" && route.request().postDataJSON()?.id === other) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ success: false, message: "Indisponibilité simulée pour la recette" }) });
      } else await route.continue();
    });
    await page.getByRole("button", { name: "Archiver", exact: true }).click();
    await page.getByText(/1 action\(s\) réussie\(s\).*1 échec/).waitFor();
    assert(await page.getByRole("checkbox", { name: `Sélectionner ${run} second`, exact: true }).isChecked());
    assert.equal((await db.from("contacts").select("archived").eq("id", id).single()).data?.archived, true);
    assert.equal((await db.from("contacts").select("archived").eq("id", other).single()).data?.archived, false);
    await page.unroute("**/api/admin/leads");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exporter", exact: true }).last().click();
    const csvFile = await (await downloadPromise).path(); assert(csvFile);
    const csv = readFileSync(csvFile, "utf8"); assert(csv.includes(`${run} second`)); assert(!csv.includes(`${run} principal`));
    pass("Action groupée partiellement échouée : sélection préservée et export filtré exact");
    await api("/api/admin/leads", "PATCH", { table: "contacts", id, archived: false }, admin.cookie);
    await page.route("**/api/admin/leads", route => route.abort("failed"));
    await page.goto(`${base}/admin?tab=contacts`, { waitUntil: "domcontentloaded" });
    await page.getByText("Le CRM n'a pas pu être chargé", { exact: true }).waitFor();
    await page.unroute("**/api/admin/leads");
    await page.getByRole("button", { name: "Réessayer", exact: true }).click();
    await page.getByRole("textbox", { name: "Rechercher un contact", exact: true }).waitFor();
    await page.route(`**/api/admin/contacts/${id}`, async route => { await sleep(2000); await route.continue().catch(() => undefined); });
    await page.goto(`${base}/admin?tab=contacts&contact=${id}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Chargement des données liées…", { exact: true }).first().waitFor();
    await page.getByText(`${run} tâche UI`, { exact: true }).filter({ visible: true }).waitFor();
    await page.unroute(`**/api/admin/contacts/${id}`);
    pass("États chargement et erreur réseau récupérable");
    const readContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await readContext.addCookies(reader.cookie.split("; ").map(value => { const index = value.indexOf("="); return { name: value.slice(0, index), value: value.slice(index + 1), url: base }; }));
    const readPage = await readContext.newPage();
    await readPage.goto(`${base}/admin?tab=contacts&contact=${id}`, { waitUntil: "domcontentloaded" });
    await readPage.getByRole("heading", { name: `${run} principal`, exact: true }).waitFor();
    assert(await readPage.getByRole("button", { name: "Créer une tâche", exact: true }).first().isDisabled());
    await readContext.close(); pass("Lecture seule : actions d’écriture désactivées dans l’interface");
    await page.getByRole("tab", { name: "Projet", exact: true }).click();
    await page.getByRole("button", { name: "Modifier le projet", exact: true }).click();
    await page.getByRole("dialog").locator('input[name="max"]').fill("490000");
    await page.getByRole("button", { name: "Enregistrer le projet", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal((await db.from("leads").select("budget_max").eq("id", prospect.leadId).single()).data?.budget_max, 490000);
    await page.goto(`${base}/admin?tab=contacts`, { waitUntil: "domcontentloaded" });
    await page.setViewportSize({ width: 1440, height: 900 });
    const contactSearch = page.getByRole("textbox", { name: "Rechercher un contact" });
    await contactSearch.fill(run);
    await page.getByRole("button", { name: "Nouveau contact", exact: true }).click();
    const contactDialog = page.getByRole("dialog", { name: "Créer un nouveau contact" });
    await contactDialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), "contact-firstName");
    const closeForm = contactDialog.getByRole("button", { name: "Fermer le formulaire" });
    await closeForm.focus();
    await page.keyboard.press("Shift+Tab");
    assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /Enregistrer/);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Fermer le formulaire");
    for (const [width, height] of [[1920,1080],[1440,900],[1366,768],[1280,720],[1024,768],[768,1024],[390,844],[320,568],[720,450]]) {
      await page.setViewportSize({ width, height });
      const layout = await contactDialog.evaluate((element) => {
        const dialog = element.getBoundingClientRect();
        const body = element.querySelector<HTMLElement>("form > div")!;
        const footer = element.querySelector("footer")!.getBoundingClientRect();
        const [cancel, save] = [...element.querySelectorAll("footer button")].map((button) => button.getBoundingClientRect());
        return { width: dialog.width, height: dialog.height, bottom: footer.bottom, bodyHeight: body.clientHeight, overflow: body.scrollWidth > body.clientWidth, cancelWidth: cancel.width, saveWidth: save.width, actionsWidth: save.right - cancel.left };
      });
      const expectedWidth = width < 640 ? width : Math.min(width - 64, 1120);
      const expectedHeight = height < 601 && width >= 640 ? height - 32 : width < 640 ? height : Math.min(height - 64, 836);
      assert.equal(layout.width, expectedWidth, width + " px");
      assert.equal(layout.height, expectedHeight, height + " px");
      assert(layout.bottom <= height && layout.bodyHeight > 0 && !layout.overflow);
      if (width < 640) {
        assert.equal(layout.cancelWidth, layout.saveWidth);
        assert.equal(layout.actionsWidth, width - 32);
      }
      if (width === 1440 || width === 390) await contactDialog.screenshot({ path: join(reportDir, "modale-contact-" + width + ".png") });
    }
    for (const [width, height] of [[390, 250], [1024, 215]]) {
      await page.setViewportSize({ width, height });
      const available = await contactDialog.evaluate((element) => {
        const dialog = element.getBoundingClientRect();
        const body = element.querySelector<HTMLElement>("form > div")!;
        const style = window.getComputedStyle(body);
        const footer = element.querySelector("footer")!.getBoundingClientRect();
        return {
          footerVisible: footer.bottom <= dialog.bottom + 1,
          fieldSpace: body.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
        };
      });
      assert(available.footerVisible && available.fieldSpace >= 48, JSON.stringify({ width, height, ...available }));
    }
    await page.setViewportSize({ width: 1024, height: 768 });
    const keyboardViewport = await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperties(viewport, {
        height: { configurable: true, value: 300 },
        offsetTop: { configurable: true, value: 20 },
      });
      try {
        viewport.dispatchEvent(new Event("resize"));
        const dialog = document.querySelector("dialog[open]")!.getBoundingClientRect();
        return { top: dialog.top, bottom: dialog.bottom };
      } finally {
        Reflect.deleteProperty(viewport, "height");
        Reflect.deleteProperty(viewport, "offsetTop");
        viewport.dispatchEvent(new Event("resize"));
      }
    });
    assert.deepEqual(keyboardViewport, { top: 36, bottom: 304 });
    await page.setViewportSize({ width: 390, height: 250 });
    const pageScroll = await page.evaluate(() => window.scrollY);
    await contactDialog.getByRole("button", { name: "Projet", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector("dialog[open] form > div")?.scrollTop ?? 0) > 0);
    assert.equal(await page.evaluate(() => window.scrollY), pageScroll);
    await contactDialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await page.waitForFunction(() => {
      const active = document.activeElement;
      const body = document.querySelector("dialog[open] form > div")?.getBoundingClientRect();
      const field = active?.getBoundingClientRect();
      return active?.id === "contact-lastName" && body && field && field.top >= body.top && field.bottom <= body.bottom;
    });
    pass("Hauteur réduite sur ordinateur et mobile : actions visibles, clavier et raccourcis internes");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.mouse.click(10, 10);
    assert(await contactDialog.isVisible());
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === "contact-lastName");
    await page.locator("#contact-firstName").fill(run);
    await page.locator("#contact-lastName").fill("UI");
    await page.locator("#contact-email").fill("courriel-invalide");
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === "contact-email");
    await page.locator("#contact-email").clear();
    await page.locator("#contact-phone").fill("123");
    await page.locator("#contact-address-postal").fill("83000");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#contact-address-city")?.value === "Toulon");
    const slowLookupPath = "**/api/admin/properties/communes?codes=83160";
    let releaseLookup!: () => void;
    const lookupPaused = new Promise<void>((resolve) => { releaseLookup = resolve; });
    await page.route(slowLookupPath, async (route) => {
      await lookupPaused;
      await route.continue();
    });
    try {
      const requested = page.waitForRequest((request) => request.url().includes("codes=83160"));
      await page.locator("#contact-address-postal").fill("83160");
      await requested;
      await page.locator("#contact-address-city").fill("Commune saisie manuellement");
    } finally {
      releaseLookup();
    }
    await page.getByRole("button", { name: "Utiliser La Valette-du-Var", exact: true }).waitFor();
    assert.equal(await page.locator("#contact-address-city").inputValue(), "Commune saisie manuellement");
    await page.unroute(slowLookupPath);
    await page.locator("#contact-address-postal").fill("83000");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#contact-address-city")?.value === "Toulon");
    assert(await page.getByRole("checkbox", { name: "La résidence actuelle est à cette adresse" }).isChecked());
    assert.equal(await page.locator("#contact-currentResidence").count(), 0);
    await page.getByRole("checkbox", { name: "La résidence actuelle est à cette adresse" }).uncheck();
    await page.locator("#contact-currentResidence").fill("15 rue de la République, La Garde");
    await page.locator("#contact-search-postal").fill("83210");
    await page.locator('#contact-search-cities option[value="Solliès-Pont"]').waitFor({ state: "attached" });
    assert.equal(await page.locator("#contact-search-city").inputValue(), "");
    await page.locator("#contact-search-cities").selectOption("Solliès-Pont");
    assert.equal(await page.locator("#contact-search-city").inputValue(), "Solliès-Pont");
    await page.locator("#contact-minBudget").fill("300500.25");
    await page.locator("#contact-estimatedBudget").fill("250000");
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await page.getByText("Le budget minimal doit être inférieur ou égal au budget maximal.", { exact: true }).waitFor();
    await page.locator("#contact-estimatedBudget").fill("450500.25");
    await page.getByRole("checkbox", { name: "Achat en société" }).check();
    await page.locator("#contact-companyName").fill(`${run} SCI`);
    await page.locator("#contact-companySiren").fill("123 456 789");
    await page.locator("#contact-projectStage").selectOption("signing");
    await page.locator("#contact-projectState").selectOption("paused");
    assert.equal(await page.locator("#contact-projectStage option").count(), 9);
    assert.equal(await page.locator("#contact-projectTimeline option").count(), 9);
    assert.match((await contactDialog.locator("output").textContent()) ?? "", /30\s*\/ 100/);
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await page.getByText("Renseignez un numéro de téléphone valide.", { exact: true }).waitFor();
    assert.equal(await page.locator("#contact-phone").getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator("#contact-estimatedBudget").inputValue(), "450500.25");
    await page.locator("#contact-phone").fill("0600000012");
    await page.route("**/api/admin/leads", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({ status: 503, json: { message: "Enregistrement temporairement indisponible." } });
    });
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await page.getByRole("alert").getByText("Enregistrement temporairement indisponible.").waitFor();
    assert.equal(await page.locator("#contact-estimatedBudget").inputValue(), "450500.25");
    await page.unroute("**/api/admin/leads");
    await page.getByRole("button", { name: "Enregistrer le contact", exact: true }).click();
    await contactDialog.waitFor({ state: "hidden" });
    assert.equal(await contactSearch.inputValue(), run);
    await page.getByRole("button", { name: `${run} UI`, exact: true }).waitFor();
    pass("Modale de création : huit fenêtres et largeur réduite de moitié, focus, filtres, erreurs et nouvel essai");
    const uiContact = await db.from("contacts").select("id,address_city,resides_at_contact_address,current_residence,company_name,company_siren,estimated_budget,interest_score,message").eq("name", `${run} UI`).single();
    assert.ifError(uiContact.error);
    contacts.push(uiContact.data!.id);
    assert.equal(uiContact.data?.estimated_budget, 450500.25);
    assert.equal(uiContact.data?.interest_score, 30);
    assert.equal(uiContact.data?.message, "");
    assert.equal(uiContact.data?.address_city, "Toulon");
    assert.equal(uiContact.data?.resides_at_contact_address, false);
    assert.equal(uiContact.data?.current_residence, "15 rue de la République, La Garde");
    assert.equal(uiContact.data?.company_name, `${run} SCI`);
    assert.equal(uiContact.data?.company_siren, "123456789");
    const search = await db.from("buyer_searches").select("postal_code,min_budget,max_budget,cities").eq("contact_id", uiContact.data!.id).single();
    assert.ifError(search.error);
    assert.deepEqual(search.data, { postal_code: "83210", min_budget: 300500.25, max_budget: 450500.25, cities: ["Solliès-Pont"] });
    await page.goto(`${base}/admin?tab=contacts&contact=${uiContact.data!.id}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: `${run} UI`, exact: true }).waitFor();
    await page.getByText("30%", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Ajuster le score d’intérêt", exact: true }).click();
    const scoreDialog = page.getByRole("dialog", { name: "Ajuster le score d’intérêt" });
    await scoreDialog.locator("#interest-update-projectState").selectOption("active");
    await scoreDialog.locator("#interest-update-projectBlocker").selectOption("funding_declined");
    await scoreDialog.getByRole("button", { name: "Recalculer le score", exact: true }).click();
    await scoreDialog.waitFor({ state: "hidden" });
    await page.getByText("35%", { exact: true }).waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("35%", { exact: true }).waitFor();
    await page.getByRole("tab", { name: "Projet", exact: true }).click();
    await page.getByText(`${run} SCI`, { exact: true }).waitFor();
    await page.getByText("Budget minimal", { exact: true }).waitFor();
    pass("Critères partiels, pénalité à la création et score recalculé après rechargement");
    const updated = await api("/api/admin/leads", "PATCH", {
      id: uiContact.data!.id, table: "contacts", message: "Critères immobiliers validés avec le client",
    }, admin.cookie);
    assert.equal(updated.lead.interest_score, 40);
    assert.equal(updated.lead.interest_score_basis.penalties.blocker, -20);
    const readScore = async () => {
      const result = await db.from("contacts").select("interest_score,updated_at").eq("id", uiContact.data!.id).single();
      assert.ifError(result.error);
      return result.data;
    };
    const beforeLeave = await readScore();
    await page.goto(`${base}/admin?tab=contacts`, { waitUntil: "domcontentloaded" });
    await page.goto(`${base}/admin?tab=contacts&contact=${uiContact.data!.id}`, { waitUntil: "domcontentloaded" });
    await page.getByText("40%", { exact: true }).waitFor();
    assert.deepEqual(await readScore(), beforeLeave);
    pass("Recalcul automatique avec pénalité après mise à jour et fiche inchangée après sortie sans modification");
    const searchWithChoices = await db.from("buyer_searches").update({ cities: ["Solliès-Pont", "Hyères"] })
      .eq("contact_id", uiContact.data!.id).select("id").single();
    assert.ifError(searchWithChoices.error);
    await page.setViewportSize({ width: 390, height: 844 });
    const formPath = "**/api/admin/contacts/" + uiContact.data!.id + "?form=1";
    await page.route(formPath, async (route) => {
      await new Promise(resolve => setTimeout(resolve, 500));
      await route.fulfill({ status: 503, json: { message: "Chargement temporairement indisponible." } });
    });
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await page.getByRole("button", { name: "Modifier la fiche", exact: true }).click();
    await page.getByText("Chargement de la fiche…", { exact: true }).waitFor();
    await page.getByText("Chargement temporairement indisponible.", { exact: true }).waitFor();
    await page.unroute(formPath);
    await page.getByRole("button", { name: "Réessayer", exact: true }).click();
    const editDialog = page.getByRole("dialog", { name: "Modifier la fiche de " + run + " UI" });
    await editDialog.waitFor();
    assert.equal(await editDialog.locator("#contact-firstName").inputValue(), run);
    assert.equal(await editDialog.locator("#contact-lastName").inputValue(), "UI");
    assert.equal(await editDialog.locator("#contact-minBudget").inputValue(), "300500.25");
    assert.equal(await editDialog.locator("#contact-companyName").inputValue(), run + " SCI");
    assert.equal(await editDialog.locator("#contact-address-city").inputValue(), "Toulon");
    await editDialog.locator("#contact-address-postal").fill("83400");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#contact-address-city")?.value === "Hyères", undefined, { timeout: 5000 });
    await editDialog.getByRole("button", { name: "Projet", exact: true }).click();
    await editDialog.locator("#contact-search-postal").fill("83130");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#contact-search-city")?.value === "La Garde");
    await editDialog.locator("#contact-search-postal").fill("83210");
    await editDialog.locator("#contact-search-cities").selectOption("La Farlède");
    await editDialog.locator("#contact-minBudget").fill("320000");
    await page.setViewportSize({ width: 390, height: 430 });
    await page.waitForFunction(() => {
      const field = document.activeElement;
      const body = document.querySelector("dialog[open] form > div");
      if (field?.id !== "contact-minBudget" || !body) return false;
      const active = field.getBoundingClientRect();
      const area = body.getBoundingClientRect();
      return active.top >= area.top && active.bottom <= area.bottom;
    });
    await editDialog.locator("#contact-projectState").selectOption("paused");
    await editDialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await editDialog.waitFor({ state: "hidden" });
    const persistedSearch = await db.from("buyer_searches").select("id,min_budget,max_budget,cities,postal_code").eq("id", searchWithChoices.data!.id).single();
    assert.ifError(persistedSearch.error);
    assert.deepEqual(persistedSearch.data, { id: searchWithChoices.data!.id, min_budget: 320000, max_budget: 450500.25, cities: ["La Farlède", "Hyères"], postal_code: "83210" });
    const persistedAddress = await db.from("contacts").select("postal_code,address_city").eq("id", uiContact.data!.id).single();
    assert.ifError(persistedAddress.error);
    assert.deepEqual(persistedAddress.data, { postal_code: "83400", address_city: "Hyères" });
    assert.equal((await readScore())?.interest_score, 15);
    await page.setViewportSize({ width: 1440, height: 900 });
    pass("Modale de modification mobile : chargement, nouvel essai, zone réduite, sauvegarde et conservation des communes");
    pass("Codes postaux Contacts : commune unique, choix multiple, édition, sauvegarde et saisie manuelle préservée");
    const normalized = await db
      .from("contacts")
      .select("normalized_email,normalized_phone")
      .eq("id", id)
      .single();
    assert.equal(normalized.data?.normalized_phone, "0600000011");
    assert(normalized.data?.normalized_email);
    await api(
      "/api/admin/leads",
      "PATCH",
      {
        table: "contacts",
        id,
        action: "ignore-duplicate",
        secondaryContactId: other,
      },
      admin.cookie,
    );
    assert.equal(
      (
        await db
          .from("contacts")
          .select("dedupe_status")
          .eq("id", other)
          .single()
      ).data?.dedupe_status,
      "IGNORED",
    );
    await api(
      "/api/admin/leads",
      "PATCH",
      {
        table: "contacts",
        id,
        action: "merge-contacts",
        secondaryContactId: other,
      },
      admin.cookie,
    );
    assert.equal(
      (
        await db
          .from("contacts")
          .select("archived,canonical_contact_id")
          .eq("id", other)
          .single()
      ).data?.canonical_contact_id,
      id,
    );
    assert.equal(
      (
        await db
          .from("appointments")
          .select("contact_id")
          .eq("id", visitIds[1])
          .single()
      ).data?.contact_id,
      id,
    );
    pass(
      "Détection normalisée, conservation des doublons et fusion avec transfert des visites",
    );
    await api("/api/admin/leads", "PATCH", { table: "contacts", id: other, archived: false }, admin.cookie, 409);
    pass("Une fiche fusionnée ne peut pas être restaurée comme doublon actif");

    const archiveId = await createContact(admin.cookie, "archivage-suggere", admin.id, "Autre");
    const actionsPath = `/api/admin/contacts/${archiveId}/actions`;
    const readSuggestion = async () => {
      const payload = await api("/api/admin/leads", "GET", undefined, admin.cookie);
      return (payload.contacts as { id: string; archive_suggestion?: string }[]).find((contact) => contact.id === archiveId)?.archive_suggestion;
    };
    await api(actionsPath, "POST", { action: "log-activity", kind: "CALL", description: "Premier appel", outcome: "NO_REPLY" }, admin.cookie);
    assert.equal(await readSuggestion(), undefined);
    await api(actionsPath, "POST", { action: "log-activity", kind: "EMAIL", description: "Deuxième relance", outcome: "NO_REPLY" }, admin.cookie);
    assert.equal(await readSuggestion(), "NO_REPLY");
    await api(actionsPath, "POST", { action: "log-activity", kind: "CALL", description: "Réponse du client", outcome: "REPLIED" }, admin.cookie);
    assert.equal(await readSuggestion(), undefined);
    await api("/api/admin/leads", "PATCH", { id: archiveId, table: "contacts", status: "LOST" }, admin.cookie);
    assert.equal(await readSuggestion(), "CLOSED_PROJECT");
    const activeDossier = await db.from("leads").insert({ contact_id: archiveId, assigned_to: admin.id, title: run + " dossier actif" }).select("id").single();
    assert.ifError(activeDossier.error);
    projectIds.push(activeDossier.data!.id);
    assert.equal(await readSuggestion(), undefined);
    assert.ifError((await db.from("leads").update({ archived: true }).eq("id", activeDossier.data!.id)).error);
    const archiveTask = await api(actionsPath, "POST", {
      action: "create-task", title: "Vérifier une demande", dueAt: new Date(Date.now() + 3600000).toISOString(), assignedTo: admin.id,
    }, admin.cookie);
    assert.equal(await readSuggestion(), undefined);
    await api("/api/admin/leads", "PATCH", { id: archiveId, table: "contacts", archiveSuggestionConfirmed: true }, admin.cookie, 409);
    await api(actionsPath, "POST", { action: "complete-task", taskId: archiveTask.id, completed: true }, admin.cookie);
    assert.equal(await readSuggestion(), "CLOSED_PROJECT");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/admin?tab=contacts`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /^Archivage à examiner/ }).click();
    await page.getByRole("button", { name: `${run} archivage-suggere`, exact: true }).click();
    await page.getByText("Projet déclaré clos.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Examiner l’archivage" }).click();
    await page.getByRole("dialog", { name: "Confirmer l’archivage suggéré" }).getByRole("button", { name: "Confirmer l’archivage", exact: true }).click();
    await page.getByRole("dialog", { name: "Confirmer l’archivage suggéré" }).waitFor({ state: "hidden" });
    assert.equal((await db.from("contacts").select("archived").eq("id", archiveId).single()).data?.archived, true);
    assert.equal((await db.from("audit_logs").select("id").eq("entity_id", archiveId).eq("action", "contact.archive.suggestion.confirmed").single()).error, null);
    pass("Suggestion après deux relances, réponse reçue, blocage par dossier ou tâche et confirmation tracée");

    const statistics = await api("/api/admin/statistics?view=contacts", "GET", undefined, admin.cookie);
    const metrics = statistics.report.metrics as { label: string; value: number | null }[];
    const completeness = metrics.find((metric) => metric.label === "Complétude moyenne des fiches")?.value;
    assert(completeness != null && completeness >= 0 && completeness <= 100);
    assert(metrics.some((metric) => metric.label === "Score d’intérêt moyen"));
    await api(`/api/admin/statistics?view=contacts&advisor=${admin.id}`, "GET", undefined, agent.cookie, 403);
    const portfolio = await api("/api/admin/statistics?view=contacts", "GET", undefined, agent.cookie);
    assert.equal(portfolio.report.selectedAdvisor, agent.id);
    const ownActive = await db.from("contacts").select("id", { count: "exact", head: true }).eq("assigned_to", agent.id).eq("archived", false);
    assert.ifError(ownActive.error);
    const rows = portfolio.report.blocks.find((block: { title: string }) => block.title === "Prospects · situation actuelle").rows;
    assert.equal(rows[0].cells[1], ownActive.count);
    assert(rows[0].href.includes(`owner=${agent.id}`));
    await page.goto(`${base}/admin?tab=statistics&report=contacts`, { waitUntil: "domcontentloaded" });
    await page.getByText("Prospects · situation actuelle", { exact: true }).waitFor();
    await page.getByText("Complétude moyenne des fiches", { exact: true }).first().waitFor();
    await page.getByRole("link", { name: "Archivés", exact: true }).click();
    await page.waitForURL(/file=archived/);
    await page.getByRole("button", { name: /Archivés/, pressed: true }).waitFor();
    await page.getByRole("button", { name: `${run} archivage-suggere`, exact: true }).waitFor();
    pass("Statistiques des prospects, périmètre conseiller et navigation vers la file Contacts");

    const missingPath = "/api/admin/contacts/completeness?champ=budget";
    const missing = await api(missingPath, "GET", undefined, agent.cookie);
    const missingRows = portfolio.report.blocks.find((block: { title: string }) => block.title === "Informations manquantes").rows;
    assert.equal(missing.ids.length, missingRows.find((row: { cells: unknown[] }) => row.cells[0] === "Budget").cells[1]);
    assert(!missing.ids.includes(archiveId));
    await api("/api/admin/contacts/completeness?champ=inconnu", "GET", undefined, agent.cookie, 400);
    await page.goto(`${base}/admin?tab=statistics&report=contacts`, { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Budget", exact: true }).click();
    await page.waitForURL(/missing=budget/);
    const missingFilter = page.getByLabel("Champ manquant");
    await missingFilter.waitFor();
    assert.equal(await missingFilter.inputValue(), "budget");
    await page.getByRole("button", { name: /^À relancer/ }).click();
    assert.equal(await missingFilter.inputValue(), "budget");
    pass("Champ manquant depuis les statistiques, cohérence API et combinaison avec la file de relance");
  } catch (error) {
    failure = error;
    console.error(error instanceof Error ? error.message : "Recette échouée");
  } finally {
    await browser?.close();
    server?.kill();
    const untracked = await db
      .from("contacts")
      .select("id")
      .like("name", `${run} %`);
    assert.ifError(untracked.error);
    for (const row of untracked.data ?? [])
      if (!contacts.includes(row.id)) contacts.push(row.id);
    if (contacts.length) {
      const relatedProjects = await db
        .from("leads")
        .select("id")
        .in("contact_id", contacts);
      assert.ifError(relatedProjects.error);
      for (const row of relatedProjects.data ?? [])
        if (!projectIds.includes(row.id)) projectIds.push(row.id);
      if (offerIds.length) {
        const docs = await db
          .from("offer_documents")
          .select("storage_bucket,storage_path")
          .in("offer_id", offerIds);
        assert.ifError(docs.error);
        for (const doc of docs.data ?? [])
          assert.ifError(
            (
              await db.storage
                .from(doc.storage_bucket)
                .remove([doc.storage_path])
            ).error,
          );
        assert.ifError(
          (await db.from("offer_documents").delete().in("offer_id", offerIds))
            .error,
        );
        assert.ifError(
          (
            await db
              .from("offer_status_history")
              .delete()
              .in("offer_id", offerIds)
          ).error,
        );
        assert.ifError(
          (await db.from("offers").delete().in("id", offerIds)).error,
        );
      }
      if (visitIds.length)
        assert.ifError(
          (await db.from("appointments").delete().in("id", visitIds)).error,
        );
      if (projectIds.length)
        assert.ifError(
          (await db.from("tasks").delete().in("lead_id", projectIds)).error,
        );
      assert.ifError(
        (await db.from("tasks").delete().in("contact_id", contacts)).error,
      );
      assert.ifError(
        (
          await db
            .from("activities")
            .delete()
            .in("entity_id", [
              ...contacts,
              ...projectIds,
              ...offerIds,
              ...visitIds,
              ...propertyIds,
            ])
        ).error,
      );
      assert.ifError(
        (
          await db
            .from("audit_logs")
            .delete()
            .in("entity_id", [
              ...contacts,
              ...projectIds,
              ...offerIds,
              ...visitIds,
              ...propertyIds,
            ])
        ).error,
      );
      assert.ifError(
        (
          await db
            .from("lead_merge_logs")
            .delete()
            .in("primary_contact_id", contacts)
        ).error,
      );
      if (projectIds.length)
        assert.ifError(
          (await db.from("leads").delete().in("id", projectIds)).error,
        );
      if (propertyIds.length)
        assert.ifError(
          (await db.from("properties").delete().in("id", propertyIds)).error,
        );
      assert.ifError(
        (await db.from("contacts").delete().in("id", contacts)).error,
      );
      assert.equal(
        (
          await db
            .from("contacts")
            .select("id", { count: "exact", head: true })
            .in("id", contacts)
        ).count,
        0,
      );
    }
    for (const id of users) {
      assert.ifError(
        (await db.from("audit_logs").delete().eq("actor_id", id)).error,
      );
      assert.ifError((await db.from("profiles").delete().eq("id", id)).error);
      assert.ifError((await db.auth.admin.deleteUser(id)).error);
    }
    pass("Nettoyage ciblé des seules données temporaires de cette recette");
    writeFileSync(
      join(reportDir, "report.json"),
      JSON.stringify(
        {
          run,
          projectRef: ref,
          checks,
          success: !failure,
          failure: failure instanceof Error ? failure.message : null,
        },
        null,
        2,
      ),
    );
  }
  if (failure) process.exitCode = 1;
}
void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
