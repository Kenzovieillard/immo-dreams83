import { propertyTypeLabels, type PropertyType } from "@/data/properties";
import { getStringField, type FieldErrors } from "@/lib/lead-validation";
import { isMapPostalCode } from "@/lib/property-communes";
import type { Tables } from "@/types/supabase";
import type { ContactInterestInputs } from "@/types/crm";

export const contactDetailFields = [
  ["address", "Numéro et rue"],
  ["postalCode", "Code postal"],
  ["addressCity", "Commune de l’adresse"],
  ["contactPreference", "Préférence de contact"],
  ["personalSituation", "Situation personnelle"],
  ["profession", "Profession"],
  ["currentResidence", "Résidence actuelle"],
] as const;

export const projectStages = [
  ["exploring", "Premières démarches", 6],
  ["needs", "Premiers critères définis", 10],
  ["defined", "Projet défini", 15],
  ["price_confirmed", "Financement ou prix de vente clarifié", 18],
  ["market_started", "Recherche ou mise en vente lancée", 21],
  ["visits_started", "Visites en cours", 24],
  ["negotiating", "Offre ou négociation en cours", 27],
  ["signing", "Prêt à passer à la signature", 30],
] as const;

export const projectTimelines = [
  ["over_12_months", "Plus de 12 mois", 2],
  ["6_to_12_months", "De 6 à 12 mois", 5],
  ["4_to_6_months", "De 4 à moins de 6 mois", 9],
  ["3_to_4_months", "De 3 à moins de 4 mois", 12],
  ["2_to_3_months", "De 2 à moins de 3 mois", 14],
  ["1_to_2_months", "De 1 à moins de 2 mois", 16],
  ["2_weeks_to_1_month", "De 2 semaines à moins d’un mois", 18],
  ["under_2_weeks", "Moins de 2 semaines", 20],
] as const;

const legacyStagePoints: Readonly<Record<string, number>> = { ready: 25 };
const legacyTimelinePoints: Readonly<Record<string, number>> = { later: 5, medium: 12, soon: 20 };

export const projectStates = [
  ["active", "Projet actif", 0],
  ["postponed", "Projet reporté", -12],
  ["paused", "Projet en pause", -25],
  ["withdrawn", "Projet abandonné", -100],
] as const;

export const projectBlockers = [
  ["none", "Aucun frein déclaré", 0],
  ["sale_required", "Vente préalable indispensable", -8],
  ["administrative", "Blocage administratif ou juridique", -15],
  ["funding_declined", "Financement refusé", -20],
] as const;

export function validateContactInterestInputs(payload: unknown, fieldErrors: FieldErrors) {
  const stage = getStringField(payload, "projectStage");
  const timeline = getStringField(payload, "projectTimeline");
  const state = getStringField(payload, "projectState");
  const blocker = getStringField(payload, "projectBlocker");
  if (stage && getProjectPoints(stage, projectStages, legacyStagePoints) === undefined) fieldErrors.projectStage = "Choisissez un stade valide.";
  if (timeline && getProjectPoints(timeline, projectTimelines, legacyTimelinePoints) === undefined) fieldErrors.projectTimeline = "Choisissez un délai valide.";
  if (state && !projectStates.some(([code]) => code === state)) fieldErrors.projectState = "Choisissez un état valide.";
  if (blocker && !projectBlockers.some(([code]) => code === blocker)) fieldErrors.projectBlocker = "Choisissez un frein valide.";
  return { stage, timeline, state, blocker };
}

export function readContactInterestInputs(basis: unknown): ContactInterestInputs {
  return {
    projectStage: getStringField(basis, "stage"),
    projectTimeline: getStringField(basis, "timeline"),
    projectState: getStringField(basis, "state"),
    projectBlocker: getStringField(basis, "blocker"),
  };
}

function getProjectPoints(value: string, choices: readonly (readonly [string, string, number])[], legacy: Readonly<Record<string, number>>) {
  return choices.find(([code]) => code === value)?.[2] ?? (Object.hasOwn(legacy, value) ? legacy[value] : undefined);
}

export const landPreferences = [
  ["required", "Oui"],
  ["excluded", "Non"],
] as const;

export function isBuyerSearch(requestType: string) {
  return requestType === "Achat" || requestType === "Terrain";
}

type SearchCriteria = Pick<Tables<"buyer_searches">,
  "property_types" | "cities" | "postal_code" | "min_budget" | "max_budget" | "min_surface" | "min_rooms" | "land_buildable" | "land_serviced"
>;

