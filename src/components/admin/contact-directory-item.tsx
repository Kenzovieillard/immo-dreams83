"use client";

import type { MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { contactRoleLabels, contactQualificationStatusLabels, hasRealEmail, projectTypeLabel } from "@/lib/crm";
import { isValidEmail } from "@/lib/lead-validation";
import { cn } from "@/lib/utils";
import type { AdminCrmLead, AdminTeamMember, ContactQualificationStatus, PipelineLead, PipelineTask } from "@/types/crm";
import { RivieraPanel, RivieraStatusBadge, rivieraPrimaryButtonClass, rivieraSecondaryButtonClass } from "./crm-riviera-ui";

export type ContactDirectoryAction = "overview" | "qualify" | "follow-up" | "assign";

export function qualificationTone(status: ContactQualificationStatus) {
  if (status === "QUALIFIED") return "success" as const;
  if (status === "TO_REVIEW") return "warning" as const;
  if (status === "NO_CONTACT" || status === "DUPLICATE") return "danger" as const;
  return "neutral" as const;
}

export function hasRealPhone(phone: string) {
  return phone.replace(/\D/g, "").length >= 8;
}

export function contactInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

export function formatContactDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return date.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
}

function activityLabel(lead: AdminCrmLead) {
  if (lead.lastContactedAt) return formatContactDate(lead.lastContactedAt);
  const date = new Date(lead.createdAt);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60_000));
  if (minutes < 60) return "Reçu il y a " + minutes + " min";
  if (minutes < 1440) return "Reçu il y a " + Math.floor(minutes / 60) + " h";
  return date.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
}

const muted = "text-[13px] leading-[18px] text-[var(--crm-riviera-text-secondary)] [overflow-wrap:anywhere]";
const price = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

type Props = {
  lead: AdminCrmLead;
  owner?: AdminTeamMember;
  project?: PipelineLead;
  task?: PipelineTask;
  followUp: boolean;
  canAssign: boolean;
  checked: boolean;
  onToggle: () => void;
  onOpen: (id: string, action?: ContactDirectoryAction) => void;
};

function openFromContactSurface(event: MouseEvent<HTMLElement>, { lead, onOpen }: Pick<Props, "lead" | "onOpen">) {
  const { target, currentTarget } = event;
  if (event.defaultPrevented || !(target instanceof Element) || target.closest("a, button, input, label")) return;
  const selection = window.getSelection();
  if (selection?.type === "Range" && currentTarget.contains(selection.anchorNode)) return;
  onOpen(lead.id);
}

function presentation({ lead, owner, project, task, followUp, canAssign }: Props) {
  const status = lead.qualificationStatus ?? "TO_REVIEW";
  const role = lead.contactRole && lead.contactRole !== "UNKNOWN" ? contactRoleLabels[lead.contactRole] : "Rôle à confirmer";
  const ready = status === "QUALIFIED" && lead.activeProspect && !!lead.contactRole && lead.contactRole !== "UNKNOWN" && !lead.pipelineLeadId;
  const badge = lead.archived ? "Archivé" : lead.pipelineLeadId ? "Dans le pipeline" : ready ? "Prêt pipeline" : contactQualificationStatusLabels[status];
  const budget = lead.estimatedBudget ?? project?.budgetMax ?? null;
  const action: ContactDirectoryAction = lead.archived ? "overview"
    : followUp || lead.status === "CONTACTED" ? "follow-up"
    : status === "TO_REVIEW" ? "qualify"
    : !owner && canAssign ? "assign"
    : task ? "follow-up" : "overview";
  return {
    project: role + " · " + (projectTypeLabel(lead.category) || "Projet à préciser"),
    budget: budget == null ? "À préciser" : price.format(budget),
    sector: lead.city || "Secteur à préciser",
    activity: activityLabel(lead),
    owner: owner?.fullName ?? owner?.email ?? (lead.assignedTo || project?.assignedTo ? "Conseiller indisponible" : "Non attribué"),
    tone: lead.archived || lead.pipelineLeadId ? "neutral" as const : qualificationTone(status),
    badge,
    action,
    actionLabel: { "follow-up": followUp || lead.status === "CONTACTED" ? "Relancer" : "Voir l’activité", qualify: "Qualifier", assign: "Attribuer", overview: "Voir la fiche" }[action],
  };
}

