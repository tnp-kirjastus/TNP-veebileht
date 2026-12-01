-- Migration 040: privaatne bucket toodete lisamaterjalidele (PDF sisunäidised,
-- Word-dokumendid, muud manused). Impordipakettides (ZIP/lahtised failid)
-- ISBN-nimelised failid talletatakse siia kujul <ISBN>/<failinimi>.
-- Ainult service_role pääseb ligi; avalik esitlus lisatakse eraldi
-- (sisunäidise väli + allalaadimislink, etapp 2).
-- Märkus: bucket loodi ka Storage API kaudu (28.09.2026) — ON CONFLICT
-- kaitseb topeltloomise eest.

INSERT INTO storage.buckets (id, name, public)
VALUES ('product-assets', 'product-assets', false)
ON CONFLICT (id) DO NOTHING;
