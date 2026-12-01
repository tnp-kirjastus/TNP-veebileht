-- Kujunduse seaded (aktsentvärvid, menüü ikoon) ühte JSONB veergu.
-- Varem kirjutas admin kujunduse väärtused, aga veerg puudus ja need läksid kaotsi.
alter table content.settings add column if not exists theme jsonb;

comment on column content.settings.theme is
  'Kujundus: accentColor, accentColorDark, navIconUrl, navIconHeight';
