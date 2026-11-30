# CRM

Ce dossier regroupe la documentation metier CRM : prospects, contacts, biens, pipeline, qualification, rappels, priorites commerciales et recettes.

Fichiers actuels :

- `CRM_CONTACT_QUALIFICATION.md`
- `CRM_V3_IMPLEMENTATION.md`
- `V2_5_RECETTE.md`
- `V2_6_RECETTE.md`
- `V3.md`
- `V3_PHASE_3_CRM_COMMERCIAL.md`

Code associe :

- `src/app/admin/`
- `src/app/crm-preview/`
- `src/app/crm-preview-qa/`
- `src/types/`
- `src/lib/`

## Files de suivi Contacts

- Tous affiche les fiches actives. Chaque fiche active appartient à une seule autre file, selon l’ordre suivant.
- À relancer regroupe les fiches dont une tâche de suivi est échue et ouverte, même si elles sont qualifiées.
- Qualifiés regroupe les fiches validées commercialement qui n’ont pas de relance échue.
- Nouveaux regroupe les fiches de moins de sept jours avec le statut Nouveau qui attendent un premier traitement. À qualifier contient les autres fiches actives à examiner.
- Archivés regroupe les fiches archivées par un membre habilité. Le score priorise les fiches au sein des listes et ne déclenche aucun archivage.

### Suggestion d’archivage

La liste « Archivage à examiner » présente les projets déclarés clos et les fiches ayant au moins deux relances explicitement consignées sans réponse dans les 30 derniers jours. Une réponse consignée remet le compteur à zéro. Les dossiers actifs et tâches ouvertes excluent la fiche de la liste. Le score aide à trier les suggestions, du plus faible au plus élevé. La fiche conserve son historique et passe dans Archivés après confirmation d’un conseiller, avec une nouvelle vérification des conditions et une trace au journal.
