"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { emptyContactForm, validateManualContactPayload, type ContactFormState } from "@/lib/contact-creation";
import type { AdminTeamMember, ContactLead } from "@/types/crm";
import { rivieraPrimaryButtonClass, rivieraSecondaryButtonClass } from "./crm-riviera-ui";
import { ContactFormFields } from "./contact-form-fields";
import styles from "./contact-form-dialog.module.css";

const sections = [
  ["coordinates", "Coordonnées", "Coordonnées"],
  ["project", "Projet et description", "Projet"],
  ["commercial", "Suivi commercial", "Suivi"],
] as const;

function revealInForm(body: HTMLElement, target: HTMLElement, alignStart = false) {
  const area = body.getBoundingClientRect();
  const field = target.getBoundingClientRect();
  const padding = parseFloat(window.getComputedStyle(body).scrollPaddingTop) || 0;
  const above = field.top - area.top - padding;
  const below = field.bottom - area.bottom + padding;
  const offset = alignStart || above < 0 ? above : Math.max(0, below);
  const smooth = alignStart && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (offset) body.scrollBy({ top: offset, behavior: smooth ? "smooth" : "instant" });
}

export type ContactFormInitial = {
  form: ContactFormState;
  searchId: string | null;
  score: number | null;
  name: string;
  updatedAt?: string;
};

