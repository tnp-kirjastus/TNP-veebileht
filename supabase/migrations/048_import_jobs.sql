-- Automaatne kataloogiimport: töö ja selle tükid elavad andmebaasis, et import
-- jätkuks ka siis, kui brauser suletakse või funktsiooni ajalimiit saabub.

create table if not exists commerce.import_jobs (
  id uuid primary key default gen_random_uuid(),
  file_name text,
  mode text not null default 'partial' check (mode in ('full', 'partial', 'stock', 'price')),
  mapping jsonb not null default '{}'::jsonb,
  files jsonb not null default '[]'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'processing', 'done', 'failed', 'cancelled')),
  total_rows integer not null default 0,
  processed_rows integer not null default 0,
  summary jsonb not null default '{}'::jsonb,
  last_error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists commerce.import_job_rows (
  job_id uuid not null references commerce.import_jobs(id) on delete cascade,
  chunk_index integer not null,
  rows jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  attempts integer not null default 0,
  last_error text,
  claimed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (job_id, chunk_index)
);

create index if not exists idx_import_job_rows_pending
  on commerce.import_job_rows (job_id, chunk_index)
  where status = 'pending';

-- Võtab järgmise töötlemata tüki. FOR UPDATE SKIP LOCKED hoiab ära selle, et
-- kaks samaaegset päringut sama tükki töötleksid.
create or replace function commerce.claim_import_chunk(p_job_id uuid)
returns table (chunk_index integer, rows jsonb, attempts integer)
language sql
security definer
set search_path = commerce, pg_temp
as $$
  update commerce.import_job_rows r
     set status = 'processing', claimed_at = now(), attempts = r.attempts + 1, updated_at = now()
   where (r.job_id, r.chunk_index) = (
     select jr.job_id, jr.chunk_index
       from commerce.import_job_rows jr
      where jr.job_id = p_job_id and jr.status = 'pending'
      order by jr.chunk_index
      for update skip locked
      limit 1
   )
  returning r.chunk_index, r.rows, r.attempts;
$$;

-- Ainult teenuse-roll (admin) pääseb ligi; avalikku poliitikat ei ole.
alter table commerce.import_jobs enable row level security;
alter table commerce.import_job_rows enable row level security;
grant all on commerce.import_jobs to service_role;
grant all on commerce.import_job_rows to service_role;
grant execute on function commerce.claim_import_chunk(uuid) to service_role;
