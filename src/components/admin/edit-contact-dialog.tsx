"use client";

import { useEffect, useState, type RefObject } from "react";
import { hasRealEmail } from "@/lib/crm";
import { emptyContactForm, isBuyerSearch, readContactInterestInputs } from "@/lib/contact-creation";
import type { ContactWorkspace } from "@/types/contact-workspace";
import type { AdminTeamMember, ContactLead } from "@/types/crm";
import { ContactFormDialog, type ContactFormInitial } from "./contact-form-dialog";

const numeric = (value: number | null | undefined) => value == null ? "" : String(value);
const preference = (value: boolean | null | undefined) => value == null ? "" : value ? "required" : "excluded";

function initialForm(contact: ContactLead, searches: ContactWorkspace["searches"]): ContactFormInitial {
  const search = searches.find(({ status }) => status === "active");
  const buying = isBuyerSearch(contact.request_type);
  const firstName = contact.first_name && contact.name.startsWith(contact.first_name + " ") ? contact.first_name : "";
  return {
    name: contact.name,
    searchId: search?.id ?? null,
    score: contact.interest_score ?? null,
    updatedAt: contact.updated_at,
    form: {
      ...emptyContactForm,
      firstName,
      lastName: firstName ? contact.name.slice(firstName.length + 1) : contact.name,
      email: hasRealEmail(contact.email) ? contact.email : "",
      phone: contact.phone ?? "",
      requestType: contact.request_type,
      city: (buying ? search?.cities[0] : undefined) ?? contact.city ?? "",
      estimatedBudget: numeric((buying ? search?.max_budget : null) ?? contact.estimated_budget),
      source: contact.contact_source ?? "AGENCY",
      assignedTo: contact.assigned_to ?? "UNASSIGNED",
      message: contact.message ?? "",
      address: contact.address ?? "",
      postalCode: contact.postal_code ?? "",
      addressCity: contact.address_city ?? "",
      contactPreference: contact.contact_preference ?? "",
      personalSituation: contact.personal_situation ?? "",
      profession: contact.profession ?? "",
      currentResidence: contact.current_residence ?? "",
      residenceAddress: contact.resides_at_contact_address == null ? "" : contact.resides_at_contact_address ? "same" : "different",
      searchPostalCode: search?.postal_code ?? "",
      minBudget: numeric(search?.min_budget),
      purchaseMode: contact.company_name ? "company" : "personal",
      companyName: contact.company_name ?? "",
      companySiren: contact.company_siren ?? "",
      priority: contact.priority ?? "normal",
      propertyType: search?.property_types[0] ?? "",
      minSurface: numeric(search?.min_surface),
      minRooms: numeric(search?.min_rooms),
      constructibility: preference(search?.land_buildable),
      servicing: preference(search?.land_serviced),
      ...readContactInterestInputs(contact.interest_score_basis),
    },
  };
}

export function EditContactDialog({ id, connected, team, canAssign, onClose, onSaved, returnFocusTo }: {
  id: string;
  connected: boolean;
  team: AdminTeamMember[];
  canAssign: boolean;
  onClose: () => void;
  onSaved: (contact: ContactLead) => void;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [initial, setInitial] = useState<ContactFormInitial>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/admin/contacts/" + id + "?form=1", { signal: controller.signal, cache: "no-store" });
        const result = await response.json() as { contact?: ContactLead; searches?: ContactWorkspace["searches"]; message?: string };
        if (!response.ok || !result.contact || !result.searches) throw new Error(result.message ?? "La fiche est indisponible.");
        if (!controller.signal.aborted) setInitial(initialForm(result.contact, result.searches));
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "La fiche n’a pas pu être chargée.");
      }
    }
    void load();
    return () => controller.abort();
  }, [id, attempt]);

  return <ContactFormDialog id={id} initial={initial} loadingError={error}
    onRetry={() => { setError(""); setAttempt((value) => value + 1); }}
    connected={connected} team={team} canAssign={canAssign} returnFocusTo={returnFocusTo}
    onClose={onClose} onSaved={onSaved} />;
}
