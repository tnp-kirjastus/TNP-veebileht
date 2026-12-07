-- Meedia sünkroonimise järjekord: kui impordi ajal jääb /meedia failide
-- toomine ajapiiri tõttu pooleli, jätkab järgmine sessioon siit, ilma et
-- kogu tootefaili peaks uuesti importima.

create table if not exists commerce.media_sync_queue (
  product_id uuid primary key references commerce.products(id) on delete cascade,
  sku text not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_media_sync_queue_pending
  on commerce.media_sync_queue (created_at)
  where status = 'pending';

-- Ainult teenuse-roll (admin) pääseb ligi; avalikku poliitikat ei ole.
alter table commerce.media_sync_queue enable row level security;
grant all on commerce.media_sync_queue to service_role;
