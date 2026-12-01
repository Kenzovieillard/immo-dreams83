"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import Link from "next/link";
import { ContactPagination } from "./contact-pagination";
import { BentoGrid } from "./bento/bento-grid";
import { ContactCard, ContactTableRow, contactInitials, formatContactDate, hasRealPhone, qualificationTone, type ContactDirectoryAction } from "./contact-directory-item";
import { getContactPagination, type ContactPageSize } from "@/lib/contact-pagination";
import type { AdminRole } from "@/types/admin";
import { contactPermissions, contactsCsv, contactNeedsFollowUp, findContactDuplicate, getContactQueue, normalizeContactSearch } from "@/lib/contact-rules";
import { statisticsHref } from "@/lib/statistics";
import { completenessFields, type CompletenessField } from "@/lib/contact-completeness";
import { EditContactDialog } from "./edit-contact-dialog";
import type { ContactLead } from "@/types/crm";
import { CommercialDialog } from "@/components/commercial/commercial-design-ui";
import { ContactActivities, ContactProjects, ContactRelated, ContactTasks, ContactTaskDialog, ContactWorkspaceStatus, useContactWorkspace } from "./contact-workspace";
import {
  Archive,
  AlertTriangle,
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  Download,
  FileText,
  Mail,
  MapPin,
  MoreHorizontal,
  Phone,
  Plus,
  Save,
  Search,
  Target,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { projectBlockers, projectStages, projectStates, projectTimelines, readContactInterestInputs } from "@/lib/contact-creation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  contactQualificationStatuses,
  contactQualificationStatusLabels,
  contactRoleLabels,
  contactRoles,
  contactSourceLabel,
  hasRealEmail,
  leadStatusLabels,
  leadStatuses,
} from "@/lib/crm";
import { cn } from "@/lib/utils";
import type {
  Activity,
  AdminTeamMember,
  AdminCrmLead,
  ContactQualificationStatus,
  ContactInterestInputs,
  ContactRole,
  LeadStatus,
  PipelineLead,
  PipelineTask,
} from "@/types/crm";
import type { Property } from "@/data/properties";
import {
  RivieraPanel,
  RivieraStatusBadge,
  rivieraPrimaryButtonClass,
  rivieraSecondaryButtonClass,
} from "./crm-riviera-ui";

type ContactFilter = "ALL" | ReturnType<typeof getContactQueue>;
type RoleFilter = "ALL" | ContactRole;
type BudgetFilter = "ALL" | "UNDER_300K" | "300K_700K" | "OVER_700K" | "UNKNOWN";
type ContactView = "list" | "cards";
type ContactDetailTab = "overview" | "project" | "activities" | "properties" | "visits" | "documents";
type ContactActionResult = { ok: boolean; message: string };


export type ContactDirectoryCommands = { exportCurrent: () => void; reviewDuplicates: () => void };

function observeContactWidth(onChange: () => void) {
  const queries = [window.matchMedia("(min-width: 768px)"), window.matchMedia("(min-width: 1440px)")];
  queries.forEach((query) => query.addEventListener("change", onChange));
  return () => queries.forEach((query) => query.removeEventListener("change", onChange));
}

function contactWidth() {
  if (window.matchMedia("(min-width: 1440px)").matches) return "wide";
  return window.matchMedia("(min-width: 768px)").matches ? "medium" : "mobile";
}

