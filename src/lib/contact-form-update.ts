import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAdminAuditLog } from "@/lib/admin-auth";
import { emptyContactForm, isBuyerSearch, validateManualContactPayload, type ContactFormState } from "@/lib/contact-creation";
import { contactPermissions } from "@/lib/contact-rules";
import type { getSupabaseAdminClient } from "@/lib/supabase";
import type { AdminSession } from "@/types/admin";
import type { TablesUpdate } from "@/types/supabase";

const editSchema = z.object({
  contactForm: z.record(z.string(), z.string()),
  changedFields: z.array(z.string()).min(1).max(Object.keys(emptyContactForm).length),
  searchId: z.string().uuid().nullable(),
});

const searchFields = {
  city: "cities", propertyType: "property_types", searchPostalCode: "postal_code",
  minBudget: "min_budget", estimatedBudget: "max_budget", minSurface: "min_surface", minRooms: "min_rooms",
  constructibility: "land_buildable", servicing: "land_serviced",
} as const;

export async function saveContactForm(
  db: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  session: AdminSession,
  id: string,
  input: unknown,
) {
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ success: false, message: "Formulaire de contact invalide." }, { status: 400 });
  const { contactForm, changedFields, searchId } = parsed.data;
  if (changedFields.some((field) => !Object.hasOwn(emptyContactForm, field) || typeof contactForm[field] !== "string")) {
    return NextResponse.json({ success: false, message: "Champ de contact inconnu." }, { status: 400 });
  }
  const changed = new Set(changedFields as (keyof ContactFormState)[]);
  if (changed.has("assignedTo") && !contactPermissions(session.profile.role).canAssign) {
    return NextResponse.json({ success: false, message: "Votre rôle ne permet pas de modifier le responsable." }, { status: 403 });
  }

  const before = await db.from("contacts").select("request_type,archived,canonical_contact_id").eq("id", id).single();
  if (before.error || before.data.archived || before.data.canonical_contact_id) {
    return NextResponse.json({ success: false, message: "Cette fiche n’est plus modifiable. Rechargez la liste." }, { status: 409 });
  }
  const { data, fieldErrors } = validateManualContactPayload({
    ...contactForm,
    requestType: changed.has("requestType") ? contactForm.requestType : before.data.request_type,
  }, before.data.request_type);
  if (changed.has("message") && data.message.length > 4000) fieldErrors.message = "Saisissez 4 000 caractères au maximum.";
  if (changed.has("assignedTo") && data.assignedTo !== "UNASSIGNED") {
    const ownerId = z.string().uuid().safeParse(data.assignedTo);
    const owner = ownerId.success
      ? (await db.from("profiles").select("is_active,role").eq("id", ownerId.data).maybeSingle()).data
      : null;
    if (!owner?.is_active || !["ADMIN", "DIRECTOR", "AGENT", "ASSISTANT"].includes(owner.role)) fieldErrors.assignedTo = "Choisissez un conseiller actif.";
  }
  if (Object.keys(fieldErrors).length) {
    return NextResponse.json({ success: false, message: "Vérifiez les champs signalés.", fieldErrors }, { status: 400 });
  }

  const details = data.contactDetails;
  const contact: TablesUpdate<"contacts"> = {
    ...(changed.has("firstName") || changed.has("lastName") ? { name: data.fullName, first_name: data.firstName || null } : {}),
    ...(changed.has("email") ? { email: data.email || "manual-" + id + "@legacy.immo-dreams83.local" } : {}),
    ...(changed.has("phone") ? { phone: data.phone } : {}),
    ...(changed.has("requestType") ? { request_type: data.requestType } : {}),
    ...(changed.has("city") ? { city: data.city || null } : {}),
    ...(changed.has("message") ? { message: data.message } : {}),
    ...(changed.has("estimatedBudget") ? { estimated_budget: data.estimatedBudget } : {}),
    ...(changed.has("priority") ? { priority: data.priority } : {}),
    ...(changed.has("address") ? { address: details.address } : {}),
    ...(changed.has("postalCode") ? { postal_code: details.postalCode } : {}),
    ...(changed.has("addressCity") ? { address_city: details.addressCity } : {}),
    ...(changed.has("contactPreference") ? { contact_preference: details.contactPreference } : {}),
    ...(changed.has("personalSituation") ? { personal_situation: details.personalSituation } : {}),
    ...(changed.has("profession") ? { profession: details.profession } : {}),
    ...(changed.has("residenceAddress") ? { resides_at_contact_address: data.residesAtContactAddress } : {}),
    ...(changed.has("currentResidence") || changed.has("residenceAddress") ? { current_residence: details.currentResidence } : {}),
    ...(isBuyerSearch(data.requestType) && (changed.has("purchaseMode") || changed.has("companyName") || changed.has("companySiren"))
      ? { company_name: data.companyName, company_siren: data.companySiren } : {}),
    ...(changed.has("source") ? { contact_source: data.source || "AGENCY" } : {}),
    ...(changed.has("assignedTo") ? { assigned_to: data.assignedTo === "UNASSIGNED" ? null : data.assignedTo } : {}),
  };

  let search = null;
  if (isBuyerSearch(data.requestType) && (Object.keys(searchFields).some((field) => changed.has(field as keyof ContactFormState)) || changed.has("requestType"))) {
    if (!searchId) search = data.search;
    else {
      const blank = { property_types: [], cities: [], postal_code: null, min_budget: null, max_budget: null, min_surface: null, min_rooms: null, land_buildable: null, land_serviced: null };
      const criteria = data.search ?? blank;
      if (changed.has("requestType") || changed.has("propertyType")) {
        changed.add("propertyType");
        const land = criteria.property_types.some((type) => type === "land");
        if (land) changed.add("minRooms");
        else { changed.add("constructibility"); changed.add("servicing"); }
      }
      search = Object.fromEntries(Object.entries(searchFields)
        .filter(([field]) => changed.has(field as keyof ContactFormState))
        .map(([, column]) => [column, criteria[column]]));
    }
  }

  const signals = Object.fromEntries([
    ["projectStage", "stage"], ["projectTimeline", "timeline"], ["projectState", "state"], ["projectBlocker", "blocker"],
  ].filter(([field]) => changed.has(field as keyof ContactFormState)).map(([field, key]) => [key, contactForm[field].trim()]));
  const { data: lead, error } = await db.rpc("update_contact_with_search", {
    p_id: id, p_contact: contact, p_search: search, p_search_id: searchId, p_signals: signals,
    p_agent_owner: session.profile.role === "AGENT" ? session.user.id : null,
  }).maybeSingle();
  if (error) {
    console.error("[CRM contact] Échec de modification", error.code);
    if (error.code === "23514" && error.message.includes("buyer_searches_min_budget_check")) {
      return NextResponse.json({ success: false, message: "Vérifiez les deux montants.", fieldErrors: {
        minBudget: "Le budget minimal doit être inférieur ou égal au budget maximal.",
      } }, { status: 400 });
    }
    return NextResponse.json({ success: false, message: "La fiche n’a pas pu être enregistrée. Réessayez." }, { status: 500 });
  }
  if (!lead) {
    return NextResponse.json({ success: false, message: "La fiche ou sa recherche a changé. Fermez puis rouvrez le formulaire pour recharger ses données." }, { status: 409 });
  }

  await db.from("activities").insert({
    entity_type: "contact", entity_id: id, action: "Fiche contact mise à jour.",
    user_name: session.profile.full_name ?? session.user.email,
  });
  await writeAdminAuditLog(session, "lead.update", "contacts", id, { fields: [...changed] });
  return NextResponse.json({ success: true, message: "Fiche contact mise à jour.", lead });
}
