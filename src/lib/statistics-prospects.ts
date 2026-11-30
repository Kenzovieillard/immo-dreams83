import { getContactQueue } from "./contact-rules";
import { hasUsableContactMethod } from "./crm";
import { getStringField } from "./lead-validation";
import { mean, rate, type StatisticsBlock, type StatisticsMetric } from "./statistics";
import type { StatisticsData } from "./statistics-data";

const contactQueues = [
  ["NEW", "Nouveaux", "new", "Premier traitement"],
  ["TO_REVIEW", "À qualifier", "qualify", "Préciser le projet"],
  ["FOLLOW_UP", "À relancer", "follow-up", "Traiter la relance échue"],
  ["QUALIFIED", "Qualifiés", "qualified", "Faire avancer le projet"],
  ["ARCHIVED", "Archivés", "archived", "Consulter l’historique"],
] as const;

const completenessFields = [
  "Téléphone ou e-mail utilisable", "Rôle du contact", "Type de projet", "Secteur du projet",
  "Budget", "Stade du projet", "Délai",
] as const;
const present = (value: string | null | undefined) => Boolean(value?.trim());
const amount = (value: number | null | undefined) => value != null && Number.isFinite(value) && value >= 0;

function prospectLink(advisor: string | null, queue?: string) {
  const params = new URLSearchParams({ tab: "contacts" });
  if (queue) params.set("file", queue);
  if (advisor) params.set("owner", advisor);
  return `/admin?${params}`;
}

/** Current portfolio measures use the same operational queues as Contacts. */
export function prospectStatistics(
  data: StatisticsData,
  activityScope: StatisticsData,
  advisor: string | null,
  now: Date,
): { metrics: StatisticsMetric[]; blocks: StatisticsBlock[] } {
  const contacts = data.contacts;
  const active = contacts.filter((contact) => !contact.archived);
  const activeIds = new Set(active.map((contact) => contact.id));
  const included = new Set(contacts.map((contact) => contact.id));
  const dossierContacts = new Map<string, string>();
  const evidence = new Map<string, { hasProject: boolean; hasCity: boolean; hasBudget: boolean }>();
  function enrich(contactId: string, hasCity: boolean, hasBudget: boolean) {
    const previous = evidence.get(contactId);
    evidence.set(contactId, { hasProject: true, hasCity: hasCity || Boolean(previous?.hasCity), hasBudget: hasBudget || Boolean(previous?.hasBudget) });
  }
  for (const dossier of activityScope.leads) {
    if (!dossier.contact_id || !included.has(dossier.contact_id)) continue;
    dossierContacts.set(dossier.id, dossier.contact_id);
    if (!dossier.archived && dossier.status !== "LOST" && dossier.pipeline_stage !== "BUYER_FINALIZED")
      enrich(dossier.contact_id, present(dossier.city), amount(dossier.budget_min) || amount(dossier.budget_max));
  }
  for (const search of activityScope.searches) {
    if (search.status === "active" && search.contact_id && included.has(search.contact_id))
      enrich(search.contact_id, search.cities.some(present), amount(search.min_budget) || amount(search.max_budget));
  }
  const followUp = new Set<string>();
  for (const task of activityScope.tasks) {
    if (task.completed_at || ["COMPLETED", "CANCELLED"].includes(task.status) || !task.due_at || Date.parse(task.due_at) > now.getTime()) continue;
    if (task.contact_id) followUp.add(task.contact_id);
    const dossierContact = task.lead_id && dossierContacts.get(task.lead_id);
    if (dossierContact) followUp.add(dossierContact);
  }
  const queueCounts = new Map<string, number>();
  for (const contact of contacts) {
    const queue = getContactQueue({
      archived: contact.archived, createdAt: contact.created_at, status: contact.status, qualificationStatus: contact.qualification_status,
    }, followUp.has(contact.id), now.getTime());
    queueCounts.set(queue, (queueCounts.get(queue) ?? 0) + 1);
  }
  const completeCounts = completenessFields.map(() => 0);
  let completedContacts = 0;
  let filledChecks = 0;
  let insufficient = 0;
  const interestRanges = [0, 0, 0];
  const interestScores: number[] = [];
  for (const contact of active) {
    const project = evidence.get(contact.id);
    const checks = [
      hasUsableContactMethod(contact.email, contact.phone),
      Boolean(contact.contact_role && contact.contact_role !== "UNKNOWN"),
      /^(achat|vente|vendeur|acqu[ée]reur|terrain|estimation)$/i.test(contact.request_type?.trim() ?? "") || Boolean(project?.hasProject),
      present(contact.city) || Boolean(project?.hasCity),
      amount(contact.estimated_budget) || Boolean(project?.hasBudget),
      Boolean(getStringField(contact.interest_score_basis, "stage")),
      Boolean(getStringField(contact.interest_score_basis, "timeline")),
    ];
    checks.forEach((value, index) => {
      if (value) { completeCounts[index]++; filledChecks++; }
    });
    if (checks.every(Boolean)) completedContacts++;
    const basis = contact.interest_score_basis;
    const lacksEvidence = basis && typeof basis === "object" && !Array.isArray(basis) && basis.insufficientData === true;
    const score = contact.interest_score;
    if (lacksEvidence || score == null) { insufficient++; continue; }
    interestScores.push(score);
    interestRanges[score < 40 ? 0 : score < 70 ? 1 : 2]++;
  }
  const suggestions = data.archiveSuggestionIds == null
    ? null
    : new Set(data.archiveSuggestionIds.filter((id) => activeIds.has(id))).size;
  const current = "Portefeuille actuel du périmètre sélectionné, indépendamment de la période.";
  return {
    metrics: [
      { label: "Complétude moyenne des fiches", value: rate(filledChecks, active.length * completenessFields.length), unit: "percent", note: `7 critères à poids égal · ${active.length} fiche(s) active(s).` },
      { label: "Fiches entièrement renseignées", value: completedContacts, note: "Les sept critères de complétude sont renseignés." },
      { label: "Score d’intérêt moyen", value: mean(interestScores), unit: "decimal", note: `Sur 100 · ${interestScores.length} fiche(s) avec un score calculable · ${insufficient} sans données suffisantes.` },
      { label: "Archivages à examiner", value: suggestions, note: "Suggestions éligibles aujourd’hui, à confirmer dans Contacts." },
    ],
    blocks: [
      { kind: "table", title: "Prospects · situation actuelle", columns: ["File", "Contacts", "Prochaine action"],
        rows: [
          { cells: ["Tous les actifs", active.length, "Consulter les fiches"], href: prospectLink(advisor) },
          ...contactQueues.map(([queue, label, slug, action]) => ({
            cells: [label, queueCounts.get(queue) ?? 0, action], href: prospectLink(advisor, slug),
          })),
          { cells: ["Archivage à examiner", suggestions, "Examiner les suggestions"], href: prospectLink(advisor, "archive-review") },
        ], note: current, wide: true },
      { kind: "bar", title: "Informations manquantes", series: ["Fiches actives"],
        points: completenessFields.map((label, index) => ({ label, values: [active.length - completeCounts[index]] })), note: "Comptages par champ. Une fiche peut figurer sur plusieurs lignes." },
      { kind: "donut", title: "Répartition des scores d’intérêt", series: ["Fiches actives"],
        points: ["0–39", "40–69", "70–100", "Données insuffisantes"].map((label, index) => ({ label, values: [index === 3 ? insufficient : interestRanges[index]] })),
        note: "Les seuils servent à la lecture du portefeuille. Les données insuffisantes sont isolées de la moyenne." },
    ],
  };
}