function exportContacts(leads: AdminCrmLead[]) {
  const blob = new Blob([contactsCsv(leads)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `contacts-immo-dreams-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function ContactMethod({
  valid,
  icon,
  label,
}: {
  valid: boolean;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-16 items-start gap-2 rounded-2xl p-3 text-sm font-semibold",
        valid
          ? "bg-[var(--crm-riviera-bg-accent)] text-[var(--crm-riviera-text-primary)]"
          : "border border-[var(--crm-riviera-status-danger)] bg-[var(--crm-riviera-bg-surface)] text-[var(--crm-riviera-status-danger)]"
      )}
    >
      {valid ? <Check className="mt-0.5 size-4 shrink-0" /> : <X className="mt-0.5 size-4 shrink-0" />}
      <span className="grid gap-1">
        <span className="inline-flex items-center gap-1.5">{icon}{label}</span>
        <span className="text-xs font-normal">{valid ? "Renseigné" : "À compléter"}</span>
      </span>
    </div>
  );
}

export function CrmRivieraContacts({
  leads,
  setLeads,
  connected,
  search,
  onSearchChange,
  selectedContactId,
  onSelectedContactChange,
  pendingId,
  feedback,
  onSaveQualification,
  onCreateProspect,
  onPersist,
  onOpenPipeline,
  onCreateContact,
  activities,
  pipelineLeads,
  pipelineTasks,
  properties,
  team,
  userRole = "READ_ONLY",
  onDataChanged,
  initialQueue,
  initialOwner,
  initialMissing,
  onFormSaved,
  directoryCommandsRef,
}: {
  onDataChanged?: () => Promise<void> | void;
  initialQueue?: string;
  initialOwner?: string;
  initialMissing?: string;
  onFormSaved: (contact: ContactLead) => void;
  directoryCommandsRef?: RefObject<ContactDirectoryCommands | null>;
  userRole?: AdminRole;
  leads: AdminCrmLead[];
  setLeads: React.Dispatch<React.SetStateAction<AdminCrmLead[]>>;
  connected: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  selectedContactId: string | null;
  onSelectedContactChange: (id: string | null) => void;
  pendingId: string | null;
  feedback: string;
  onSaveQualification: (lead: AdminCrmLead) => Promise<void>;
  onCreateProspect: (lead: AdminCrmLead) => Promise<void>;
  onPersist: (lead: AdminCrmLead, updates: Partial<AdminCrmLead>) => Promise<boolean>;
  onOpenPipeline: () => void;
  onCreateContact: () => void;
  activities: Activity[];
  pipelineLeads: PipelineLead[];
  pipelineTasks: PipelineTask[];
  properties: Property[];
  team: AdminTeamMember[];
}) {
  const queueValues: Record<string, ContactFilter> = {
    new: "NEW", qualify: "TO_REVIEW", "follow-up": "FOLLOW_UP", qualified: "QUALIFIED", archived: "ARCHIVED",
  };
  const [qualificationFilter, setQualificationFilter] = useState<ContactFilter>(() =>
    initialQueue && Object.hasOwn(queueValues, initialQueue) ? queueValues[initialQueue] : "ALL",
  );
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [ownerFilter, setOwnerFilter] = useState(initialOwner ?? "ALL");
  const [sectorFilter, setSectorFilter] = useState("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [budgetFilter, setBudgetFilter] = useState<BudgetFilter>("ALL");
  const [missingField, setMissingField] = useState<CompletenessField | "">(
    () => completenessFields.find(([field]) => field === initialMissing)?.[0] ?? "",
  );
  const [missingAttempt, setMissingAttempt] = useState(0);
  const [missingResult, setMissingResult] = useState<{
    field: CompletenessField;
    leads: AdminCrmLead[];
    attempt: number;
    ids: Set<string> | null;
  } | null>(null);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(Boolean(initialMissing));
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOwner, setBulkOwner] = useState("UNASSIGNED");
  const [bulkPending, setBulkPending] = useState(false);
  const [viewChoice, setView] = useState<ContactView | null>(null);
  const width = useSyncExternalStore(observeContactWidth, contactWidth, () => "mobile" as const);
  const view = width === "mobile" ? "cards" : viewChoice ?? (width === "wide" ? "list" : "cards");
  const [detailEntry, setDetailEntry] = useState<{ id: string; action: ContactDirectoryAction } | null>(null);
  const directoryScroll = useRef<number | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [contactsPerPage, setContactsPerPage] = useState<ContactPageSize>(20);
  const normalizedSearch = normalizeContactSearch(search);
  const phoneSearch = /^[+\d\s().-]+$/.test(search) ? search.replace(/\D/g, "") : "";
  const permissions = contactPermissions(userRole);
  const [bulkFeedback, setBulkFeedback] = useState("");
  const [sortByName, setSortByName] = useState(false);
  const [archiveOnly, setArchiveOnly] = useState(initialQueue === "archive-review");
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  function resetFilters() { setArchiveOnly(false); setDuplicatesOnly(false); onSearchChange(""); setQualificationFilter("ALL"); setRoleFilter("ALL"); setOwnerFilter("ALL"); setSectorFilter("ALL"); setSourceFilter("ALL"); setBudgetFilter("ALL"); setMissingField(""); setPage(1); }
  useEffect(() => {
    if (!missingField) return;
    const controller = new AbortController();
    const field = missingField;
    async function loadMissingContacts() {
      try {
        const response = await fetch(`/api/admin/contacts/completeness?champ=${field}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Impossible de charger les contacts à compléter.");
        const { ids } = await response.json() as { ids: string[] };
        if (!controller.signal.aborted) setMissingResult({ field, leads, attempt: missingAttempt, ids: new Set(ids) });
      } catch {
        if (!controller.signal.aborted) setMissingResult({ field, leads, attempt: missingAttempt, ids: null });
      }
    }
    void loadMissingContacts();
    return () => controller.abort();
  }, [missingField, leads, missingAttempt]);
  const currentMissingResult = missingResult?.field === missingField && missingResult.leads === leads && missingResult.attempt === missingAttempt
    ? missingResult
    : null;
  const missingIds = currentMissingResult?.ids;
  const [queueTime, setQueueTime] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setQueueTime(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const followUpIds = useMemo(() => new Set(leads.filter(lead => contactNeedsFollowUp(lead.id, pipelineLeads.filter(item => item.contactId === lead.id).map(item => item.id), pipelineTasks, queueTime)).map(lead => lead.id)), [leads, pipelineLeads, pipelineTasks, queueTime]);

  const contacts = useMemo(
    () => leads.filter((lead) => lead.kind === "contacts"),
    [leads]
  );
  const activeContacts = useMemo(() => contacts.filter((lead) => !lead.archived), [contacts]);
  const queues = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, getContactQueue(contact, followUpIds.has(contact.id), queueTime)])),
    [contacts, followUpIds, queueTime],
  );
  const archiveSuggestionsCount = activeContacts.filter((lead) => lead.archiveSuggestion).length;
  const sectors = useMemo(() => Array.from(new Set(activeContacts.map((lead) => lead.city).filter(Boolean))).sort(), [activeContacts]);
  const sources = useMemo(() => Array.from(new Set(activeContacts.map((lead) => lead.contactSource).filter(Boolean))).sort(), [activeContacts]);
  const pipelineByContact = useMemo(() => new Map(pipelineLeads.filter((item) => item.contactId).map((item) => [item.contactId!, item])), [pipelineLeads]);
  const visibleContacts = useMemo(
    () =>
      contacts
        .filter((lead) => {
          const haystack = normalizeContactSearch(`${lead.name} ${lead.email} ${lead.phone} ${lead.city} ${lead.category}`);
          const matchesStatus = qualificationFilter === "ALL"
            ? !lead.archived
            : queues.get(lead.id) === qualificationFilter;
          const pipelineLead = pipelineByContact.get(lead.id);
          const budget = lead.estimatedBudget ?? pipelineLead?.budgetMax ?? null;
          const matchesBudget = budgetFilter === "ALL" ||
            (budgetFilter === "UNKNOWN" && budget == null) ||
            (budgetFilter === "UNDER_300K" && budget != null && budget < 300000) ||
            (budgetFilter === "300K_700K" && budget != null && budget >= 300000 && budget <= 700000) ||
            (budgetFilter === "OVER_700K" && budget != null && budget > 700000);
          return (
            (!normalizedSearch || haystack.includes(normalizedSearch) || Boolean(phoneSearch && lead.phone.replace(/\D/g, "").includes(phoneSearch))) &&
            matchesStatus &&
            (!missingField || Boolean(missingIds?.has(lead.id))) &&
            (!archiveOnly || Boolean(lead.archiveSuggestion)) &&
            (!duplicatesOnly || Boolean(findContactDuplicate(lead, contacts))) &&
            (roleFilter === "ALL" || lead.contactRole === roleFilter) &&
            (ownerFilter === "ALL" || (ownerFilter === "UNASSIGNED" ? !lead.assignedTo : lead.assignedTo === ownerFilter)) &&
            (sectorFilter === "ALL" || lead.city === sectorFilter) &&
            (sourceFilter === "ALL" || lead.contactSource === sourceFilter) &&
            matchesBudget
          );
        })
        .sort((first, second) => {
          if (sortByName) return first.name.localeCompare(second.name, "fr");
          const scoreDifference = (second.interestScore ?? 0) - (first.interestScore ?? 0);
          return (archiveOnly ? -scoreDifference : scoreDifference)
            || Date.parse(second.createdAt) - Date.parse(first.createdAt);
        }),
    [contacts, normalizedSearch, phoneSearch, qualificationFilter, roleFilter, ownerFilter, sectorFilter, sourceFilter, budgetFilter, missingField, missingIds, pipelineByContact, queues, sortByName, archiveOnly, duplicatesOnly]
  );

  useImperativeHandle(directoryCommandsRef, () => ({
    exportCurrent: () => { if (permissions.canExport) exportContacts(visibleContacts); },
    reviewDuplicates: () => {
      setDuplicatesOnly(true);
      setAdvancedFiltersOpen(true);
      setPage(1);
      window.scrollTo({ top: 0 });
    },
  }), [permissions.canExport, visibleContacts]);

  const teamById = useMemo(() => new Map(team.map((member) => [member.id, member])), [team]);
  const pipelineById = useMemo(() => new Map(pipelineLeads.map((project) => [project.id, project])), [pipelineLeads]);
  const activeTasks = useMemo(() => pipelineTasks.filter((task) => !task.completedAt && task.status !== "CANCELLED" && task.status !== "COMPLETED")
    .sort((a, b) => Date.parse(a.dueAt ?? "9999-12-31") - Date.parse(b.dueAt ?? "9999-12-31")), [pipelineTasks]);

  const selectedContact =
    contacts.find((lead) => lead.id === selectedContactId) ?? null;
  const duplicateCandidate = selectedContact ? findContactDuplicate(selectedContact, contacts) : null;

  const metrics = {
    toReview: activeContacts.filter((lead) => queues.get(lead.id) === "TO_REVIEW").length,
    new: activeContacts.filter((lead) => queues.get(lead.id) === "NEW").length,
    followUp: activeContacts.filter((lead) => queues.get(lead.id) === "FOLLOW_UP").length,
    qualified: activeContacts.filter((lead) => queues.get(lead.id) === "QUALIFIED").length,
    archived: contacts.filter((lead) => lead.archived).length,
  };

  const { currentPage, start, end } = getContactPagination(visibleContacts.length, page, contactsPerPage);
  const paginatedContacts = visibleContacts.slice(
    start,
    end
  );

  function openContact(id: string, action: ContactDirectoryAction = "overview") {
    directoryScroll.current = window.scrollY;
    setDetailEntry({ id, action });
    onSelectedContactChange(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function closeContact() {
    onSelectedContactChange(null);
    setDetailEntry(null);
    const position = directoryScroll.current;
    if (position != null) window.requestAnimationFrame(() => window.scrollTo({ top: position, behavior: "instant" }));
    void onDataChanged?.();
  }

  function changePage(nextPage: number) {
    setPage(nextPage);
    if (results.current && results.current.getBoundingClientRect().top < 80) {
      results.current.scrollIntoView({ block: "start" });
    }
  }

  function selectFilter(filter: ContactFilter) {
    setArchiveOnly(false);
    if (filter === "ARCHIVED") setMissingField("");
    setQualificationFilter(filter);
    setPage(1);
    onSelectedContactChange(null);
  }

  async function runContactAction(
    action: "merge-contacts" | "ignore-duplicate" | "delete-contact",
    primary: AdminCrmLead,
    secondary?: AdminCrmLead
  ): Promise<ContactActionResult> {
    if (!connected) {
      if (action === "merge-contacts" && secondary) {
        setLeads((current) => current.map((item) => item.id === secondary.id ? { ...item, archived: true, canonicalContactId: primary.id, dedupeStatus: "MERGED" } : item));
      } else if (action === "ignore-duplicate") {
        setLeads((current) => current.map((item) => item.id === primary.id || item.id === secondary?.id ? { ...item, dedupeStatus: "IGNORED" } : item));
      } else if (action === "delete-contact") {
        setLeads((current) => current.filter((item) => item.id !== primary.id));
      }
      return { ok: true, message: "Action conservée dans cette session locale." };
    }

    const response = await fetch("/api/admin/leads", {
      method: action === "delete-contact" ? "DELETE" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === "delete-contact"
        ? { id: primary.id, confirmation: true }
        : { table: "contacts", id: primary.id, action, secondaryContactId: secondary?.id }),
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) as { message?: string } | null : null;
    if (!response?.ok) return { ok: false, message: payload?.message ?? "Cette action n'a pas pu être réalisée." };

    if (action === "merge-contacts" && secondary) {
      setLeads((current) => current.map((item) => item.id === secondary.id ? { ...item, archived: true, canonicalContactId: primary.id, dedupeStatus: "MERGED" } : item));
      await onDataChanged?.();
    } else if (action === "ignore-duplicate") {
      setLeads((current) => current.map((item) => item.id === primary.id || item.id === secondary?.id ? { ...item, dedupeStatus: "IGNORED" } : item));
    } else {
      setLeads((current) => current.filter((item) => item.id !== primary.id));
    }
    return { ok: true, message: payload?.message ?? "Action réalisée." };
  }

  const selectedContacts = contacts.filter((lead) => selectedIds.includes(lead.id));

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function runBulk(action: (lead: AdminCrmLead) => Promise<boolean>) {
    if (bulkPending) return;
    setBulkPending(true);
    const failed: string[] = [];
    try {
      for (const lead of selectedContacts) {
        try { if (!await action(lead)) failed.push(lead.id); }
        catch { failed.push(lead.id); }
      }
      setSelectedIds(failed);
      setBulkFeedback(`${selectedContacts.length - failed.length} action(s) réussie(s).${failed.length ? ` ${failed.length} échec(s), contacts conservés dans la sélection pour réessayer.` : ""}`);
    } finally { setBulkPending(false); }
  }
  async function applyBulkOwner() {
    if (permissions.canAssign) await runBulk(lead => onPersist(lead, { assignedTo: bulkOwner === "UNASSIGNED" ? null : bulkOwner }));
  }
  async function archiveSelected() {
    if (permissions.canWrite) await runBulk(lead => onPersist(lead, { archived: qualificationFilter !== "ARCHIVED" }));
  }
  async function deleteSelected() {
    if (!permissions.canDelete || !window.confirm(`Supprimer définitivement ${selectedContacts.length} contact(s) ?`)) return;
    await runBulk(async lead => (await runContactAction("delete-contact", lead)).ok);
  }

  function renderDirectoryItem(lead: AdminCrmLead) {
    const project = pipelineByContact.get(lead.id) ?? pipelineById.get(lead.pipelineLeadId ?? "");
    const owner = teamById.get(lead.assignedTo ?? project?.assignedTo ?? "");
    const task = activeTasks.find((item) => item.contactId === lead.id || (project && item.leadId === project.id));
    const props = { lead, owner, project, task, followUp: followUpIds.has(lead.id),
      canAssign: permissions.canAssign && connected, checked: selectedIds.includes(lead.id), onToggle: () => toggleSelected(lead.id), onOpen: openContact };
    if (view === "list") return <ContactTableRow key={lead.id} {...props} />;
    return <div key={lead.id} className="grid min-w-0 md:col-span-3 lg:col-span-6 xl:col-span-4"><ContactCard {...props} /></div>;
  }
  const filterItems: Array<{ value: ContactFilter; label: string; count: number }> = [
    { value: "ALL", label: "Tous", count: activeContacts.length },
    { value: "NEW", label: "Nouveaux", count: metrics.new },
    { value: "TO_REVIEW", label: "À qualifier", count: metrics.toReview },
    { value: "FOLLOW_UP", label: "À relancer", count: metrics.followUp },
    { value: "QUALIFIED", label: "Qualifiés", count: metrics.qualified },
    { value: "ARCHIVED", label: "Archivés", count: metrics.archived },
  ];

  const archiveFilter = <Button type="button" variant="ghost" aria-pressed={archiveOnly}
    className="min-h-11 shrink-0 text-[var(--crm-riviera-text-action)]"
    onClick={() => { setArchiveOnly(!archiveOnly); setQualificationFilter("ALL"); setSortByName(false); setPage(1); }}>
    Archivage à examiner ({archiveSuggestionsCount})
  </Button>;

  return (
    <div className="grid gap-4 md:gap-5">
      <div className={cn("hidden flex-wrap items-center justify-between gap-4 md:flex", selectedContact && "md:hidden")}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[32px] leading-10 font-bold tracking-tight">Contacts</h2>
            <span className="rounded-lg bg-[var(--crm-riviera-bg-surface)] px-3 py-2 text-xs tabular-nums">{activeContacts.length} contacts</span>
          </div>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--crm-riviera-text-secondary)]">Qualifier, dédupliquer et transformer les contacts.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={statisticsHref("contacts")} aria-label="Statistiques des contacts" className={cn(rivieraSecondaryButtonClass, "inline-flex items-center")}>Statistiques</Link>
          <Button type="button" className={rivieraSecondaryButtonClass} disabled={!permissions.canExport} onClick={() => exportContacts(visibleContacts)}>Exporter</Button>
          <Button type="button" className={rivieraPrimaryButtonClass} disabled={!permissions.canWrite || !connected} onClick={onCreateContact}><Plus className="size-4" /> Nouveau contact</Button>
        </div>
      </div>

      <BentoGrid className={cn("grid-cols-2 gap-3 md:grid-cols-6 lg:grid-cols-12", selectedContact && "hidden")}>
        {([
          ["TO_REVIEW", metrics.toReview, "À qualifier", "Compléter les informations"],
          ["FOLLOW_UP", metrics.followUp, "À relancer", "Reprendre contact"],
          ["NEW", metrics.new, "Nouveaux", "Découvrir les contacts"],
        ] as const).map(([key, count, label, help]) => (
          <button key={key} type="button" aria-label={"Priorité : " + label + ", " + count} aria-pressed={qualificationFilter === key}
            onClick={() => selectFilter(key)}
            className={cn("min-w-0 min-h-[62px] rounded-2xl border border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-surface)] px-3 py-2 text-left md:col-span-2 md:min-h-[76px] md:px-4 lg:col-span-4",
              key === "NEW" && "hidden md:block",
              (qualificationFilter === key || (qualificationFilter === "ALL" && key === "TO_REVIEW")) && "bg-[var(--crm-riviera-bg-accent)]")}>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="text-[32px] leading-9 tabular-nums text-[var(--crm-riviera-text-action)]">{count}</strong>
              <span className="min-w-0"><span className="block text-[13px] font-semibold">{label}</span><span className="hidden text-[13px] leading-[18px] text-[var(--crm-riviera-text-secondary)] md:block">{help}</span></span>
            </span>
          </button>
        ))}
      </BentoGrid>

      <div className="grid min-w-0 gap-4">
        <RivieraPanel className={cn("grid content-start max-md:overflow-visible max-md:border-0 max-md:bg-transparent max-md:shadow-none", selectedContact && "hidden")}>
          <div className="grid min-w-0 gap-3 md:border-b md:border-[var(--crm-riviera-border-default)] md:p-4">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div className="relative min-w-0 flex-[1_1_10rem]">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--crm-riviera-text-action)]" />
                <Input value={search} onChange={(event) => { onSearchChange(event.target.value); setPage(1); }}
                  placeholder={width === "mobile" ? "Rechercher…" : "Rechercher un nom, email, téléphone…"} aria-label="Rechercher un contact"
                  className="h-12 rounded-xl bg-[var(--crm-riviera-bg-surface)] pl-9 text-base md:h-11 md:bg-[var(--crm-riviera-bg-canvas)] md:text-sm" />
              </div>
              <div className={cn("order-1 min-w-0 grid-cols-2 gap-2 md:order-none md:flex md:w-auto", advancedFiltersOpen ? "grid w-full" : "hidden")}>
              <Select value={roleFilter} onValueChange={(value) => { setRoleFilter(value as RoleFilter); setPage(1); }}>
                <SelectTrigger className="h-11 w-full min-w-0 rounded-lg md:w-36" aria-label="Filtrer par rôle">
                  <SelectValue>{roleFilter === "ALL" ? "Tous les rôles" : contactRoleLabels[roleFilter]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Tous les rôles</SelectItem>
                  {contactRoles.map((role) => <SelectItem key={role} value={role}>{contactRoleLabels[role]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={ownerFilter} onValueChange={(value) => { if (value) setOwnerFilter(value); setPage(1); }}>
                <SelectTrigger className="h-11 w-full min-w-0 rounded-lg md:w-44" aria-label="Filtrer par vendeur"><SelectValue>{ownerFilter === "ALL" ? "Tous les vendeurs" : ownerFilter === "UNASSIGNED" ? "Non attribués" : teamById.get(ownerFilter)?.fullName ?? teamById.get(ownerFilter)?.email ?? "Conseiller indisponible"}</SelectValue></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Tous les vendeurs</SelectItem>
                  <SelectItem value="UNASSIGNED">Non attribués</SelectItem>
                  {team.filter((member) => member.isActive).map((member) => <SelectItem key={member.id} value={member.id}>{member.fullName ?? member.email}</SelectItem>)}
                </SelectContent>
              </Select>
              </div>
              <Button type="button" className={rivieraSecondaryButtonClass} aria-expanded={advancedFiltersOpen} onClick={() => setAdvancedFiltersOpen((value) => !value)}>Filtres</Button>
              <div className="hidden max-w-full flex-wrap gap-1 rounded-xl bg-[var(--crm-riviera-bg-canvas)] p-1 md:flex" role="group" aria-label="Présentation des contacts">
                {([["list", "Liste", "Vue liste"], ["cards", "Bento", "Vue Bento"]] as const).map(([value, name, label]) => (
                  <button type="button" key={value} onClick={() => setView(value)} aria-label={label} aria-pressed={view === value}
                    className={cn("min-h-11 rounded-lg px-3 text-xs font-medium", view === value ? "bg-[var(--crm-riviera-bg-action)] text-white" : "bg-[var(--crm-riviera-bg-surface)]")}>{name}</button>
                ))}
                <button type="button" disabled className="min-h-11 px-2 text-xs text-[var(--crm-riviera-text-secondary)]">Carte · Bientôt</button>
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2 overflow-x-auto py-1 md:flex-wrap md:overflow-visible" role="group" aria-label="Filtres d'état des contacts">
        {filterItems.map((item) => {
          const active = qualificationFilter === item.value;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => selectFilter(item.value)}
              aria-pressed={active}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 max-md:min-h-12 text-[13px] font-medium transition-colors",
                active
                  ? "bg-[var(--crm-riviera-bg-action)] text-white"
                  : "bg-[var(--crm-riviera-bg-surface)] text-[var(--crm-riviera-text-action)] hover:bg-[var(--crm-riviera-bg-accent)]"
              )}
            >
              {item.label}
              <span aria-hidden="true">·</span><span className="tabular-nums">{item.count}</span>
            </button>
          );
        })}
      </div>
              <div className="hidden md:block">{archiveFilter}</div>
            </div>
            <div className="flex items-center gap-3 md:hidden">
              <span className="rounded-lg bg-[var(--crm-riviera-bg-action)] px-3 py-2 text-xs text-white">Bento</span>
              <span className="text-xs text-[var(--crm-riviera-text-secondary)]">Carte · Bientôt</span>
            </div>
            {!advancedFiltersOpen && (missingField || duplicatesOnly) && <div className="flex flex-wrap gap-2">
              {missingField && <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAdvancedFiltersOpen(true)}>
                Champ manquant · {completenessFields.find(([field]) => field === missingField)?.[1]}
              </Button>}
              {duplicatesOnly && <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAdvancedFiltersOpen(true)}>Doublons potentiels</Button>}
            </div>}
          </div>

          {advancedFiltersOpen ? (
            <div className="grid gap-3 border-b border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-canvas)] p-3 sm:grid-cols-2 xl:grid-cols-4">
              <select
                aria-label="Champ manquant"
                className="h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm"
                value={missingField}
                onChange={(event) => {
                  const field = completenessFields.find(([key]) => key === event.target.value)?.[0] ?? "";
                  setMissingField(field);
                  setMissingAttempt((attempt) => attempt + 1);
                  if (field && qualificationFilter === "ARCHIVED") setQualificationFilter("ALL");
                  setPage(1);
                }}
              >
                <option value="">Tous les champs</option>
                {completenessFields.map(([field, label]) => <option key={field} value={field}>{label} manquant</option>)}
              </select>

              <Select value={sectorFilter} onValueChange={(value) => { if (value) setSectorFilter(value); setPage(1); }}><SelectTrigger className="h-10 rounded-lg" aria-label="Filtrer par secteur"><SelectValue>{sectorFilter === "ALL" ? "Tous les secteurs" : sectorFilter}</SelectValue></SelectTrigger><SelectContent><SelectItem value="ALL">Tous les secteurs</SelectItem>{sectors.map((sector) => <SelectItem key={sector} value={sector}>{sector}</SelectItem>)}</SelectContent></Select>
              <Select value={sourceFilter} onValueChange={(value) => { if (value) setSourceFilter(value); setPage(1); }}>
                <SelectTrigger className="h-10 rounded-lg" aria-label="Filtrer par source">
                  <SelectValue>{sourceFilter === "ALL" ? "Toutes les sources" : contactSourceLabel(sourceFilter)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Toutes les sources</SelectItem>
                  {sources.map((source) => <SelectItem key={source} value={source}>{contactSourceLabel(source)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={budgetFilter} onValueChange={(value) => { setBudgetFilter(value as BudgetFilter); setPage(1); }}><SelectTrigger className="h-10 rounded-lg" aria-label="Filtrer par budget"><SelectValue>{({ ALL: "Tous les budgets", UNDER_300K: "Moins de 300 000 €", "300K_700K": "300 000 à 700 000 €", OVER_700K: "Plus de 700 000 €", UNKNOWN: "Budget à préciser" })[budgetFilter]}</SelectValue></SelectTrigger><SelectContent><SelectItem value="ALL">Tous les budgets</SelectItem><SelectItem value="UNDER_300K">Moins de 300 000 €</SelectItem><SelectItem value="300K_700K">300 000 à 700 000 €</SelectItem><SelectItem value="OVER_700K">Plus de 700 000 €</SelectItem><SelectItem value="UNKNOWN">Budget à préciser</SelectItem></SelectContent></Select>
              <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4">
                <div className="md:hidden">{archiveFilter}</div>
                <Button type="button" variant="ghost" aria-pressed={duplicatesOnly} className="min-h-11" onClick={() => { setDuplicatesOnly(!duplicatesOnly); setPage(1); }}>Doublons potentiels</Button>
                <Button type="button" variant="ghost" className="min-h-11" onClick={resetFilters}>Réinitialiser</Button>
              </div>
            </div>
          ) : null}

          {selectedContacts.length ? (
            <div className="flex flex-col gap-3 border-b border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-accent)] p-3 lg:flex-row lg:items-center">
              <p className="mr-auto text-sm font-semibold text-[var(--crm-riviera-text-primary)]">{selectedContacts.length} contact(s) sélectionné(s)</p>
              <div className="flex flex-wrap gap-2">
                <Select value={bulkOwner} onValueChange={(value) => value && setBulkOwner(value)}><SelectTrigger className="h-9 w-[190px] bg-white" aria-label="Responsable groupé"><SelectValue>{bulkOwner === "UNASSIGNED" ? "Non attribué" : team.find(member => member.id === bulkOwner)?.fullName ?? team.find(member => member.id === bulkOwner)?.email ?? "Conseiller indisponible"}</SelectValue></SelectTrigger><SelectContent><SelectItem value="UNASSIGNED">Non attribué</SelectItem>{team.filter((member) => member.isActive).map((member) => <SelectItem key={member.id} value={member.id}>{member.fullName ?? member.email}</SelectItem>)}</SelectContent></Select>
                <Button type="button" size="sm" variant="outline" disabled={bulkPending || !permissions.canAssign || !connected} onClick={() => void applyBulkOwner()}>Attribuer</Button>
                <Button type="button" size="sm" variant="outline" disabled={!permissions.canExport} onClick={() => exportContacts(selectedContacts)}><Download className="size-4" /> Exporter</Button>
                <Button type="button" size="sm" variant="outline" disabled={archiveOnly || bulkPending || !permissions.canWrite || !connected} onClick={() => void archiveSelected()}><Archive className="size-4" /> {qualificationFilter === "ARCHIVED" ? "Restaurer" : "Archiver"}</Button>
                <Button type="button" size="sm" variant="outline" disabled={bulkPending || !permissions.canDelete || !connected} className="text-[var(--crm-riviera-status-danger)]" onClick={() => void deleteSelected()}><Trash2 className="size-4" /> Supprimer</Button>
              </div>
            </div>
          ) : null}

          {bulkFeedback ? <p role="status" className="m-4 rounded-xl bg-[var(--crm-riviera-bg-accent)] p-3 text-sm">{bulkFeedback}</p> : null}
          {feedback && !selectedContact ? (
            <p className="m-4 rounded-xl bg-[var(--crm-riviera-bg-accent)] p-3 text-sm text-[var(--crm-riviera-text-primary)]" aria-live="polite">
              {feedback}
            </p>
          ) : null}

          {missingField && !missingIds ? (
            <div className="p-5 text-sm" role={currentMissingResult ? "alert" : "status"}>
              {currentMissingResult ? (
                <>Impossible de charger les fiches à compléter. <Button type="button" variant="outline" onClick={() => setMissingAttempt((attempt) => attempt + 1)}>Réessayer</Button></>
              ) : "Chargement des fiches à compléter…"}
            </div>
          ) : paginatedContacts.length ? (
            <>
              <div ref={results} className="min-w-0 scroll-mt-24">
                {view === "list" ? (
                  <div className="hidden max-w-full overflow-x-auto md:block">
                    <table className="w-full min-w-[790px] table-fixed border-collapse text-left">
                      <colgroup><col className="w-10" /><col className="w-[22%]" /><col className="w-[16%]" /><col className="w-[12%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col /></colgroup>
                      <thead className="bg-[var(--crm-riviera-bg-canvas)] text-xs font-semibold text-[var(--crm-riviera-text-secondary)]">
                        <tr>
                          <th scope="col" className="pl-2"><label className="flex min-h-11 cursor-pointer items-center justify-center"><input type="checkbox" className="size-4 accent-[var(--crm-riviera-bg-action)]" aria-label="Sélectionner la page" checked={paginatedContacts.every((lead) => selectedIds.includes(lead.id))} onChange={(event) => setSelectedIds(event.target.checked ? Array.from(new Set([...selectedIds, ...paginatedContacts.map((lead) => lead.id)])) : selectedIds.filter((id) => !paginatedContacts.some((lead) => lead.id === id)))} /></label></th>
                          <th scope="col" aria-sort={sortByName ? "ascending" : "none"} className="px-2"><button type="button" className="min-h-11" aria-pressed={sortByName} onClick={() => setSortByName(value => !value)}>Contact {sortByName ? "↑" : "↕"}</button></th>
                          {["Projet / budget", "Secteur", "Statut / score", "Vendeur / activité", "Prochaine action"].map((label) => <th scope="col" key={label} className="px-2 py-2">{label}</th>)}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--crm-riviera-border-default)]">{paginatedContacts.map(renderDirectoryItem)}</tbody>
                    </table>
                  </div>
                ) : (
                  <BentoGrid className="gap-4 bg-[var(--crm-riviera-bg-canvas)] md:p-4">{paginatedContacts.map(renderDirectoryItem)}</BentoGrid>
                )}
              </div>
              <ContactPagination total={visibleContacts.length} page={currentPage} pageSize={contactsPerPage} onPageChange={changePage} onPageSizeChange={size => { setContactsPerPage(size); changePage(1); }} />
            </>
          ) : (
            <div className="m-4 rounded-2xl bg-[var(--crm-riviera-bg-accent)] px-5 py-10 text-center">
              <p className="font-semibold text-[var(--crm-riviera-text-primary)]">{!contacts.length ? "Aucun contact pour le moment" : "Aucun résultat"}</p>
              <p className="mt-2 text-sm text-[var(--crm-riviera-text-secondary)]">{!contacts.length ? "Ajoutez votre premier contact pour démarrer l'activité commerciale." : "Aucun contact ne correspond à votre recherche ou à vos filtres."}</p>
              {!contacts.length ? <Button type="button" className={cn(rivieraPrimaryButtonClass, "mt-5")} disabled={!permissions.canWrite || !connected} onClick={onCreateContact}><Plus className="size-4" />Créer un contact</Button> : null}
              {contacts.length > 0 && !advancedFiltersOpen && <Button type="button" className={cn(rivieraSecondaryButtonClass, "mt-4")} onClick={resetFilters}>Réinitialiser</Button>}
            </div>
          )}
        </RivieraPanel>

        {selectedContact ? (
          <QualificationPanel
            key={selectedContact.id}
            userRole={userRole}
            lead={selectedContact}
            connected={connected}
            pendingId={pendingId}
            feedback={feedback}
            onBack={closeContact}
            initialAction={detailEntry?.id === selectedContact.id ? detailEntry.action : "overview"}
            onFormSaved={onFormSaved}
            onSaveQualification={onSaveQualification}
            onCreateProspect={onCreateProspect}
            onPersist={onPersist}
            onProjectSaved={onDataChanged}
            onOpenPipeline={onOpenPipeline}
            activities={activities}
            pipelineLead={pipelineLeads.find((item) => item.contactId === selectedContact.id || item.id === selectedContact.pipelineLeadId) ?? null}
            pipelineTasks={pipelineTasks}
            properties={properties}
            team={team}
            duplicateCandidate={duplicateCandidate}
            onContactAction={runContactAction}
          />
        ) : null}
      </div>
    </div>
  );
}

