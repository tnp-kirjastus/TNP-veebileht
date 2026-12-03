-- Migration 044: kirjastuse meediakataloogi automaatne sünk.
-- Admin import paneb tooted järjekorda (commerce.enqueue_media_jobs) ja
-- /api/cron/media töötleb järjekorda partii kaupa, otsides faile
-- https://tnp.ee/tooted/meedia kataloogist (nimi = ISBN, galerii = ISBN_N).

CREATE TABLE IF NOT EXISTS commerce.media_sync_jobs (
  product_id   UUID PRIMARY KEY REFERENCES commerce.products(id) ON DELETE CASCADE,
  sku          TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  lease_id     UUID,
  leased_until TIMESTAMPTZ,
  last_error   TEXT,
  result       JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_sync_jobs_status
  ON commerce.media_sync_jobs (status, created_at);

ALTER TABLE commerce.media_sync_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON commerce.media_sync_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON commerce.media_sync_jobs TO service_role;

-- Paneb tooted järjekorda. Juba töötavat tööd ei katkestata (WHERE välistab
-- running-rea), seega import ja cron võivad samal ajal töötada.
CREATE OR REPLACE FUNCTION commerce.enqueue_media_jobs(p_jobs JSONB)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_count INTEGER;
BEGIN
  WITH input AS (
    SELECT (item->>'product_id')::uuid AS product_id, item->>'sku' AS sku
    FROM jsonb_array_elements(p_jobs) AS item
  ), queued AS (
    INSERT INTO commerce.media_sync_jobs (product_id, sku)
    SELECT product_id, sku FROM input
    ON CONFLICT (product_id) DO UPDATE
    SET sku = EXCLUDED.sku,
        status = 'pending',
        attempts = 0,
        last_error = NULL,
        updated_at = now()
    WHERE commerce.media_sync_jobs.status <> 'running'
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM queued;
  RETURN v_count;
END;
$$;

-- Atomiline partii võtmine (lease 10 min). Aegunud lease'iga read saab uuesti võtta.
CREATE OR REPLACE FUNCTION commerce.claim_media_jobs(
  p_worker_id UUID,
  p_batch_size INTEGER DEFAULT 10
)
RETURNS SETOF commerce.media_sync_jobs
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH claimed AS (
    SELECT product_id FROM commerce.media_sync_jobs
    WHERE status = 'pending'
       OR (status = 'running' AND leased_until < now())
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT least(greatest(p_batch_size, 1), 50)
  )
  UPDATE commerce.media_sync_jobs job
  SET status = 'running',
      lease_id = p_worker_id,
      leased_until = now() + interval '10 minutes',
      attempts = job.attempts + 1,
      updated_at = now()
  FROM claimed
  WHERE job.product_id = claimed.product_id
  RETURNING job.*;
$$;

-- Lõpetab töö ainult õige lease'i omanik. pending = uuesti proovimiseks.
CREATE OR REPLACE FUNCTION commerce.finish_media_job(
  p_product_id UUID,
  p_lease_id UUID,
  p_status TEXT,
  p_result JSONB DEFAULT NULL,
  p_error TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_status NOT IN ('pending', 'done', 'failed') THEN
    RAISE EXCEPTION 'invalid media job status: %', p_status;
  END IF;
  UPDATE commerce.media_sync_jobs
  SET status = p_status,
      lease_id = NULL,
      leased_until = NULL,
      result = COALESCE(p_result, result),
      last_error = left(p_error, 500),
      updated_at = now()
  WHERE product_id = p_product_id
    AND lease_id = p_lease_id
    AND status = 'running';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION commerce.enqueue_media_jobs(JSONB),
  commerce.claim_media_jobs(UUID, INTEGER),
  commerce.finish_media_job(UUID, UUID, TEXT, JSONB, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION commerce.enqueue_media_jobs(JSONB),
  commerce.claim_media_jobs(UUID, INTEGER),
  commerce.finish_media_job(UUID, UUID, TEXT, JSONB, TEXT)
  TO service_role;