function ContactIdentity({ lead, onOpen, card = false }: Pick<Props, "lead" | "onOpen"> & { card?: boolean }) {
  const email = lead.email.trim();
  const mailto = hasRealEmail(email) && isValidEmail(email);
  const phone = (lead.phone.trim().startsWith("+") ? "+" : "") + lead.phone.replace(/\D/g, "");
  const method = mailto ? { href: "mailto:" + encodeURIComponent(email).replace(/%40/g, "@"), label: email, action: "Écrire à " }
    : hasRealPhone(phone) ? { href: "tel:" + phone, label: lead.phone, action: "Appeler " } : null;

  return <div className="flex min-w-0 items-start gap-3">
    <span aria-hidden="true" className={cn("mt-1 grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--crm-riviera-bg-accent)] text-xs font-semibold text-[var(--crm-riviera-text-action)]", card && "size-9 text-sm")}>{contactInitials(lead.name)}</span>
    <div className="min-w-0 [overflow-wrap:anywhere]">
      {card ? <h3 className="text-lg font-semibold leading-6">{lead.name}</h3>
        : <button type="button" className="rounded text-left text-sm font-semibold hover:underline" onClick={() => onOpen(lead.id)}>{lead.name}</button>}
      {method ? <a href={method.href} aria-label={method.action + lead.name + " : " + method.label}
        className="flex min-h-11 items-center rounded text-[13px] leading-[18px] text-[var(--crm-riviera-text-action)] hover:underline max-md:min-h-12">{method.label}</a>
        : <p className="mt-1 text-[13px] text-[var(--crm-riviera-status-danger)]">Non renseigné</p>}
    </div>
  </div>;
}

function Selection({ lead, checked, onToggle }: Pick<Props, "lead" | "checked" | "onToggle">) {
  return <label className="flex min-h-11 min-w-7 cursor-pointer items-center justify-center max-md:min-h-12 max-md:min-w-12">
    <input type="checkbox" className="size-4 accent-[var(--crm-riviera-bg-action)]" aria-label={"Sélectionner " + lead.name} checked={checked} onChange={onToggle} />
  </label>;
}

function Score({ lead }: Pick<Props, "lead">) {
  return <span className={cn(muted, "tabular-nums")}>{lead.interestScore == null ? "Non évalué" : lead.interestScore + " / 100"}</span>;
}

function NextAction({ item, props }: { item: ReturnType<typeof presentation>; props: Props }) {
  return <Button type="button"
    title={props.task?.title}
    className={cn(item.action === "follow-up" && props.followUp ? rivieraPrimaryButtonClass : rivieraSecondaryButtonClass, "h-auto min-h-12 py-2 md:min-h-11")}
    onClick={() => props.onOpen(props.lead.id, item.action)}>{item.actionLabel}</Button>;
}

export function ContactTableRow(props: Props) {
  const item = presentation(props);
  const { lead } = props;
  return <tr className="cursor-pointer text-[13px] hover:bg-[var(--crm-riviera-bg-canvas)]" onClick={(event) => openFromContactSurface(event, props)}>
    <td className="pl-2"><Selection {...props} /></td>
    <td className="px-2 py-2"><ContactIdentity {...props} /></td>
    <td className="px-2 py-2"><strong className="text-sm">{item.budget}</strong><p className={muted}>{item.project}</p></td>
    <td className="px-2 py-2 [overflow-wrap:anywhere]">{item.sector}</td>
    <td className="px-2 py-2"><RivieraStatusBadge tone={item.tone} className="max-w-full whitespace-normal">{item.badge}</RivieraStatusBadge><p className="mt-1"><Score lead={lead} /></p></td>
    <td className="px-2 py-2 [overflow-wrap:anywhere]">{item.owner}<p className={muted}>{item.activity}</p></td>
    <td className="px-2 py-2"><NextAction props={props} item={item} /></td>
  </tr>;
}

export function ContactCard(props: Props) {
  const item = presentation(props);
  return <RivieraPanel as="article" className="flex min-w-0 cursor-pointer flex-col gap-5 p-4 shadow-none hover:border-[var(--crm-riviera-bg-action)] md:min-h-[328px] md:p-5"
    onClick={(event) => openFromContactSurface(event, props)}>
    <div className="flex min-w-0 items-start justify-between gap-2">
      <ContactIdentity {...props} card />
      <Selection {...props} />
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <RivieraStatusBadge tone={item.tone} className="max-w-full whitespace-normal">{item.badge}</RivieraStatusBadge>
      <Score lead={props.lead} />
    </div>
    <div className="grid gap-1">
      <p className={muted}>{item.project}</p>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="text-lg leading-6 font-semibold">{item.budget}</p>
        <p className="text-[13px] leading-6 [overflow-wrap:anywhere]">{item.sector}</p>
      </div>
    </div>
    <div className={muted}>
      <p>Responsable · {item.owner}</p>
      <p>Activité · {item.activity}</p>
    </div>
    <div className={cn("mt-auto grid gap-2", item.action !== "overview" && "grid-cols-2")}>
      <Button type="button" className={cn(rivieraSecondaryButtonClass, "h-auto min-h-12 py-2 md:min-h-11")} onClick={() => props.onOpen(props.lead.id)}>Voir la fiche</Button>
      {item.action !== "overview" && <NextAction props={props} item={item} />}
    </div>
  </RivieraPanel>;
}
