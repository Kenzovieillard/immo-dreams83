import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin-auth";
import { completenessFields, contactMissingFields, contactProjectEvidence } from "@/lib/contact-completeness";
import { readAll } from "@/lib/statistics-service";
import { getSupabaseAdminClient } from "@/lib/supabase";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requireAdminSession("crm.read");
  if (auth.response) return auth.response;

  const value = new URL(request.url).searchParams.get("champ");
  const field = completenessFields.find(([key]) => key === value)?.[0];
  if (!field) return NextResponse.json({ success: false, message: "Champ inconnu." }, { status: 400, headers });

  const db = getSupabaseAdminClient();
  if (!db) return NextResponse.json({ success: false, message: "Le CRM est indisponible." }, { status: 503, headers });
  const owner = auth.session.profile.role === "AGENT" ? auth.session.user.id : null;

  try {
    const contacts = db.from("contacts").select("id,phone,email,contact_role,request_type,city,estimated_budget,interest_score_basis").eq("archived", false);
    const needsProjects = ["project", "sector", "budget"].includes(field);
    const leads = db.from("leads").select("id,contact_id,city,archived,status,pipeline_stage,budget_min,budget_max").eq("archived", false).not("contact_id", "is", null);
    const searches = db.from("buyer_searches").select("id,contact_id,status,cities,min_budget,max_budget").eq("status", "active").not("contact_id", "is", null);
    const [rows, dossiers, buyerSearches] = await Promise.all([
      readAll("Contacts", (from, to) => (owner ? contacts.eq("assigned_to", owner) : contacts).order("id").range(from, to)),
      needsProjects ? readAll("Dossiers", (from, to) => (owner ? leads.eq("assigned_to", owner) : leads).order("id").range(from, to)) : [],
      needsProjects ? readAll("Recherches", (from, to) => (owner ? searches.eq("assigned_to", owner) : searches).order("id").range(from, to)) : [],
    ]);
    const evidence = contactProjectEvidence(new Set(rows.map(({ id }) => id)), dossiers, buyerSearches);
    const ids = rows.filter((contact) => contactMissingFields(contact, evidence.get(contact.id)).includes(field)).map(({ id }) => id);
    return NextResponse.json({ success: true, ids }, { headers });
  } catch (error) {
    console.error("[CRM complétude]", error instanceof Error ? error.message : "erreur inconnue");
    return NextResponse.json({ success: false, message: "Impossible de charger les fiches à compléter." }, { status: 503, headers });
  }
}
