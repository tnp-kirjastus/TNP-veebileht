-- Migration 043: Lasteraamatute alamkategooria "Lastekirjanduskeskus soovitab"
-- → "Lastekirjanduse keskus soovitab" (kliendile lubatud nimeparandus).
-- Slug (lastekirjanduskeskus-soovitab) ja seosed jäävad samaks; otsinguvektorid
-- uuendab trigger trg_category_name_search automaatselt.

UPDATE commerce.categories
SET name_et = 'Lastekirjanduse keskus soovitab'
WHERE slug = 'lastekirjanduskeskus-soovitab'
  AND name_et = 'Lastekirjanduskeskus soovitab';