function QualificationPanel({
  lead: savedLead,
  userRole,
  connected,
  pendingId,
  feedback,
  onBack,
  initialAction,
  onSaveQualification,
  onFormSaved,
  onCreateProspect,
  onPersist: persistContact,
  onProjectSaved,
  activities,
  pipelineLead,
  team,
  duplicateCandidate,
  onContactAction,
}: {
  lead: AdminCrmLead;
  connected: boolean;
  pendingId: string | null;
  feedback: string;
  onBack: () => void;
  initialAction: ContactDirectoryAction;
  userRole: AdminRole;
  onSaveQualification: (lead: AdminCrmLead) => Promise<void>;
  onFormSaved: (contact: ContactLead) => void;
  onCreateProspect: (lead: AdminCrmLead) => Promise<void>;
  onPersist: (lead: AdminCrmLead, updates: Partial<AdminCrmLead>) => Promise<boolean>;
  onOpenPipeline: () => void;
  onProjectSaved?: () => Promise<void> | void;
  activities: Activity[];
  pipelineLead: PipelineLead | null;
  pipelineTasks: PipelineTask[];
  properties: Property[];
  team: AdminTeamMember[];
  duplicateCandidate: AdminCrmLead | null;
  onContactAction: (
    action: "merge-contacts" | "ignore-duplicate" | "delete-contact",
    primary: AdminCrmLead,
    secondary?: AdminCrmLead
  ) => Promise<ContactActionResult>;
}) {
  const [draft, setDraft] = useState<Partial<AdminCrmLead>>({});
  const lead = { ...savedLead, ...draft };
  const onUpdate = (updates: Partial<AdminCrmLead>) => setDraft(current => ({ ...current, ...updates }));
  const permissions = contactPermissions(userRole);
  const canWrite = permissions.canWrite && connected && !savedLead.archived;
  const workspace = useContactWorkspace(savedLead.id, connected);
  const actionsButton = useRef<HTMLButtonElement>(null);
  const qualification = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (initialAction === "qualify") qualification.current?.scrollIntoView({ block: "center" });
  }, [initialAction]);
  const [taskOpen, setTaskOpen] = useState(false);
  async function onPersist(contact: AdminCrmLead, updates: Partial<AdminCrmLead>) {
    const ok = await persistContact(contact, updates);
    if (ok) workspace.reload();
    return ok;
  }
  const [activeTab, setActiveTab] = useState<ContactDetailTab>(initialAction === "follow-up" ? "activities" : "overview");
  const [modal, setModalState] = useState<"actions" | "edit" | "interest" | "owner" | "duplicate" | "archive" | "archive-suggestion" | "delete" | null>(initialAction === "assign" && canWrite && permissions.canAssign ? "owner" : null);
  const setModal: typeof setModalState = value => { setDraft({}); setModalState(value); };
  const [assignmentReason, setAssignmentReason] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [actionFeedback, setActionFeedback] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const role = lead.contactRole ?? "UNKNOWN";
  const contactAddress = [lead.address, [lead.postalCode, lead.addressCity].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const qualificationStatus = lead.qualificationStatus ?? "TO_REVIEW";
  const qualificationDisablesProspect = ["DUPLICATE", "NO_CONTACT", "INACTIVE"].includes(qualificationStatus);
  const readyForPipeline =
    qualificationStatus === "QUALIFIED" &&
    lead.activeProspect &&
    role !== "UNKNOWN" &&
    !lead.pipelineLeadId;
  const phoneValid = hasRealPhone(lead.phone);
  const emailValid = hasRealEmail(lead.email);
  const contactActivities = workspace.data?.activities ?? activities
    .filter(activity => activity.entity_id === lead.id)
    .sort((first, second) => new Date(second.created_at).getTime() - new Date(first.created_at).getTime());
  const owner = team.find((member) => member.id === (lead.assignedTo ?? pipelineLead?.assignedTo)) ?? null;
  const detailTabs: Array<{ value: ContactDetailTab; label: string }> = [
    { value: "overview", label: "Aperçu" },
    { value: "project", label: "Projet" },
    { value: "activities", label: "Activités" },
    { value: "properties", label: "Biens" },
    { value: "visits", label: "Visites" },
    { value: "documents", label: "Documents" },
  ];

  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex items-center gap-2 text-[13px] text-[var(--crm-riviera-text-secondary)]">
        <button type="button" onClick={onBack} className="inline-flex min-h-9 items-center gap-1 rounded-lg pr-2 font-semibold text-[var(--crm-riviera-text-action)]"><ArrowLeft className="size-4" />Contacts</button>
        <span>/</span><span className="truncate font-semibold text-[var(--crm-riviera-text-primary)]">{lead.name}</span>
      </div>

      <RivieraPanel className="grid gap-5 p-4 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--crm-riviera-bg-accent)] text-lg font-bold text-[var(--crm-riviera-text-action)]">{contactInitials(lead.name)}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-2xl font-bold text-[var(--crm-riviera-text-primary)] sm:text-[28px]">{lead.name}</h2>{role !== "UNKNOWN" ? <RivieraStatusBadge tone="success">{contactRoleLabels[role]}</RivieraStatusBadge> : null}<RivieraStatusBadge tone={qualificationTone(qualificationStatus)}>{contactQualificationStatusLabels[qualificationStatus]}</RivieraStatusBadge>{duplicateCandidate ? <button type="button" disabled={!canWrite} onClick={() => setModal("duplicate")} className="rounded-full bg-[#FFF1D6] px-3 py-1 text-xs font-semibold text-[#8A5A00]">Doublon potentiel</button> : null}</div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--crm-riviera-text-secondary)]">
                {phoneValid ? <span className="inline-flex items-center gap-1.5"><Phone className="size-3.5" />{lead.phone}</span> : null}
                {emailValid ? <span className="inline-flex items-center gap-1.5"><Mail className="size-3.5" />{lead.email}</span> : null}
                <span className="inline-flex items-center gap-1.5"><MapPin className="size-3.5" />{lead.city || "Secteur à préciser"}</span>
              </div>
              <button type="button" disabled={!permissions.canAssign || !canWrite} onClick={() => setModal("owner")} className="mt-2 text-left text-xs font-semibold text-[var(--crm-riviera-text-action)]">Responsable : {owner?.fullName ?? owner?.email ?? "Non attribué"}</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {phoneValid ? <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-sm font-semibold text-[var(--crm-riviera-text-primary)]"><Phone className="size-4" />Appeler</a> : null}
            {emailValid ? <a href={`mailto:${lead.email}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-sm font-semibold text-[var(--crm-riviera-text-primary)]"><Mail className="size-4" />Email</a> : null}
            <Button type="button" className={rivieraPrimaryButtonClass} disabled={!canWrite} onClick={() => setTaskOpen(true)}><Plus className="size-4" />Créer une tâche</Button>
            {lead.pipelineLeadId ? <Link href={`/commercial/pipeline?dossier=${lead.pipelineLeadId}`} className="inline-flex min-h-10 items-center rounded-xl border px-4 text-sm font-semibold">Ouvrir le dossier</Link> : <Button type="button" variant="outline" onClick={() => void onCreateProspect(lead)} disabled={!canWrite || !readyForPipeline || pendingId === `pipeline-${lead.id}`}><Target className="size-4" />Créer un prospect</Button>}
            <button type="button" ref={actionsButton} aria-label="Plus d'actions" onClick={() => setModal("actions")} className="grid size-10 place-items-center rounded-xl border border-[var(--crm-riviera-border-default)]"><MoreHorizontal className="size-5" /></button>
          </div>
        </div>
        <div className="flex gap-6 overflow-x-auto border-t border-[var(--crm-riviera-border-default)] pt-1" role="tablist" aria-label="Sections de la fiche contact">
          {detailTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.value}
              onClick={() => setActiveTab(tab.value)}
              className={cn(
                "min-h-11 shrink-0 border-b-2 px-1 text-sm font-medium",
                activeTab === tab.value
                  ? "border-[var(--crm-riviera-bg-action)] text-[var(--crm-riviera-text-primary)]"
                  : "border-transparent text-[var(--crm-riviera-text-secondary)]"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </RivieraPanel>

      <ContactWorkspaceStatus state={workspace} />
      {taskOpen && <ContactTaskDialog state={workspace} team={team.filter(member => member.isActive)} assignedTo={savedLead.assignedTo} canAssign={permissions.canAssign} onClose={() => setTaskOpen(false)} />}
      {savedLead.archiveSuggestion && !savedLead.archived && (
        <RivieraPanel className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-semibold">Suggestion d’archivage</p>
            <p className="text-sm text-[var(--crm-riviera-text-secondary)]">
              {savedLead.archiveSuggestion === "CLOSED_PROJECT" ? "Projet déclaré clos." : "Deux relances ou plus sans réponse en 30 jours."}
            </p>
          </div>
          {canWrite && <Button type="button" variant="outline" onClick={() => setModal("archive-suggestion")}>Examiner l’archivage</Button>}
        </RivieraPanel>
      )}
      {savedLead.archived && <div className="rounded-xl bg-[var(--crm-riviera-bg-accent)] p-4 text-sm">Contact archivé. <Button type="button" variant="outline" disabled={!permissions.canWrite || !connected || actionPending} onClick={async () => { setActionPending(true); const ok = await onPersist(savedLead, { archived: false }); setActionPending(false); if (ok) setActionFeedback("Contact restauré."); }}>Restaurer le contact</Button></div>}
      {feedback ? <p className="rounded-xl bg-[var(--crm-riviera-bg-accent)] p-3 text-sm text-[var(--crm-riviera-text-primary)]" aria-live="polite">{feedback}</p> : null}

      {activeTab === "overview" ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
          <div className="grid content-start gap-5">
            <RivieraPanel className="grid gap-4 p-5 sm:p-6">
              <h3 className="flex items-center gap-2 text-lg font-semibold"><BriefcaseBusiness className="size-5" />Résumé du projet</h3>
              <p className="text-sm leading-6 text-[var(--crm-riviera-text-secondary)]">{lead.message || "Aucune description du projet n'a encore été renseignée."}</p>
            </RivieraPanel>
            <div className="grid gap-5 lg:grid-cols-2">
              <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6">
                <h3 className="text-lg font-semibold">Coordonnées</h3>
                <DetailValue label="Téléphone" value={phoneValid ? lead.phone : "À compléter"} />
                <DetailValue label="Email" value={emailValid ? lead.email : "À compléter"} />
                <DetailValue label="Adresse" value={contactAddress || "À compléter"} />
                <DetailValue label="Préférence de contact" value={lead.contactPreference || "À préciser"} />
              </RivieraPanel>
              <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6">
                <h3 className="text-lg font-semibold">Données personnelles</h3>
                <DetailValue label="Situation" value={lead.personalSituation || "À préciser"} />
                <DetailValue label="Profession" value={lead.profession || "À préciser"} />
                <DetailValue label="Résidence actuelle" value={lead.residesAtContactAddress && contactAddress ? "Même adresse que le contact" : lead.currentResidence || "À préciser"} />
              </RivieraPanel>
            </div>
            <RivieraPanel className="grid gap-4 p-5 sm:p-6"><h3 className="flex items-center gap-2 text-lg font-semibold"><CalendarDays className="size-5" />Historique récent</h3><ActivityTimeline lead={lead} activities={contactActivities.slice(0, 4)} /></RivieraPanel>
          </div>
          <aside className="grid content-start gap-5">
            <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6">
              <h3 className="text-lg font-semibold">Informations du contact</h3>
              <DetailValue label="Source" value={contactSourceLabel(lead.contactSource)} />
              <DetailValue label="Date d'entrée" value={formatContactDate(lead.createdAt)} />
              <DetailValue label="Vendeur responsable" value={owner?.fullName ?? owner?.email ?? "Non attribué"} />
              <DetailValue label="Dernière activité" value={contactActivities[0] ? formatContactDate(contactActivities[0].created_at) : "Aucune activité"} />
            </RivieraPanel>
            <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6">
              <div className="flex items-center justify-between"><h3 className="text-lg font-semibold">Score et intérêt</h3><strong className="text-2xl text-[var(--crm-riviera-text-action)]">{lead.interestScore == null ? "Non renseigné" : `${lead.interestScore}%`}</strong></div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--crm-riviera-bg-accent)]"><div className="h-full rounded-full bg-[var(--crm-riviera-bg-action)]" style={{ width: `${lead.interestScore ?? 0}%` }} /></div>
              <p className="text-sm text-[var(--crm-riviera-text-secondary)]">{lead.interestScore == null ? "Score à renseigner" : lead.interestScoreEstimated ? "Estimation calculée à partir des informations du projet." : "Score renseigné manuellement."}</p>
              {canWrite && <Button type="button" variant="outline" onClick={() => setModal("interest")}>Ajuster le score d’intérêt</Button>}
            </RivieraPanel>
            <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6"><div ref={qualification}><h3 className="text-lg font-semibold">Qualification commerciale</h3></div><fieldset disabled={!canWrite} className="grid gap-4"><QualificationControls lead={lead} role={role} qualificationStatus={qualificationStatus} qualificationDisablesProspect={qualificationDisablesProspect} phoneValid={phoneValid} emailValid={emailValid} pendingId={pendingId} onUpdate={onUpdate} onSaveQualification={onSaveQualification} onPersist={onPersist} /></fieldset></RivieraPanel>
            <ContactTasks state={workspace} canWrite={canWrite} onCreate={() => setTaskOpen(true)} />
          </aside>
        </div>
      ) : null}

      {activeTab === "project" ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.8fr)]">
          <div className="grid content-start gap-5">
            <ContactProjects onProjectSaved={onProjectSaved} state={workspace} canWrite={canWrite} description={savedLead.message} budget={savedLead.estimatedBudget} />
            <RivieraPanel className="grid gap-4 p-5 sm:p-6"><h3 className="text-lg font-semibold">Timeline du projet</h3><ActivityTimeline lead={lead} activities={contactActivities} /></RivieraPanel>
          </div>
          <aside className="grid content-start gap-5">
            {savedLead.companyName ? (
              <RivieraPanel className="grid gap-4 p-5 sm:p-6">
                <h3 className="text-lg font-semibold">Achat en société</h3>
                <DetailValue label="Nom de la société" value={savedLead.companyName} />
                {savedLead.companySiren ? <DetailValue label="SIREN" value={savedLead.companySiren} /> : null}
              </RivieraPanel>
            ) : null}
            <RivieraPanel className="grid gap-4 p-5 sm:p-6"><h3 className="text-lg font-semibold">Intérêt et financement</h3><DetailValue label="Score de maturité" value={lead.interestScore == null ? "À préciser" : `${lead.interestScore}%`} /><DetailValue label="Statut commercial" value={leadStatusLabels[lead.status]} /><DetailValue label="Dossier pipeline" value={pipelineLead?.dossierReference ?? "Aucun dossier créé"} />{pipelineLead ? <DetailValue label="Responsable" value={pipelineLead.assignedToName ?? "Non attribué"} /> : null}</RivieraPanel>
            <RivieraPanel className="grid content-start gap-4 p-5 sm:p-6"><h3 className="text-lg font-semibold">Notes du commercial</h3><Textarea value={lead.notes} onChange={(event) => onUpdate({ notes: event.target.value })} placeholder="Budget, délai, critères, prochaine action…" className="min-h-36 rounded-xl" /><Button type="button" variant="secondary" className={rivieraSecondaryButtonClass} disabled={!canWrite} onClick={() => void onPersist(lead, { notes: lead.notes })}><Save className="size-4" />Enregistrer les notes</Button></RivieraPanel>
            <ContactTasks state={workspace} canWrite={canWrite} onCreate={() => setTaskOpen(true)} />
          </aside>
        </div>
      ) : null}

      {activeTab === "activities" && <ContactActivities state={workspace} canWrite={canWrite} onExchangeRecorded={onProjectSaved} />}
      {(activeTab === "properties" || activeTab === "visits" || activeTab === "documents") && <ContactRelated state={workspace} tab={activeTab} contactId={lead.id} canWrite={canWrite} />}

      {actionFeedback ? <p role="status" className="rounded-xl bg-[var(--crm-riviera-bg-accent)] p-3 text-sm font-semibold">{actionFeedback}</p> : null}

      {modal === "interest" ? (
        <ContactInterestDialog
          initialInputs={savedLead.interestScoreInputs ?? readContactInterestInputs(null)}
          manualScore={savedLead.interestScore !== null && !savedLead.interestScoreEstimated}
          feedback={feedback}
          pending={actionPending}
          onCancel={() => setModal(null)}
          onConfirm={async (inputs) => {
            setActionPending(true);
            const success = await onPersist(savedLead, { interestScoreInputs: inputs });
            setActionPending(false);
            if (success) {
              setModal(null);
              setActionFeedback("Score d’intérêt recalculé.");
            }
          }}
        />
      ) : null}

      {modal === "actions" ? (
        <ContactModal feedback={actionFeedback || feedback} title="Actions du contact" onClose={() => setModal(null)}>
          <div className="grid gap-2">
            <button type="button" disabled={!canWrite} onClick={() => setModal("edit")} className="flex min-h-12 items-center gap-3 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-left text-sm font-semibold"><FileText className="size-4" />Modifier la fiche</button>
            <button type="button" disabled={!canWrite || !permissions.canAssign} onClick={() => setModal("owner")} className="flex min-h-12 items-center gap-3 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-left text-sm font-semibold"><UserRound className="size-4" />Changer de responsable</button>
            {duplicateCandidate ? <button type="button" disabled={!canWrite} onClick={() => setModal("duplicate")} className="flex min-h-12 items-center gap-3 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-left text-sm font-semibold"><AlertTriangle className="size-4 text-[var(--crm-riviera-status-warning)]" />Doublon détecté</button> : null}
            <button type="button" disabled={!canWrite} onClick={() => setModal("archive")} className="flex min-h-12 items-center gap-3 rounded-xl border border-[var(--crm-riviera-border-default)] px-4 text-left text-sm font-semibold"><Archive className="size-4" />Archiver ce contact</button>
            <button type="button" disabled={!permissions.canDelete || !connected} onClick={() => setModal("delete")} className="flex min-h-12 items-center gap-3 rounded-xl border border-[var(--crm-riviera-status-danger)] px-4 text-left text-sm font-semibold text-[var(--crm-riviera-status-danger)]"><Trash2 className="size-4" />Supprimer définitivement</button>
          </div>
        </ContactModal>
      ) : null}

      {modal === "edit" ? (
        <EditContactDialog id={savedLead.id} connected={connected} team={team} canAssign={permissions.canAssign}
          returnFocusTo={actionsButton}
          onClose={() => setModal(null)}
          onSaved={(contact) => { onFormSaved(contact); setActionFeedback("Fiche contact mise à jour."); workspace.reload(); }}
        />
      ) : null}

      {modal === "owner" ? (
        <ContactModal feedback={actionFeedback || feedback} title="Changer de responsable" onClose={() => setModal(null)}>
          <div className="grid gap-5">
            <p className="text-sm text-[var(--crm-riviera-text-secondary)]">Responsable actuel : <strong className="text-[var(--crm-riviera-text-primary)]">{owner?.fullName ?? owner?.email ?? "Non attribué"}</strong></p>
            <div className="grid gap-2"><Label>Attribuer à un nouveau conseiller</Label><select aria-label="Choisir le nouveau responsable" className="min-h-11 rounded-lg border px-3" value={lead.assignedTo ?? "UNASSIGNED"} onChange={event => onUpdate({ assignedTo: event.target.value === "UNASSIGNED" ? null : event.target.value })}><option value="UNASSIGNED">Non attribué</option>{team.filter(member => member.isActive).map(member => <option key={member.id} value={member.id}>{member.fullName ?? member.email}</option>)}</select></div>
            <div className="grid gap-2"><Label htmlFor="assignment-reason">Motif du changement (optionnel)</Label><Textarea id="assignment-reason" value={assignmentReason} onChange={(event) => setAssignmentReason(event.target.value)} placeholder="Secteur géographique plus adapté pour ce client…" className="min-h-24 rounded-xl" /></div>
            <ModalActions onCancel={() => setModal(null)} confirmLabel="Confirmer" pending={actionPending} onConfirm={async () => { setActionPending(true); const success = await onPersist(lead, { assignedTo: lead.assignedTo, assignmentReason } as Partial<AdminCrmLead>); setActionPending(false); if (success) { setActionFeedback("Responsable du contact modifié."); setModal(null); } }} />
          </div>
        </ContactModal>
      ) : null}

      {modal === "duplicate" && duplicateCandidate ? (
        <ContactModal feedback={actionFeedback || feedback} title="Doublon potentiel détecté" icon={<AlertTriangle className="size-5 text-[var(--crm-riviera-status-warning)]" />} onClose={() => setModal(null)}>
          <div className="grid gap-4">
            <DuplicateContactCard title="Contact actuel" lead={lead} counterpart={duplicateCandidate} />
            <DuplicateContactCard title="Contact existant" lead={duplicateCandidate} counterpart={lead} />
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal py-2" onClick={async () => { setActionPending(true); const result = await onContactAction("ignore-duplicate", lead, duplicateCandidate); setActionPending(false); setActionFeedback(result.message); if (result.ok) { setModal(null); workspace.reload(); } }} disabled={actionPending}>Garder les deux</Button>
              <Button type="button" variant="outline" className="h-auto min-h-11" onClick={() => setModal(null)}>Ignorer</Button>
              <Button type="button" className={cn(rivieraPrimaryButtonClass, "col-span-2 h-auto min-h-11 whitespace-normal py-2")} onClick={async () => { setActionPending(true); const result = await onContactAction("merge-contacts", lead, duplicateCandidate); setActionPending(false); setActionFeedback(result.message); if (result.ok) { setModal(null); workspace.reload(); } }} disabled={actionPending}>Fusionner les contacts</Button>
            </div>
          </div>
        </ContactModal>
      ) : null}

      {modal === "archive-suggestion" ? (
        <ContactModal title="Confirmer l’archivage suggéré" feedback={feedback} onClose={() => setModal(null)}>
          <div className="grid gap-4">
            <p className="text-sm">La fiche et son historique seront conservés dans Archivés. Le CRM vérifie à nouveau les conditions à la confirmation.</p>
            <ModalActions onCancel={() => setModal(null)} confirmLabel="Confirmer l’archivage" pending={actionPending} onConfirm={async () => {
              setActionPending(true);
              const confirmation = { archived: true, archiveSuggestionConfirmed: true };
              const success = await onPersist(savedLead, confirmation);
              setActionPending(false);
              if (success) { setModal(null); onBack(); }
            }} />
          </div>
        </ContactModal>
      ) : null}

      {modal === "archive" ? (
        <ContactModal feedback={actionFeedback || feedback} title="Archiver ce contact ?" icon={<Archive className="size-5 text-[var(--crm-riviera-status-warning)]" />} onClose={() => setModal(null)}>
          <p className="text-sm leading-6 text-[var(--crm-riviera-text-secondary)]">Vous êtes sur le point d’archiver {lead.name}. Le contact et ses données seront conservés mais ne seront plus visibles dans la liste active.</p>
          <ModalActions onCancel={() => setModal(null)} confirmLabel="Archiver" tone="warning" pending={actionPending} onConfirm={async () => { setActionPending(true); const success = await onPersist(lead, { archived: true }); setActionPending(false); if (success) { setModal(null); onBack(); } }} />
        </ContactModal>
      ) : null}

      {modal === "delete" ? (
        <ContactModal feedback={actionFeedback || feedback} title="Supprimer ce contact ?" icon={<Trash2 className="size-5 text-[var(--crm-riviera-status-danger)]" />} onClose={() => setModal(null)}>
          <div className="grid gap-5"><p className="text-sm leading-6 text-[var(--crm-riviera-text-secondary)]">Cette action est irréversible. Les données de {lead.name} seront supprimées. Si un dossier ou une offre existe, la suppression sera bloquée et l’archivage restera disponible.</p><label className="flex items-start gap-2 text-xs font-semibold"><input type="checkbox" checked={deleteConfirmed} onChange={(event) => setDeleteConfirmed(event.target.checked)} className="mt-0.5 size-4 accent-[var(--crm-riviera-status-danger)]" />Je comprends que cette action est irréversible</label><ModalActions onCancel={() => setModal(null)} confirmLabel="Supprimer" tone="danger" pending={actionPending} disabled={!deleteConfirmed} onConfirm={async () => { setActionPending(true); const result = await onContactAction("delete-contact", lead); setActionPending(false); setActionFeedback(result.message); if (result.ok) { setModal(null); onBack(); } }} /></div>
        </ContactModal>
      ) : null}
    </div>
  );
}

function ContactModal({ title, icon, children, onClose, feedback }: { title: string; icon?: React.ReactNode; children: React.ReactNode; onClose: () => void; wide?: boolean; feedback?: string }) {
  return <CommercialDialog title={title} onClose={onClose}>{icon}{feedback ? <p role="status" className="mb-4 rounded-lg bg-[var(--crm-riviera-bg-accent)] p-3 text-sm">{feedback}</p> : null}{children}</CommercialDialog>;
}

const contactInterestFields = [
  ["projectStage", "Stade du projet", projectStages],
  ["projectTimeline", "Délai du projet", projectTimelines],
  ["projectState", "État d’avancement déclaré", projectStates],
  ["projectBlocker", "Frein principal déclaré", projectBlockers],
] as const;

function ContactInterestDialog({ initialInputs, manualScore, feedback, pending, onCancel, onConfirm }: {
  initialInputs: ContactInterestInputs;
  manualScore: boolean;
  feedback?: string | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (inputs: ContactInterestInputs) => Promise<void>;
}) {
  const [inputs, setInputs] = useState(initialInputs);
  return (
    <ContactModal title="Ajuster le score d’intérêt" feedback={feedback ?? undefined} onClose={onCancel}>
      <div className="grid gap-4">
        {manualScore && <p className="text-sm">Recalculer remplacera le score saisi manuellement.</p>}
        {contactInterestFields.map(([field, label, choices]) => (
          <div key={field} className="grid gap-2">
            <Label htmlFor={`interest-update-${field}`}>{label}</Label>
            <select
              id={`interest-update-${field}`}
              className="min-h-11 min-w-0 rounded-lg border px-3"
              value={inputs[field]}
              disabled={pending}
              onChange={(event) => setInputs({ ...inputs, [field]: event.target.value })}
            >
              <option value="">À préciser</option>
              {inputs[field] && !choices.some(([value]) => value === inputs[field]) && (
                <option value={inputs[field]}>Valeur déclarée précédemment</option>
              )}
              {choices.map(([value, title, points]) => <option key={value} value={value}>{title}{points < 0 ? ` (${points} pts)` : ""}</option>)}
            </select>
          </div>
        ))}
        <ModalActions onCancel={onCancel} pending={pending} confirmLabel="Recalculer le score" onConfirm={() => onConfirm(inputs)} />
      </div>
    </ContactModal>
  );
}

function ModalActions({ onCancel, onConfirm, confirmLabel, pending, disabled = false, tone = "default" }: { onCancel: () => void; onConfirm: () => void | Promise<void>; confirmLabel: string; pending: boolean; disabled?: boolean; tone?: "default" | "warning" | "danger" }) {
  const toneClass = tone === "danger" ? "bg-[var(--crm-riviera-status-danger)]" : tone === "warning" ? "bg-[#C28B2C]" : "bg-[var(--crm-riviera-bg-action)]";
  return <div className="flex justify-end gap-3"><Button type="button" variant="outline" onClick={onCancel}>Annuler</Button><Button type="button" className={cn("text-white", toneClass)} onClick={() => void onConfirm()} disabled={pending || disabled}>{pending ? "Traitement…" : confirmLabel}</Button></div>;
}

function DuplicateContactCard({ title, lead, counterpart }: { title: string; lead: AdminCrmLead; counterpart: AdminCrmLead }) {
  const emailMatch = Boolean(lead.normalizedEmail && lead.normalizedEmail === counterpart.normalizedEmail);
  const phoneMatch = Boolean(lead.normalizedPhone && lead.normalizedPhone === counterpart.normalizedPhone);
  return <article className="rounded-2xl border border-[var(--crm-riviera-border-default)] p-4"><p className="text-xs font-semibold uppercase tracking-wide text-[var(--crm-riviera-text-secondary)]">{title}</p><p className="mt-2 font-semibold">{lead.name}</p><p className="mt-2 text-xs text-[var(--crm-riviera-text-secondary)]">Tél : {lead.phone || "Non renseigné"}{phoneMatch ? " (correspondance)" : ""}</p><p className="mt-1 text-xs text-[var(--crm-riviera-text-secondary)]">Email : {lead.email}{emailMatch ? " (correspondance)" : ""}</p><p className="mt-1 text-xs text-[var(--crm-riviera-text-secondary)]">Secteur : {lead.city || "Non renseigné"}</p></article>;
}

function DetailValue({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[var(--crm-riviera-border-default)] px-4 py-3"><p className="text-xs text-[var(--crm-riviera-text-secondary)]">{label}</p><p className="mt-1 text-sm font-semibold text-[var(--crm-riviera-text-primary)]">{value}</p></div>;
}


function ActivityTimeline({ lead, activities }: { lead: AdminCrmLead; activities: Pick<Activity, "id" | "action" | "created_at" | "user_name">[] }) {
  const events = activities.map((activity) => ({ id: activity.id, title: activity.action, date: activity.created_at, user: activity.user_name }));
  return (
    <div className="grid gap-0">
      {events.map((event) => (
        <div key={event.id} className="flex gap-3">
          <div className="flex flex-col items-center"><span className="mt-1.5 size-2.5 rounded-full bg-[var(--crm-riviera-bg-action)]" /><span className="h-full min-h-10 w-px bg-[var(--crm-riviera-border-default)]" /></div>
          <div className="pb-5"><p className="text-sm font-semibold">{event.title}</p><p className="mt-1 text-xs text-[var(--crm-riviera-text-secondary)]">{formatContactDate(event.date)} · {event.user || "Système"}</p></div>
        </div>
      ))}
      <div className="flex gap-3"><span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-[var(--crm-riviera-border-default)]" /><div><p className="text-sm font-semibold">Création du contact</p><p className="mt-1 text-xs text-[var(--crm-riviera-text-secondary)]">{formatContactDate(lead.createdAt)}</p></div></div>
    </div>
  );
}

function QualificationControls({
  lead,
  role,
  qualificationStatus,
  qualificationDisablesProspect,
  phoneValid,
  emailValid,
  pendingId,
  onUpdate,
  onSaveQualification,
  onPersist,
}: {
  lead: AdminCrmLead;
  role: ContactRole;
  qualificationStatus: ContactQualificationStatus;
  qualificationDisablesProspect: boolean;
  phoneValid: boolean;
  emailValid: boolean;
  pendingId: string | null;
  onUpdate: (updates: Partial<AdminCrmLead>) => void;
  onSaveQualification: (lead: AdminCrmLead) => Promise<void>;
  onPersist: (lead: AdminCrmLead, updates: Partial<AdminCrmLead>) => Promise<boolean>;
}) {
  return (
    <>
      <div className="grid gap-2">
        <Label>Rôle</Label>
        <Select value={role} onValueChange={(value) => onUpdate({ contactRole: value as ContactRole })}>
          <SelectTrigger className="w-full rounded-xl" aria-label="Choisir le rôle du contact"><SelectValue>{(value) => contactRoleLabels[value as ContactRole]}</SelectValue></SelectTrigger>
          <SelectContent>{contactRoles.map((value) => <SelectItem key={value} value={value}>{contactRoleLabels[value]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label>État de qualification</Label>
        <Select
          value={qualificationStatus}
          onValueChange={(value) => {
            const nextStatus = value as ContactQualificationStatus;
            onUpdate({
              qualificationStatus: nextStatus,
              activeProspect: ["DUPLICATE", "NO_CONTACT", "INACTIVE"].includes(nextStatus) ? false : lead.activeProspect,
            });
          }}
        >
          <SelectTrigger className="w-full rounded-xl" aria-label="Choisir l'état de qualification"><SelectValue>{(value) => contactQualificationStatusLabels[value as ContactQualificationStatus]}</SelectValue></SelectTrigger>
          <SelectContent>{contactQualificationStatuses.map((value) => <SelectItem key={value} value={value}>{contactQualificationStatusLabels[value]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <ContactMethod valid={phoneValid} icon={<Phone className="size-4" />} label="Téléphone" />
        <ContactMethod valid={emailValid} icon={<Mail className="size-4" />} label="Email" />
      </div>
      <label className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-[var(--crm-riviera-bg-accent)] px-3 py-2 text-sm font-semibold">
        <span>Prospect actif</span>
        <input type="checkbox" checked={lead.activeProspect} disabled={qualificationDisablesProspect} onChange={(event) => onUpdate({ activeProspect: event.target.checked })} className="size-5 accent-[var(--crm-riviera-bg-action)]" />
      </label>
      <Button type="button" variant="secondary" className={rivieraSecondaryButtonClass} disabled={pendingId === `qualification-${lead.id}`} onClick={() => void onSaveQualification(lead)}>
        <Save className="size-4" />
        {pendingId === `qualification-${lead.id}` ? "Validation…" : "Valider la qualification"}
      </Button>
      <div className="grid gap-2 border-t border-[var(--crm-riviera-border-default)] pt-4">
        <Label>Statut commercial</Label>
        <Select value={lead.status} onValueChange={(value) => void onPersist(lead, { status: value as LeadStatus })}>
          <SelectTrigger className="w-full rounded-xl" aria-label="Choisir le statut commercial"><SelectValue>{(value) => leadStatusLabels[value as LeadStatus]}</SelectValue></SelectTrigger>
          <SelectContent>{leadStatuses.map((value) => <SelectItem key={value} value={value}>{leadStatusLabels[value]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
    </>
  );
}
