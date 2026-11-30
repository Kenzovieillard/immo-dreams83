import assert from "node:assert/strict";
import { test } from "node:test";
import { projectStages, projectTimelines, validateContactCreationDetails } from "../src/lib/contact-creation";
import { contactSourceFromLabel, contactSourceLabel, projectTypeLabel } from "../src/lib/crm";
import {
  contactActionSchema,
  contactNeedsFollowUp,
  contactPermissions,
  contactsCsv,
  findContactDuplicate,
  getContactQueue,
  normalizeContactSearch,
} from "../src/lib/contact-rules";
import type { AdminCrmLead, PipelineTask } from "../src/types/crm";

const id = "3f660da3-bc56-49c9-b727-458612de11c2";

test("les codes CRM s’affichent en français et les sources personnalisées sont conservées", () => {
  assert.equal(contactSourceLabel("AGENCY"), "Agence");
  assert.equal(contactSourceLabel("LESTY_GED_CONTACT"), "Import Lesty");
  assert.equal(contactSourceFromLabel("Réseaux sociaux"), "SOCIAL");
  assert.equal(contactSourceFromLabel(contactSourceLabel("Portes ouvertes")), "Portes ouvertes");
  assert.equal(projectTypeLabel("BUYER"), "Achat");
  assert.equal(projectTypeLabel("mixed"), "Achat et vente");
});

test("un projet vide ou partiel reçoit un score sans bloquer la création", () => {
  const errors = {};
  assert.equal(validateContactCreationDetails({}, "Achat", "", null, errors).interestScore, 0);
  assert.equal(validateContactCreationDetails({ projectStage: "ready" }, "Achat", "", null, errors).interestScore, 25);
  const partial = validateContactCreationDetails({ minRooms: "4" }, "Achat", "Hyères", 450500.25, errors);
  assert.equal(partial.interestScore, 30);
  assert.equal(partial.interestBasis.points.stage, 0);
  assert.equal(partial.interestBasis.points.rooms, 5);
  assert.deepEqual(errors, {});
});

test("le barème atteint 100 pour un achat, un terrain ou une vente", () => {
  assert.equal(projectStages.length, 8);
  assert.equal(projectTimelines.length, 8);
  const mature = { projectStage: "signing", projectTimeline: "under_2_weeks", message: "Projet défini avec le client." };
  const purchase = validateContactCreationDetails({
    ...mature, propertyType: "house", minSurface: "95", minRooms: "4",
  }, "Achat", "Hyères", 450500.25, {});
  const land = validateContactCreationDetails({
    ...mature, minSurface: "650", minRooms: "4", constructibility: "required", servicing: "excluded",
  }, "Terrain", "Hyères", 220500.25, {});
  const sale = validateContactCreationDetails(mature, "Vente", "Toulon", 500000, {});
  assert.equal(purchase.interestScore, 100);
  assert.equal(land.interestScore, 100);
  assert.equal(land.interestBasis.points.servicing, 4);
  assert.equal(land.interestBasis.points.rooms, 0);
  assert.equal(sale.interestScore, 100);
});

test("le score déduit les freins déclarés et garde son échelle de 0 à 100", () => {
  const inputs = {
    projectStage: "signing", projectTimeline: "under_2_weeks", message: "Projet prêt.",
    propertyType: "house", minSurface: "90", minRooms: "4",
  };
  const rate = (details: Record<string, string>) => validateContactCreationDetails({ ...inputs, ...details }, "Achat", "Toulon", 450000, {});
  assert.equal(rate({}).interestScore, 100);
  const penalized = rate({ projectState: "paused", projectBlocker: "funding_declined" });
  assert.equal(penalized.interestScore, 55);
  assert.equal(penalized.penaltyPoints, -45);
  assert.equal(penalized.interestBasis.version, 3);
  const abandoned = rate({ projectState: "withdrawn", projectBlocker: "funding_declined" });
  assert.equal(abandoned.interestScore, 0);
  assert.equal(abandoned.penaltyPoints, -100);
  assert.equal(validateContactCreationDetails({ projectBlocker: "administrative" }, "Vente", "", null, {}).interestScore, 0);
});

