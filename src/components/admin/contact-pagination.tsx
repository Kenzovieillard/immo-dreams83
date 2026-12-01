"use client";

import { Fragment, useId, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { contactPageSizes, getContactPagination, type ContactPageSize } from "@/lib/contact-pagination";
import { rivieraSecondaryButtonClass } from "./crm-riviera-ui";

export function ContactPagination({ total, page, pageSize, onPageChange, onPageSizeChange }: {
  total: number;
  page: number;
  pageSize: ContactPageSize;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: ContactPageSize) => void;
}) {
  const id = useId();
  const [mobileOptions, setMobileOptions] = useState(false);
  const { currentPage, totalPages, start, end, pages } = getContactPagination(total, page, pageSize);
  const selectClass = "h-9 rounded-lg border border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-surface)] px-2 text-sm text-[var(--crm-riviera-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--crm-riviera-bg-action)]";
  const range = (total ? start + 1 : 0) + "–" + end + " sur " + total + " contacts";

  function paginationControls(suffix: string) {
    return <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex items-center gap-2">
            <label htmlFor={id + suffix + "-size"} className="text-xs">Contacts par page</label>
            <select id={id + suffix + "-size"} value={pageSize} className={selectClass} onChange={event => { onPageSizeChange(Number(event.target.value) as ContactPageSize); setMobileOptions(false); }}>
              {contactPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor={id + suffix + "-page"} className="text-xs">Aller à la page</label>
            <select id={id + suffix + "-page"} value={currentPage} disabled={totalPages === 1} className={selectClass} onChange={event => { onPageChange(Number(event.target.value)); setMobileOptions(false); }}>
              {Array.from({ length: totalPages }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
            </select>
          </div>
    </div>;
  }

  return (
    <nav aria-label="Pagination des contacts" className="border-t border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-surface)] px-4 py-2 max-md:fixed max-md:inset-x-0 max-md:bottom-[calc(72px+env(safe-area-inset-bottom))] max-md:z-30 md:flex md:flex-col md:gap-3 md:bg-[var(--crm-riviera-bg-canvas)] md:py-4">
      <div className="flex items-center justify-between gap-2 md:hidden">
        <button type="button" className="min-h-12 text-left text-xs text-[var(--crm-riviera-text-secondary)]" aria-expanded={mobileOptions} aria-label={"Options de pagination, " + range} onClick={() => setMobileOptions(!mobileOptions)}>{range}</button>
        <div className="flex items-center gap-2">
          {currentPage > 1 && <Button type="button" aria-label="Précédent" className="size-12 rounded-2xl bg-[var(--crm-riviera-bg-accent)] text-[var(--crm-riviera-text-primary)]" onClick={() => onPageChange(currentPage - 1)}><ChevronLeft className="size-5" /></Button>}
          <Button type="button" className={rivieraSecondaryButtonClass} disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>Suivant</Button>
        </div>
        {mobileOptions && <div className="absolute inset-x-0 bottom-full border-y border-[var(--crm-riviera-border-default)] bg-[var(--crm-riviera-bg-surface)] p-4">{paginationControls("-mobile")}</div>}
      </div>
      <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
        <p role="status" aria-live="polite" className="text-xs text-[var(--crm-riviera-text-secondary)]">
          <span className="font-semibold text-[var(--crm-riviera-text-primary)]">Page {currentPage} sur {totalPages}</span>
          {" · "}{range}
        </p>
        {paginationControls("")}
      </div>
      <div className="hidden flex-wrap items-center justify-end gap-2 md:flex">
        <Button type="button" variant="outline" className="h-9 rounded-lg" disabled={currentPage === 1} onClick={() => onPageChange(currentPage - 1)}>Précédent</Button>
        <div className="flex flex-wrap items-center justify-center gap-1">
          {pages.map((number, index) => (
            <Fragment key={number}>
              {index > 0 && number - pages[index - 1] > 1 ? <span aria-hidden="true" className="px-1 text-xs">…</span> : null}
              <Button type="button" variant="ghost" aria-label={`Page ${number}`} aria-current={number === currentPage ? "page" : undefined} onClick={() => onPageChange(number)} className={`h-9 min-w-9 rounded-lg px-2 text-xs ${number === currentPage ? "bg-[var(--crm-riviera-bg-action)] text-white hover:bg-[var(--crm-riviera-bg-action)] hover:text-white" : "text-[var(--crm-riviera-text-secondary)]"}`}>{number}</Button>
            </Fragment>
          ))}
        </div>
        <Button type="button" variant="outline" className="h-9 rounded-lg" disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>Suivant</Button>
      </div>
    </nav>
  );
}