export function ContactFormDialog({
  id, initial, loadingError, onRetry, connected, team, canAssign, onClose, onSaved, returnFocusTo,
}: {
  id?: string;
  initial?: ContactFormInitial;
  loadingError?: string;
  onRetry?: () => void;
  connected: boolean;
  team: AdminTeamMember[];
  canAssign: boolean;
  onClose: () => void;
  onSaved: (contact: ContactLead) => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const identity = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const focusedBeforeConfirmation = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const [draft, setDraft] = useState<Partial<ContactFormState>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const baseline = initial?.form ?? emptyContactForm;
  const form = { ...baseline, ...draft };
  const changed = (Object.keys(draft) as (keyof ContactFormState)[]).filter((field) => form[field] !== baseline[field]);
  const ready = !id || Boolean(initial);
  const title = id ? initial ? "Modifier la fiche de " + initial.name : "Modifier le contact" : "Créer un nouveau contact";
  const validation = validateManualContactPayload(form, initial?.form.requestType);
  const showSummary = summary || Object.values(errors).find(Boolean);
  const sectionId = (section: typeof sections[number][0]) => identity + "-" + section;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTarget = returnFocusTo?.current ?? previous;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    element.showModal();
    const viewport = window.visualViewport;
    function fitViewport() {
      if (!element || !viewport || viewport.scale > 1) return;
      element.style.setProperty("--contact-viewport-height", viewport.height + "px");
      element.style.setProperty("--contact-viewport-top", viewport.offsetTop + "px");
      element.toggleAttribute("data-short-viewport", viewport.height <= 600);
      const active = document.activeElement;
      if (body.current && active instanceof HTMLElement && active.matches("input, textarea, select") && body.current.contains(active)) {
        revealInForm(body.current, active);
      }
    }
    fitViewport();
    viewport?.addEventListener("resize", fitViewport);
    viewport?.addEventListener("scroll", fitViewport);
    return () => {
      viewport?.removeEventListener("resize", fitViewport);
      viewport?.removeEventListener("scroll", fitViewport);
      root.style.overflow = previousOverflow;
      element.close();
      if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);

  useEffect(() => {
    if (ready && document.activeElement === closeButton.current) {
      dialog.current?.querySelector<HTMLElement>("#contact-firstName")?.focus({ preventScroll: true });
    }
  }, [ready]);

  useEffect(() => {
    if (confirmDiscard) keepButton.current?.focus();
  }, [confirmDiscard]);

  function update(field: keyof ContactFormState, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function cancelDiscard() {
    setConfirmDiscard(false);
    window.requestAnimationFrame(() => {
      const previous = focusedBeforeConfirmation.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      else closeButton.current?.focus();
    });
  }

  function requestClose() {
    if (pending.current) return;
    if (confirmDiscard) {
      cancelDiscard();
    } else if (changed.length) {
      focusedBeforeConfirmation.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirmDiscard(true);
    } else {
      onClose();
    }
  }

  function focusError() {
    window.requestAnimationFrame(() => {
      const invalid = dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      invalid?.focus({ preventScroll: true });
      if (body.current && invalid) revealInForm(body.current, invalid);
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !ready || confirmDiscard) return;
    setErrors({});
    setSummary("");
    if (id && !changed.length) {
      onClose();
      return;
    }
    if (Object.keys(validation.fieldErrors).length) {
      setErrors(validation.fieldErrors);
      focusError();
      return;
    }
    if (!connected) {
      setSummary("Connexion indisponible. Réessayez lorsque le CRM est de nouveau connecté.");
      return;
    }
    pending.current = true;
    setSaving(true);
    try {
      const response = await fetch("/api/admin/leads", {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id
          ? { id, table: "contacts", contactForm: form, changedFields: changed, searchId: initial?.searchId ?? null }
          : form),
      });
      const result = await response.json() as { contact?: ContactLead; lead?: ContactLead; message?: string; fieldErrors?: Record<string, string> };
      const contact = id ? result.lead : result.contact;
      if (!response.ok || !contact) {
        setErrors(result.fieldErrors ?? {});
        setSummary(result.message ?? "L’enregistrement a échoué. Réessayez.");
        if (result.fieldErrors) focusError();
        return;
      }
      onSaved(contact);
      onClose();
    } catch {
      setSummary("Le CRM est inaccessible. Vérifiez votre connexion, puis réessayez.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  function goTo(section: typeof sections[number][0]) {
    const target = document.getElementById(sectionId(section));
    target?.focus({ preventScroll: true });
    if (body.current && target) revealInForm(body.current, target, true);
  }

  function containTabFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]")].filter(
      (control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length > 0,
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={identity + "-title"} aria-describedby={identity + "-description"}
    onCancel={(event) => { event.preventDefault(); requestClose(); }} onKeyDown={containTabFocus}>
    <form className={styles.form} noValidate aria-busy={saving} onSubmit={submit}>
      <header className={styles.header}>
        <div className="min-w-0">
          <h2 id={identity + "-title"} aria-label={title} className={styles.title}>
            <span className={styles.fullTitle}>{title}</span>
            <span className={styles.compactTitle} aria-hidden="true">{id ? "Modifier le contact" : "Nouveau contact"}</span>
          </h2>
          <p id={identity + "-description"} className={styles.description}>{id ? "Mettez à jour ses coordonnées et les critères de son projet." : "Renseignez ses coordonnées, puis précisez son projet immobilier."}</p>
          {initial?.updatedAt && <p className={styles.help + " " + styles.updated}>Dernière modification le {new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(initial.updatedAt))}</p>}
        </div>
        <Button ref={closeButton} type="button" aria-label="Fermer le formulaire" disabled={saving} onClick={requestClose} className={rivieraSecondaryButtonClass + " " + styles.close}>
          <span className={styles.longLabel}>Fermer</span><X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      {ready && <nav aria-label="Rubriques du formulaire" className={styles.quick}>
        {sections.map(([key, full, short]) => <button key={key} type="button" disabled={saving || confirmDiscard} onClick={() => goTo(key)}>
          <span className={styles.longLabel}>{full}</span><span className={styles.shortLabel}>{short}</span>
        </button>)}
      </nav>}
      <div ref={body} className={styles.body}>
        {ready ? <fieldset disabled={saving || confirmDiscard} className="min-w-0">
          <ContactFormFields form={form} update={update} errors={errors} team={team} canAssign={canAssign} sectionId={sectionId}
            autofillAddress={!id || changed.includes("postalCode")} autofillSearch={!id || changed.includes("searchPostalCode")}
            score={id ? initial?.score ?? null : validation.data.interestScore}
            penaltyPoints={id ? 0 : validation.data.penaltyPoints} />
        </fieldset> : loadingError ? <div role="alert" className="grid justify-items-start gap-3">
          <p className={styles.error}>{loadingError}</p><Button type="button" variant="outline" onClick={onRetry}>Réessayer</Button>
        </div> : <p role="status">Chargement de la fiche…</p>}
      </div>
      <footer className={styles.footer}>
        <div className={styles.footerText + (confirmDiscard || showSummary ? "" : " " + styles.footerHint)}>
          {confirmDiscard ? <p role="alert" className="text-sm font-semibold">Abandonner les modifications de ce formulaire ?</p>
            : showSummary ? <p role="alert" className={styles.error}>{summary || "Vérifiez les champs signalés."}</p>
            : <p className={styles.help}>* Nom et téléphone obligatoires</p>}
        </div>
        {saving && <span role="status" className="sr-only">Enregistrement en cours</span>}
        <div className={styles.actions}>
          {confirmDiscard ? <>
            <Button ref={keepButton} type="button" className={rivieraSecondaryButtonClass} onClick={cancelDiscard}>Continuer la saisie</Button>
            <Button type="button" className={rivieraPrimaryButtonClass} onClick={onClose}>Abandonner</Button>
          </> : <>
            <Button type="button" disabled={saving} className={rivieraSecondaryButtonClass} onClick={requestClose}>Annuler</Button>
            <Button type="submit" disabled={!ready || saving} className={rivieraPrimaryButtonClass}>
              {saving ? "Enregistrement…" : <><span className={styles.longLabel}>{id ? "Enregistrer les modifications" : "Enregistrer le contact"}</span><span className={styles.shortLabel}>Enregistrer</span></>}
            </Button>
          </>}
        </div>
      </footer>
    </form>
  </dialog>;
}
