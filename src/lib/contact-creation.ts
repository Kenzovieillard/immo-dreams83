import { propertyTypeLabels, type PropertyType } from "@/data/properties";
import { getStringField, type FieldErrors } from "@/lib/lead-validation";
import type { Tables } from "@/types/supabase";

export const contactDetailFields = [
  ["address", "Adresse du client (rue et commune)"],
  ["postalCode", "Code postal"],
  ["contactPreference", "Préférence de contact"],
  ["personalSituation", "Situation personnelle"],
  ["profession", "Profession"],
  ["currentResidence", "Résidence actuelle"],
] as const;

export const projectStages = [
  ["exploring", "Premières démarches", 5],
  ["defined", "Projet défini", 15],
  ["ready", "Prêt à avancer", 25],
] as const;

export const projectTimelines = [
  ["later", "Plus de 6 mois", 5],
  ["medium", "3 à 6 mois", 12],
  ["soon", "Moins de 3 mois", 20],
] as const;

export const landPreferences = [
  ["required", "Oui"],
  ["excluded", "Non"],
] as const;

export function isBuyerSearch(requestType: string) {
  return requestType === "Achat" || requestType === "Terrain";
}

type SearchCriteria = Pick<Tables<"buyer_searches">,
  "property_types" | "cities" | "max_budget" | "min_surface" | "min_rooms" | "land_buildable" | "land_serviced"
>;

function scoreContactProject(
  payload: unknown,
  requestType: string,
  city: string,
  budget: number | null,
  stage: string,
  timeline: string,
  search: SearchCriteria | null,
) {
  const buying = isBuyerSearch(requestType);
  const land = search?.property_types.includes("land");
  const budgetProvided = budget !== null && Number.isFinite(budget) && budget >= 0;
  const points = {
    stage: projectStages.find(([value]) => value === stage)?.[2] ?? 0,
    timeline: projectTimelines.find(([value]) => value === timeline)?.[2] ?? 0,
    description: getStringField(payload, "message") ? 5 : 0,
    budget: budgetProvided ? (buying ? 15 : 30) : 0,
    city: city ? (buying ? 10 : 20) : 0,
    propertyType: search?.property_types.some((type) => Object.hasOwn(propertyTypeLabels, type)) ? (land ? 5 : 10) : 0,
    surface: search?.min_surface != null && Number.isFinite(search.min_surface) && search.min_surface > 0 ? 8 : 0,
    rooms: search?.min_rooms != null && Number.isSafeInteger(search.min_rooms) && search.min_rooms > 0 ? 7 : 0,
    constructibility: search?.land_buildable != null ? 7 : 0,
    servicing: search?.land_serviced != null ? 5 : 0,
  };
  return {
    interestScore: Object.values(points).reduce((total, score) => total + score, 0),
    interestBasis: { version: 2, stage: stage || null, timeline: timeline || null, points },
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
  const stage = getStringField(payload, "projectStage");
  const timeline = getStringField(payload, "projectTimeline");
  if (stage && !projectStages.some(([value]) => value === stage)) fieldErrors.projectStage = "Choisissez un stade valide.";
  if (timeline && !projectTimelines.some(([value]) => value === timeline)) fieldErrors.projectTimeline = "Choisissez un délai valide.";
  if (!isBuyerSearch(requestType)) {
    return { contactDetails, search: null, ...scoreContactProject(payload, requestType, city, budget, stage, timeline, null) };
  }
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
  const search = propertyType || city || budget !== null || minSurface !== null || minRooms !== null
    ? {
        property_types: propertyType ? [propertyType as PropertyType] : [],
        cities: city ? [city] : [],
        max_budget: budget,
        min_surface: minSurface,
        min_rooms: minRooms,
        land_buildable: parseLandPreference(constructibility),
        land_serviced: parseLandPreference(servicing),
      }
    : null;
  return { contactDetails, search, ...scoreContactProject(payload, requestType, city, budget, stage, timeline, search) };
}

function parseLandPreference(value: string) {
  if (value === "required") return true;
  if (value === "excluded") return false;
  return null;
}
