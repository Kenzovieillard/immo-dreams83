"use client";

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { propertyTypeLabels } from "@/data/properties";
import { contactRequestTypes, isBuyerSearch, landPreferences, projectBlockers, projectStages, projectStates, projectTimelines, type ContactFormState } from "@/lib/contact-creation";
import { contactSourceLabel, contactSourceLabels } from "@/lib/crm";
import type { AdminTeamMember } from "@/types/crm";
import { ContactPostalCityFields } from "./contact-postal-city-fields";
import styles from "./contact-form-dialog.module.css";

function Section({ id, title, help, children }: { id?: string; title: string; help?: string; children: ReactNode }) {
  return <section id={id} tabIndex={id ? -1 : undefined} className={styles.section}>
    <div><h3 className="text-lg leading-6 font-semibold">{title}</h3>{help ? <p className={styles.help}>{help}</p> : null}</div>
    {children}
  </section>;
}

type Field = keyof ContactFormState;
type Option = readonly [string, string, ...unknown[]];

export function ContactFormFields({ form, update, errors, team, canAssign, score, penaltyPoints, sectionId, autofillAddress, autofillSearch }: {
  form: ContactFormState;
  update: (field: Field, value: string) => void;
  errors: Record<string, string>;
  team: AdminTeamMember[];
  canAssign: boolean;
  score: number | null;
  penaltyPoints: number;
  autofillAddress: boolean;
  autofillSearch: boolean;
  sectionId: (section: "coordinates" | "project" | "commercial") => string;
}) {
  const searching = isBuyerSearch(form.requestType);
  const land = form.requestType === "Terrain" || form.propertyType === "land";

  function attributes(field: Field) {
    return {
      id: "contact-" + field,
      value: form[field],
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": errors[field] ? "contact-error-" + field : undefined,
    };
  }

  function fieldRow(field: Field, label: string, control: ReactNode, wide = false) {
    return <div className={wide ? styles.wideField : styles.field}>
      <Label htmlFor={"contact-" + field}>{label}</Label>
      {control}
      {errors[field] ? <p id={"contact-error-" + field} className={styles.error}>{errors[field]}</p> : null}
    </div>;
  }

  function text(field: Field, label: string, options: { placeholder?: string; type?: string; required?: boolean; wide?: boolean; maxLength?: number } = {}) {
    return fieldRow(field, label, <Input
      {...attributes(field)}
      onChange={(event) => update(field, event.target.value)}
      type={options.type ?? "text"}
      placeholder={options.placeholder}
      required={options.required}
      inputMode={field === "companySiren" ? "numeric" : undefined}
      maxLength={options.maxLength ?? 250}
    />, options.wide);
  }

  function number(field: Field, label: string, min = "0", step = "0.01") {
    return fieldRow(field, label, <Input {...attributes(field)} type="number" min={min} step={step} onChange={(event) => update(field, event.target.value)} />);
  }

  function select(field: Field, label: string, options: readonly Option[], disabled = false, currentLabel = form[field]) {
    const current = form[field];
    const showCurrent = current && !options.some(([code]) => code === current);
    return fieldRow(field, label, <select {...attributes(field)} disabled={disabled} onChange={(event) => update(field, event.target.value)}>
      {!["source", "assignedTo", "requestType"].includes(field) || !current ? <option value="">À préciser</option> : null}
      {showCurrent ? <option value={current}>{currentLabel}</option> : null}
      {options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select>);
  }

  const sourceOptions = Object.entries(contactSourceLabels);
  const ownerOptions = [["UNASSIGNED", canAssign ? "Non attribué" : "Votre compte"] as const, ...team.filter((member) => member.isActive).map((member) => [member.id, member.fullName ?? member.email] as const)];

  return <div className={styles.columns}>
    <div className={styles.column}>
      <Section id={sectionId("coordinates")} title="Coordonnées" help="Les informations nécessaires pour joindre le contact.">
        <div className={styles.pairs}>
          {text("firstName", "Prénom", { placeholder: "Ex. Camille" })}
          {text("lastName", "Nom *", { placeholder: "Ex. Martin", required: true })}
          {text("email", "Email", { placeholder: "prospect@email.fr", type: "email" })}
          {text("phone", "Téléphone *", { placeholder: "06 00 00 00 00", type: "tel", required: true, maxLength: 40 })}
          {text("address", "Numéro et rue", { placeholder: "Ex. 12 rue des Oliviers", wide: true })}
          <ContactPostalCityFields id="contact-address" postalCode={form.postalCode} city={form.addressCity}
            autofill={autofillAddress}
            postalLabel="Code postal de l’adresse" cityLabel="Commune de l’adresse"
            postalError={errors.postalCode} cityError={errors.addressCity}
            onPostalCodeChange={(value) => update("postalCode", value)} onCityChange={(value) => update("addressCity", value)} />
          <label className={styles.check}>
            <input type="checkbox" checked={form.residenceAddress === "same"} onChange={(event) => update("residenceAddress", event.target.checked ? "same" : "different")} />
            La résidence actuelle est à cette adresse
          </label>
          {form.residenceAddress !== "same" && text("currentResidence", "Adresse de résidence actuelle", { wide: true })}
          {text("contactPreference", "Préférence de contact", { placeholder: "À préciser" })}
          {text("personalSituation", "Situation personnelle", { placeholder: "À préciser" })}
          {text("profession", "Profession", { wide: true })}
        </div>
      </Section>

      <Section id={sectionId("project")} title="Projet immobilier" help="Demande initiale, secteur et critères du bien.">
        <div className={styles.pairs}>
          {select("requestType", "Type de demande", contactRequestTypes.map((name) => [name, name]))}
          {searching && (form.requestType === "Terrain"
            ? <div className={styles.field}><Label htmlFor="contact-propertyType">Type de bien recherché</Label><Input id="contact-propertyType" value="Terrain" readOnly /></div>
            : select("propertyType", "Type de bien recherché", Object.entries(propertyTypeLabels)))}
          {searching
            ? <ContactPostalCityFields id="contact-search" postalCode={form.searchPostalCode} city={form.city}
                autofill={autofillSearch}
                postalLabel="Code postal recherché" cityLabel="Commune recherchée"
                postalError={errors.searchPostalCode} cityError={errors.city}
                onPostalCodeChange={(value) => update("searchPostalCode", value)} onCityChange={(value) => update("city", value)} />
            : text("city", "Commune du projet")}
          {searching && number("minBudget", "Budget minimal (€)")}
          {number("estimatedBudget", searching ? "Budget maximal (€)" : "Budget estimé (€)")}
          {searching && number("minSurface", land ? "Surface minimale du terrain (m²)" : "Surface minimale (m²)", "0.01")}
          {searching && (land
            ? <>{select("constructibility", "Terrain constructible", landPreferences)}{select("servicing", "Terrain viabilisé", landPreferences)}</>
            : number("minRooms", "Nombre minimal de pièces", "1", "1"))}
          {searching && <label className={styles.check}>
            <input type="checkbox" checked={form.purchaseMode === "company"} onChange={(event) => update("purchaseMode", event.target.checked ? "company" : "personal")} />
            Achat en société
          </label>}
          {searching && form.purchaseMode === "company" && <>
            {text("companyName", "Nom de la société *", { required: true })}
            {text("companySiren", "SIREN (facultatif)")}
          </>}
        </div>
      </Section>

      <Section title="Description du projet">
        <div className={styles.field}>
          <Label htmlFor="contact-message" className="sr-only">Description du projet</Label>
          <Textarea {...attributes("message")} maxLength={4000} placeholder="Besoin exprimé, budget, délai, informations utiles…" onChange={(event) => update("message", event.target.value)} />
          {errors.message && <p id="contact-error-message" className={styles.error}>{errors.message}</p>}
        </div>
      </Section>
    </div>

    <div className={styles.column} id={sectionId("commercial")} tabIndex={-1}>
      <section className={styles.score}>
        <h3 className="text-lg leading-6 font-semibold">Score d’intérêt estimé</h3>
        <output className="flex items-baseline gap-2"><strong className="text-[32px] leading-9">{score ?? "—"}</strong> / 100</output>
        <progress className={styles.progress} max={100} value={score ?? undefined} aria-label="Score d’intérêt estimé" />
        <p className="text-[13px] leading-[18px]">{score === null ? "Score non renseigné. " : ""}Les critères non renseignés comptent pour 0 point.</p>
        {penaltyPoints < 0 && <p className="text-[13px]">{penaltyPoints} points liés aux freins déclarés.</p>}
      </section>
      <Section title="Attribution" help="L’origine du contact et son responsable.">
        {select("source", "Source du contact", sourceOptions, false, contactSourceLabel(form.source))}
        {select("assignedTo", "Vendeur responsable", ownerOptions, !canAssign, "Conseiller indisponible")}
      </Section>
      <Section title="Qualification" help="L’état et l’échéance du projet.">
        {select("priority", "Priorité", [["low", "Basse"], ["normal", "Normale"], ["high", "Haute"], ["urgent", "Urgente"]])}
        {select("projectStage", "Stade du projet", projectStages)}
        {select("projectTimeline", "Délai du projet", projectTimelines)}
        {select("projectState", "État d’avancement déclaré", projectStates)}
        {select("projectBlocker", "Frein principal déclaré", projectBlockers)}
      </Section>
    </div>
  </div>;
}