function scoreContactProject(
  payload: unknown,
  requestType: string,
  city: string,
  budget: number | null,
  { stage, timeline, state, blocker }: ReturnType<typeof validateContactInterestInputs>,
  search: SearchCriteria | null,
) {
  const buying = isBuyerSearch(requestType);
  const land = search?.property_types.includes("land");
  const budgetProvided = [budget, search?.min_budget].some((value) => value != null && Number.isFinite(value) && value >= 0);
  const points = {
    stage: getProjectPoints(stage, projectStages, legacyStagePoints) ?? 0,
    timeline: getProjectPoints(timeline, projectTimelines, legacyTimelinePoints) ?? 0,
    description: getStringField(payload, "message") ? 5 : 0,
    budget: budgetProvided ? (buying ? 15 : 25) : 0,
    city: city ? (buying ? 10 : 20) : 0,
    propertyType: search?.property_types.some((type) => Object.hasOwn(propertyTypeLabels, type)) ? (land ? 5 : 8) : 0,
    surface: search?.min_surface != null && Number.isFinite(search.min_surface) && search.min_surface > 0 ? (land ? 5 : 7) : 0,
    rooms: search?.min_rooms != null && Number.isSafeInteger(search.min_rooms) && search.min_rooms > 0 ? 5 : 0,
    constructibility: search?.land_buildable != null ? 6 : 0,
    servicing: search?.land_serviced != null ? 4 : 0,
  };
  const penalties = {
    state: projectStates.find(([code]) => code === state)?.[2] ?? 0,
    blocker: state === "withdrawn" ? 0 : projectBlockers.find(([code]) => code === blocker)?.[2] ?? 0,
  };
  const positivePoints = Object.values(points).reduce((total, count) => total + count, 0);
  const penaltyPoints = penalties.state + penalties.blocker;
  return {
    interestScore: Math.max(0, Math.min(100, positivePoints + penaltyPoints)),
    interestBasis: { version: 3, stage: stage || null, timeline: timeline || null, state: state || null, blocker: blocker || null, points, penalties },
    positivePoints,
    penaltyPoints,
  };
}

export function validateContactCreationDetails(
  payload: unknown,
  requestType: string,
  city: string,
  budget: number | null,
  fieldErrors: FieldErrors,
) {
  const contactDetails = Object.fromEntries(contactDetailFields.map(([field]) => {
    const value = getStringField(payload, field);
    if (value.length > 250) fieldErrors[field] = "Saisissez 250 caractères au maximum.";
    return [field, value || null];
  })) as Record<(typeof contactDetailFields)[number][0], string | null>;
  const interestInputs = validateContactInterestInputs(payload, fieldErrors);
  const residenceChoice = getStringField(payload, "residenceAddress");
  const residesAtContactAddress = residenceChoice === "same" ? true : residenceChoice === "different" ? false : null;
  if (residesAtContactAddress) {
    contactDetails.currentResidence = null;
    delete fieldErrors.currentResidence;
  }
  const buying = isBuyerSearch(requestType);
  const buysThroughCompany = buying && getStringField(payload, "purchaseMode") === "company";
  const companyName = buysThroughCompany ? getStringField(payload, "companyName") : "";
  const companySiren = buysThroughCompany ? getStringField(payload, "companySiren").replace(/\s/g, "") : "";
  if (buysThroughCompany && (!companyName || companyName.length > 250)) fieldErrors.companyName = "Renseignez le nom de la société (250 caractères maximum).";
  if (companySiren && !/^\d{9}$/.test(companySiren)) fieldErrors.companySiren = "Le SIREN doit comporter neuf chiffres.";
  const savedDetails = {
    contactDetails,
    residesAtContactAddress,
    companyName: companyName || null,
    companySiren: companySiren || null,
  };
  if (!buying) {
    return { ...savedDetails, search: null, ...scoreContactProject(payload, requestType, city, budget, interestInputs, null) };
  }
  const searchPostalCode = getStringField(payload, "searchPostalCode");
  if (searchPostalCode && !isMapPostalCode(searchPostalCode)) fieldErrors.searchPostalCode = "Saisissez un code postal à cinq chiffres.";
  const minBudgetText = getStringField(payload, "minBudget");
  const minBudget = minBudgetText ? Number(minBudgetText) : null;
  if (minBudget != null && (!Number.isFinite(minBudget) || minBudget < 0)) fieldErrors.minBudget = "Saisissez un budget minimum positif ou nul.";
  else if (minBudget != null && budget != null && minBudget > budget) fieldErrors.minBudget = "Le budget minimal doit être inférieur ou égal au budget maximal.";
  const propertyType = requestType === "Terrain" ? "land" : getStringField(payload, "propertyType");
  if (propertyType && !Object.hasOwn(propertyTypeLabels, propertyType)) fieldErrors.propertyType = "Choisissez un type de bien valide.";
  const land = propertyType === "land";
  const surface = getStringField(payload, "minSurface");
  const rooms = land ? "" : getStringField(payload, "minRooms");
  const minSurface = surface ? Number(surface) : null;
  const minRooms = rooms ? Number(rooms) : null;
  if (minSurface !== null && (!Number.isFinite(minSurface) || minSurface <= 0)) fieldErrors.minSurface = "Saisissez une surface positive.";
  if (minRooms !== null && (!Number.isSafeInteger(minRooms) || minRooms < 1)) fieldErrors.minRooms = "Saisissez un nombre entier de pièces supérieur à zéro.";

  const constructibility = land ? getStringField(payload, "constructibility") : "";
  const servicing = land ? getStringField(payload, "servicing") : "";
  for (const [field, preference] of Object.entries({ constructibility, servicing })) {
    if (preference && !landPreferences.some(([value]) => value === preference)) fieldErrors[field] = "Choisissez une option valide.";
  }
  const search = propertyType || city || searchPostalCode || budget !== null || minBudget !== null || minSurface !== null || minRooms !== null
    ? {
        property_types: propertyType ? [propertyType as PropertyType] : [],
        cities: city ? [city] : [],
        postal_code: searchPostalCode || null,
        min_budget: minBudget,
        max_budget: budget,
        min_surface: minSurface,
        min_rooms: minRooms,
        land_buildable: parseLandPreference(constructibility),
        land_serviced: parseLandPreference(servicing),
      }
    : null;
  return { ...savedDetails, search, ...scoreContactProject(payload, requestType, city, budget, interestInputs, search) };
}

function parseLandPreference(value: string) {
  if (value === "required") return true;
  if (value === "excluded") return false;
  return null;
}