test("un terrain conserve ses critères et ignore les pièces, une vente conserve l’adresse", () => {
  const errors = {};
  const terrain = validateContactCreationDetails({
    minRooms: "3",
    minSurface: "650",
    constructibility: "required",
    servicing: "excluded",
  }, "Terrain", "Hyères", 220500.25, errors);
  assert.deepEqual(errors, {});
  assert.deepEqual(terrain.search, {
    property_types: ["land"],
    cities: ["Hyères"],
    postal_code: null,
    min_budget: null,
    max_budget: 220500.25,
    min_surface: 650,
    min_rooms: null,
    land_buildable: true,
    land_serviced: false,
  });
  const seller = validateContactCreationDetails({
    address: "12 rue du Littoral, Toulon", postalCode: "83000", propertyType: "house",
  }, "Vente", "Hyères", null, errors);
  assert.equal(seller.search, null);
  assert.equal(seller.contactDetails.address, "12 rue du Littoral, Toulon");
  assert.equal(seller.contactDetails.postalCode, "83000");
});

test("création : commune, résidence, société et fourchette de budget", () => {
  const details = {
    addressCity: "Toulon", residenceAddress: "same", currentResidence: "Ancienne adresse",
    purchaseMode: "company", companyName: "SCI de recette", companySiren: "123 456 789",
    minBudget: "300000.25", searchPostalCode: "83400",
  };
  const errors = {};
  const buyer = validateContactCreationDetails(details, "Achat", "Hyères", 450000, errors);
  assert.deepEqual(errors, {});
  assert.equal(buyer.contactDetails.addressCity, "Toulon");
  assert.equal(buyer.residesAtContactAddress, true);
  assert.equal(buyer.contactDetails.currentResidence, null);
  assert.equal(buyer.companyName, "SCI de recette");
  assert.equal(buyer.companySiren, "123456789");
  assert.equal(buyer.search?.postal_code, "83400");
  assert.equal(buyer.search?.min_budget, 300000.25);
  assert.equal(validateContactCreationDetails({ minBudget: "300000" }, "Achat", "", null, {}).interestScore, 15);
  validateContactCreationDetails({ ...details, companySiren: "123" }, "Achat", "Hyères", 200000, errors);
  assert.deepEqual(Object.keys(errors).sort(), ["companySiren", "minBudget"]);
  const seller = validateContactCreationDetails({ ...details, residenceAddress: "different" }, "Vente", "", null, {});
  assert.equal(seller.residesAtContactAddress, false);
  assert.equal(seller.contactDetails.currentResidence, "Ancienne adresse");
  assert.equal(seller.companyName, null);
  assert.equal(seller.search, null);
});

test("une recherche d’achat valide le type, la surface et le nombre entier de pièces", () => {
  const errors = {};
  validateContactCreationDetails({
    propertyType: "inconnu", minRooms: "3.5", minSurface: "-1",
  }, "Achat", "", null, errors);
  assert.deepEqual(Object.keys(errors).sort(), ["minRooms", "minSurface", "propertyType"]);
  const buyer = validateContactCreationDetails({
    propertyType: "house", minRooms: "4", minSurface: "95.5",
  }, "Achat", "Hyères", 450500.25, {});
  assert.equal(buyer.search?.min_rooms, 4);
  assert.equal(buyer.search?.min_surface, 95.5);
  assert.equal(buyer.search?.land_buildable, null);
});
const contact = (updates: Partial<AdminCrmLead> = {}) =>
  ({
    id,
    name: "Élodie",
    email: "elodie@example.test",
    phone: "+33600000000",
    normalizedEmail: "elodie@example.test",
    normalizedPhone: "33600000000",
    dedupeStatus: "UNREVIEWED",
    archived: false,
    category: "Achat",
    city: "Hyères",
    estimatedBudget: null,
    ...updates,
  }) as AdminCrmLead;
test("recherche insensible aux accents et à la casse", () =>
  assert.equal(normalizeContactSearch("  HYÈRES "), "hyeres"));
