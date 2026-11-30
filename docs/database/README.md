# Base de donnees

Ce dossier regroupe la documentation liee a Supabase, aux migrations, schemas, imports et donnees immobilieres.

Fichiers actuels :

- La migration `202611300003_contact_project_details.sql` conserve séparément la commune de l’adresse, la résidence, la société d’achat et les critères de recherche. Une borne minimale ou maximale renseignée compte pour le budget dans le score. Les huit stades et délais gardent leurs plafonds de 25 et 20 points. Le référentiel de communes déjà embarqué dans le CRM sert à préremplir les communes à partir du code postal.

- `202611300001_manual_contact_search.sql` enregistre le contact et sa recherche d’achat dans une transaction. L’adresse du client reste dans la fiche, tandis que la commune recherchée appartient au projet. La recherche contient le budget maximal, le type de bien, la commune, la surface minimale et le nombre minimal de pièces. Pour un terrain, la constructibilité et la viabilisation remplacent les pièces.
- À la création, le score d’intérêt estimé sur 100 combine la maturité du projet (stade 25, délai 20, description 5) et la précision de ses critères (50 points). Pour un achat, la répartition est de 15 pour le budget, 10 pour la commune, 10 pour le type, 8 pour la surface et 7 pour les pièces. Pour un terrain, elle est de 15 pour le budget, 10 pour la commune, 5 pour le type, 8 pour la surface, 7 pour la constructibilité et 5 pour la viabilisation. Pour une vente, une estimation ou une autre demande, le budget vaut 30 points et la commune 20. Un critère absent vaut zéro et le total reste sur 100. Le détail des points est conservé avec le score.
- La migration `202611300002_recalculate_existing_contact_scores.sql` applique ce barème aux fiches actives qui ont un projet identifiable ou un ancien score automatique. Elle conserve les scores manuels et les fiches déjà évaluées au barème 2. Le calcul utilise la recherche active la plus récente si elle existe.
- La migration `202611300004_contact_interest_v3.sql` rééquilibre le score et recalcule les fiches actives éligibles au nouveau barème. Elle conserve les scores manuels et les archives. Le score attribue jusqu’à 55 points à l’avancement, au délai et à la description, puis 45 aux critères immobiliers. Pour un achat, le budget compte pour 15 points, la commune 10, le type 8, la surface 7 et les pièces 5. Pour un terrain, les 20 derniers points couvrent le type (5), la surface (5), la constructibilité (6) et la viabilisation (4). Pour une vente, le budget vaut 25 points et la commune 20.
- Les pénalités s’appliquent aux freins déclarés. Un report retire 12 points et une mise en pause 25. Le frein principal peut retirer 8 points pour une vente préalable indispensable, 15 pour un blocage administratif ou juridique et 20 pour un financement refusé. Un abandon ramène le score à zéro. En l’absence d’information, le critère vaut zéro et le score ne descend jamais sous zéro. Le détail et la version du barème sont enregistrés avec le score.
- La migration `202611300005_live_contact_interest.sql` attribue un score à chaque contact et le recalcule dans la transaction qui enregistre ses données de projet, les critères de recherche ou les informations du dossier lié. Une écriture sans changement de critère ne remplace pas le score. Les contacts importés sans projet identifiable peuvent recevoir zéro avec un marqueur de données insuffisantes. Un score manuel existant est conservé lors de la migration et jusqu'à la prochaine modification d'un critère du barème.


- `PROPERTY_IMPORTS.md`

Code associe :

- `supabase/schema.sql`
- `supabase/migrations/`
- `src/types/`
