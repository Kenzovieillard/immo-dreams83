import { hasUsableContactMethod } from "./crm";
import { getStringField } from "./lead-validation";
import type { StatisticsData } from "./statistics-data";

export const completenessFields = [
  ["contact", "Téléphone ou e-mail utilisable"], ["role", "Rôle du contact"],
  ["project", "Type de projet"], ["sector", "Secteur du projet"], ["budget", "Budget"],
  ["stage", "Stade du projet"], ["timeline", "Délai"],
] as const;

export type CompletenessField = (typeof completenessFields)[number][0];

const present = (value: string | null | undefined) => Boolean(value?.trim());
const amount = (value: number | null | undefined) => value != null && Number.isFinite(value) && value >= 0;
type Evidence = { hasCity: boolean; hasBudget: boolean };
type Dossier = Pick<StatisticsData["leads"][number], "contact_id" | "city" | "archived" | "status" | "pipeline_stage" | "budget_min" | "budget_max">;
type Search = Pick<StatisticsData["searches"][number], "contact_id" | "status" | "cities" | "min_budget" | "max_budget">;

export function contactProjectEvidence(contactIds: ReadonlySet<string>, leads: Dossier[], searches: Search[]) {
  const evidence = new Map<string, Evidence>();
  function enrich(contactId: string, hasCity: boolean, hasBudget: boolean) {
    const previous = evidence.get(contactId);
    evidence.set(contactId, { hasCity: hasCity || Boolean(previous?.hasCity), hasBudget: hasBudget || Boolean(previous?.hasBudget) });
  }
  for (const dossier of leads) {
    if (dossier.contact_id && contactIds.has(dossier.contact_id) && !dossier.archived && dossier.status !== "LOST" && dossier.pipeline_stage !== "BUYER_FINALIZED")
      enrich(dossier.contact_id, present(dossier.city), amount(dossier.budget_min) || amount(dossier.budget_max));
  }
  for (const search of searches) {
    if (search.status === "active" && search.contact_id && contactIds.has(search.contact_id))
      enrich(search.contact_id, search.cities.some(present), amount(search.min_budget) || amount(search.max_budget));
  }
  return evidence;
}

export function contactMissingFields(
  contact: Pick<StatisticsData["contacts"][number], "phone" | "email" | "contact_role" | "request_type" | "city" | "estimated_budget" | "interest_score_basis">,
  project?: Evidence,
) {
  const checks: Record<CompletenessField, boolean> = {
    contact: hasUsableContactMethod(contact.email, contact.phone),
    role: Boolean(contact.contact_role && contact.contact_role !== "UNKNOWN"),
    project: /^(achat|vente|vendeur|acqu[ée]reur|terrain|estimation)$/i.test(contact.request_type?.trim() ?? "") || Boolean(project),
    sector: present(contact.city) || Boolean(project?.hasCity),
    budget: amount(contact.estimated_budget) || Boolean(project?.hasBudget),
    stage: Boolean(getStringField(contact.interest_score_basis, "stage")),
    timeline: Boolean(getStringField(contact.interest_score_basis, "timeline")),
  };
  return completenessFields.flatMap(([field]) => checks[field] ? [] : [field]);
}