test("les droits distinguent lecture, édition, attribution et suppression", () => {
  assert.deepEqual(contactPermissions("READ_ONLY"), {
    canWrite: false,
    canDelete: false,
    canAssign: false,
    canExport: false,
  });
  assert.equal(contactPermissions("AGENT").canAssign, false);
  assert.equal(contactPermissions("ASSISTANT").canDelete, false);
  assert.equal(contactPermissions("ADMIN").canDelete, true);
});
test("tâche valide et champs invalides", () => {
  assert.equal(
    contactActionSchema.safeParse({
      action: "create-task",
      title: "Appeler",
      assignedTo: null,
      dueAt: "2026-09-10T09:00:00+02:00",
    }).success,
    true,
  );
  assert.equal(
    contactActionSchema.safeParse({
      action: "create-task",
      title: "x",
      assignedTo: null,
      dueAt: "demain",
    }).success,
    false,
  );
  assert.equal(
    contactActionSchema.safeParse({
      action: "complete-task",
      taskId: id,
      completed: "true",
    }).success,
    false,
  );
  assert.equal(
    contactActionSchema.safeParse({
      action: "log-activity",
      kind: "SEND_EMAIL",
      description: "Bonjour",
    }).success,
    false,
  );
});
test("doublon exact et conservation des deux contacts", () => {
  const other = contact({ id: "other" });
  assert.equal(findContactDuplicate(contact(), [other])?.id, "other");
  assert.equal(
    findContactDuplicate(contact({ dedupeStatus: "IGNORED" }), [other]),
    null,
  );
  assert.equal(
    findContactDuplicate(contact(), [contact({ id: "other", archived: true })]),
    null,
  );
  assert.equal(
    findContactDuplicate(
      contact({
        normalizedEmail: "fake@legacy.immo-dreams83.local",
        normalizedPhone: null,
      }),
      [
        contact({
          id: "other",
          normalizedEmail: "fake@legacy.immo-dreams83.local",
        }),
      ],
    ),
    null,
  );
});
test("le projet refuse les budgets inversés", () => {
  const project = {
    action: "update-project",
    projectId: id,
    budgetMin: 300000,
    budgetMax: 200000,
    financingApproved: false,
    city: "Hyères",
    notes: "Terrasse",
  };
  assert.equal(contactActionSchema.safeParse(project).success, false);
  assert.equal(
    contactActionSchema.safeParse({ ...project, budgetMin: null }).success,
    true,
  );
});
test("export inclut les archives sélectionnées et neutralise les formules", () => {
  const csv = contactsCsv([
    contact({ name: '=HYPERLINK("evil")', archived: true }),
  ]);
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes('"Oui"'));
  assert.ok(csv.startsWith("\uFEFF"));
  assert.equal(
    contactsCsv([
      contact({ email: "fake@legacy.immo-dreams83.local" }),
    ]).includes("legacy.immo"),
    false,
  );
});
test("à relancer signifie tâche ouverte échue du contact ou de son dossier", () => {
  const task = {
    contactId: id,
    leadId: null,
    dueAt: "2026-09-09T09:00:00Z",
    completedAt: null,
    status: "TODO",
  } as PipelineTask;
  const now = Date.parse("2026-09-10T09:00:00Z");
  assert.equal(contactNeedsFollowUp(id, [], [task], now), true);
  assert.equal(
    contactNeedsFollowUp(id, [], [{ ...task, status: "COMPLETED" }], now),
    false,
  );
  assert.equal(
    contactNeedsFollowUp(id, [], [{ ...task, status: "CANCELLED" }], now),
    false,
  );
  assert.equal(
    contactNeedsFollowUp(id, [], [{ ...task, completedAt: task.dueAt }], now),
    false,
  );
  assert.equal(contactNeedsFollowUp("other", [], [task], now), false);
  assert.equal(
    contactNeedsFollowUp(
      id,
      ["dossier"],
      [{ ...task, contactId: null, leadId: "dossier" }],
      now,
    ),
    true,
  );
});

test("les files commerciales distinguent la prochaine action du score", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const fresh = { archived: false, createdAt: "2026-11-29T12:00:00Z", status: "NEW", qualificationStatus: "TO_REVIEW" } as const;
  assert.equal(getContactQueue(fresh, false, now), "NEW");
  assert.equal(getContactQueue({ ...fresh, createdAt: "2026-11-01T12:00:00Z" }, false, now), "TO_REVIEW");
  assert.equal(getContactQueue({ ...fresh, qualificationStatus: "NO_CONTACT" }, false, now), "TO_REVIEW");
  assert.equal(getContactQueue({ ...fresh, qualificationStatus: "QUALIFIED" }, false, now), "QUALIFIED");
  assert.equal(getContactQueue({ ...fresh, qualificationStatus: "QUALIFIED" }, true, now), "FOLLOW_UP");
  assert.equal(getContactQueue({ ...fresh, archived: true }, true, now), "ARCHIVED");
});

test("les résultats de relance sont réservés aux appels et aux e-mails", () => {
  const action = { action: "log-activity", kind: "CALL", description: "Tentative de relance" };
  assert.equal(contactActionSchema.safeParse({ ...action, outcome: "NO_REPLY" }).success, true);
  assert.equal(contactActionSchema.safeParse({ ...action, kind: "EMAIL", outcome: "REPLIED" }).success, true);
  assert.equal(contactActionSchema.safeParse({ ...action, kind: "NOTE", outcome: "NO_REPLY" }).success, false);
});
