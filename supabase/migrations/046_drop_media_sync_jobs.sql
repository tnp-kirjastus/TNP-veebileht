-- Migration 045: eemaldab 044 loodud meediajärjekorra.
-- Meedia (kaanepilt + galerii) otsitakse nüüd sünkroonselt Admini impordi
-- käigus (applyImport), automaatset taustatööd ega cronit ei kasutata.

DROP FUNCTION IF EXISTS commerce.finish_media_job(UUID, UUID, TEXT, JSONB, TEXT);
DROP FUNCTION IF EXISTS commerce.claim_media_jobs(UUID, INTEGER);
DROP FUNCTION IF EXISTS commerce.enqueue_media_jobs(JSONB);
DROP TABLE IF EXISTS commerce.media_sync_jobs;
