# Base de donnees

Ce dossier regroupe la documentation liee a Supabase, aux migrations, schemas, imports et donnees immobilieres.

Fichiers actuels :

- La migration `202611300003_contact_project_details.sql` conserve séparément la commune de l’adresse, la résidence, la société d’achat et les critères de recherche. Une borne minimale ou maximale renseignée compte pour le budget dans le score. Les huit stades et délais gardent leurs plafonds de 25 et 20 points. Le référentiel de communes déjà embarqué dans le CRM sert à préremplir les communes à partir du code postal.

- `202611300001_manual_contact_search.sql` enregistre le contact et sa recherche d’achat dans une transaction. L’adresse du client reste dans la fiche, tandis que la commune recherchée appartient au projet. La recherche contient le budget maximal, le type de bien, la commune, la surface minimale et le nombre minimal de pièces. Pour un terrain, la constructibilité et la viabilisation remplacent les pièces.
- À la création, le score d’intérêt estimé sur 100 combine la maturité du projet (stade 25, délai 20, description 5) et la précision de ses critères (50 points). Pour un achat, la répartition est de 15 pour le budget, 10 pour la commune, 10 pour le type, 8 pour la surface et 7 pour les pièces. Pour un terrain, elle est de 15 pour le budget, 10 pour la commune, 5 pour le type, 8 pour la surface, 7 pour la constructibilité et 5 pour la viabilisation. Pour une vente, une estimation ou une autre demande, le budget vaut 30 points et la commune 20. Un critère absent vaut zéro et le total reste sur 100. Le détail des points est conservé avec le score.
- La migration `202611300002_recalculate_existing_contact_scores.sql` applique ce barème aux fiches actives qui ont un projet identifiable ou un ancien score automatique. Elle conserve les scores manuels et les fiches déjà évaluées au barème 2. Le calcul utilise la recherche active la plus récente si elle existe.


- `PROPERTY_IMPORTS.md`

Code associe :

- `supabase/schema.sql`
- `supabase/migrations/`
- `src/types/`
