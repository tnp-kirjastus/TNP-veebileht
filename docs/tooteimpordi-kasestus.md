# Tooteimpordi korrastus — käestusjuhend (seis 28.09.2026)

Jätkuvestluse juhend: kui kasutaja palub "tooteid importima hakata" või viitab
korrastatud klienditabelile, loe see enne läbi. Ära tuleta fakte uuesti —
kõik allpool on kontrollitud live-andmebaasi ja kliendi faili peal.

## 1. Olukord lühidalt

Klient (Tänapäeva toimetus) liigitas Excelis käsitsi ~814 aktiivset raamatut
uue kahetasandilise kategooriapuu järgi. Me korrastasime faili ja lisasime
Juhis-lehe. **Klient kinnitab faili → alles siis ehitame süsteemi.** Kinnituse
hetk pole teada — enne kooditööd küsi kasutajalt.

Kliendile on lubatud (kiri saadetud/ kinnitatud):
1. DB kategooria nimeparandus `Lastekirjanduskeskus soovitab` →
   `Lastekirjanduse keskus soovitab`.
2. Import loeb nelja uut veergu; tundmatud nimed annavad vea (mitte vaikne vahelejätmine).
3. Ühekordne puhastus: aktiivsete toodete vanad (pärand) kategooriaseosed
   eemaldatakse ja imporditakse tabelist puhtalt peale.
4. Sooduskuupäevad parsitakse samamoodi nagu ilmumiskuupäev.

## 2. Failid

- Originaal (PUIUTAMATA): `D:\WORKS\TNP\raamatud (uuele veebilehele).xlsx`
- Korrastatud koopia (impordi sisend):
  `D:\WORKS\TNP\raamatud (uuele veebilehele) - korrastatud 28.09.2026.xlsx`
  - Leht 1 `Worksheet` = andmed (peab jääma esimeseks — import loeb SheetNames[0]).
  - Leht 2 `Juhis` = kliendile mõeldud selgitus.
  - Kategooriaveerud: **AG=“Kategooria 1”, AH=“Alamkategooria 1”, AI=“Kategooria 2”, AJ=“Alamkategooria 2”** (0-põhised indeksid 32–35; veerg 31 on tühi vahe).
  - Reegel, mida klient järgib: alamkategooria täidetud → kehtib see; muidu vanem.
    Max 2 haru toote kohta.
- Kliendi kiri + meie vastuse mustand on eelneva vestluse ajaloos (pole failina
  salvestatud). Kui vaja, küsi kasutajalt.

## 3. Kontrollitud faktid (28.09.2026)

- DB-s 2881 toodet, neist **784 aktiivset**; tabel katab **784/784** (lünki pole).
- Korrastatud faili 30 kategoorianime klapivad 100% puuga (peale rename'i).
- Pärandmust DB-s: juur `Ilukirjandus` 1704 toodet, `Hobid > Varia` 1185,
  `Kultuur > Teatmeteosed` 306; enamik alamkategooriaid tühjad.
- Kategooriapuu (name_et; juur → alamad):
  - Ajalugu ja poliitika · Elulood ja memuaarid · Loodus · Kinkeraamatud (alamaid pole)
  - Ilukirjandus → Ajaviitekirjandus, Huumor, Kaasaegne ilukirjandus, Luule,
    Noortekirjandus, Põnevus ja krimi, Ulme ja fantaasia
  - Lasteraamatud → Laste ilukirjandus [laste-ilukirjandus],
    Lastekirjanduse keskus soovitab [lastekirjanduskeskus-soovitab],
    Teatmekirjandus [laste-teatmekirjandus]
  - Kultuur → Kirjandus, Teater muusika film, Teatmeteosed
  - Keha ja hing → Psühholoogia, Suhted ja perekond, Tervis
  - Hobid → Käsitöö, Lemmikloomad, Reisimine, Sport, Varia
  - (juur `Arhiiv / läbi müüdud` [arhiiv] on tühi — arhiiv toimib lipu kaudu)
- Storefront: `category_slugs` filter laiendab alamatega rekursiivselt
  (RPC `search_products`, cat_tree) → lehele piisab lehe- (alam-) kategooriast.
- Arhiivsed tooted on avalikud ilma hinnata; klient liigitab arhiivi hiljem.
- Import käitub praegu nii (`src/app/haldus/import-actions.ts`):
  - kategooriad: üks veerg, `|`-eraldi, **täpne `name_et` vaste**, tundmatud
    **vaikselt vahele**; ainult **lisab** (upsert), ei kustuta kunagi;
  - `sale_start`/`sale_end` kirjutatakse toorelt (rida ~660-667) — DD.MM.YYYY
    või Exceli seeria **ei toimi** (Postgres date viga). `release_date` kasutab
    `parseReleaseDate`-d (DD.MM.YYYY, seeriad, `|`-loendid) — seda korda jäljenda.
- Impordi veerumapping on päisenime-tundlik (tõstutundlik, normaliseerimata).
  Vaikimisi mapping `categories: "tootekategooriad"` osutab vanale WP-veerule —
  **sedas ei tohi enam kasutada** (vastasel korral lisanduks pärandnimed!).
- Faili kuupäevad: korrastatud versioonis kõik PP.KK.AAAA tekstina (679 lahtrit
  teisendatud). Kliendi juhend: edaspidi alati tekstina.
- Excel seeriakontroll: 44652 = 31.03.2022, 47088 = 30.11.2028, 46310 = 15.10.2026.

## 4. Otsused, mida enne kooditööd kinnitada

1. **Kas klient on faili kinnitanud?** (kui jah, võib alustada)
2. **Puhastuse mehhanism — soovitus Variant A:**
   impordile valik „Asenda kategooriad" (checkbox): toote kohta, mille real
   **vähemalt üks** neljast kategoorialahtrist on täidetud, kustuta enne
   olemasolevad `product_categories` read ja sisesta uued. Täiesti tühjade
   kategoorialahtritega ridu EI puuduta (nii jäävad arhiivsed tooted ja
   hinnalaadid puutumata — vt p. 3: tabel katab 784/784 aktiivset, tühjad read
   on arhiivsed). Variant B oleks käsitsi SQL `DELETE` + kohene import
   (hooldusaken live'is) — ainult kui A-t ei taheta.
3. Slug `lastekirjanduskeskus-soovitab` jääb rename'il samaks (pretsedent:
   migratsioon 038; kategoorial 0 toodet, linke pole — võib ka uuendada, kuid
   pole vaja).

## 5. Teostusplaan

### 5.1 Migratsioon 043 (nimeparandus) — TEHTUD 01.12.2026
> Märkus 28.09.2026: nr 040 võeti `product-assets` bucket'i migratsioonile
> (impordipaketi täienduse käigus, vt p. 6), nr 041 on kassivalik ja nr 042 teema-seaded — nimeparandus sai numbri 043.
- `supabase/migrations/043_lastekirjanduse_keskus_rename.sql` — UPDATE
  `commerce.categories SET name_et='Lastekirjanduse keskus soovitab'
  WHERE slug='lastekirjanduskeskus-soovitab'` (mustri järgi 038).
- Rakendatud DML-ina Supabase API kaudu (service-role), kategoorial oli 0 toodet.
  Otsinguvektori uuendab trigger. `db:types` regenererima EI pea (andmemuudatus, mitte skeem).
- **Import tehtud 01.12.2026 ilma kategooriaveeruga** (4 veeru tugi veel puudub) — nimeparandus ootab järgmist kategooriaimporti.

### 5.2 Impordi kooditööd
Failid: `src/app/haldus/import-actions.ts`, `src/app/haldus/(protected)/import/page.tsx`,
`src/lib/import-parse.ts`, testid `src/lib/import-parse.test.ts`,
`src/app/haldus/import-actions.test.ts`.

1. Mapping-uued võtmed: `category_1`, `subcategory_1`, `category_2`,
   `subcategory_2`; impordi lehe „Seosed" plokki 4 select'i, vaikimisi täpsed
   päised `Kategooria 1` jne. Vana `categories`-välja vaikimisi tühjaks
   (vältimaks WP-pärandveeru kogemata kaasamist).
2. `import-actions.ts`: koosta toote kategoorianimede loend neljast veerust
   (alam eelistatud, muidu vanem; dedupe). Säilita `name_et` täpne vaste.
3. Tundmatud nimed: kogu nimekiri → lisa rea `errors`-isse (compare-etapis
   nähtav), ära jäta vaikselt vahele. Null tundmatut = kriteerium impordile.
4. `sale_start`/`sale_end`: parsi `parseEtDate`-ga (`import-parse.ts`);
   kehtetu väärtus → rea hoiatus, mitte DB-viga. Ära kirjuta toorelt.
5. Variant A „Asenda kategooriad": kui lülitatud ja real on ≥1 kategooria,
   `delete from product_categories where product_id=…` enne upserte.
6. Testid: `import-parse.test.ts` laienda (kuupäevad); import-actions testides
   kata: 4 veeru loogika, alam-eelistus, tundmatu nime viga, replace-režiim.
   `npm test`, `npm run typecheck`, `npm run lint`.

### 5.3 Import ise (kui kood tehtud ja klient kinnitanud)
1. Võta kliendilt viimane failiversioon (ära kasuta vana koopiat pimesi —
   kui klient on midagi muutnud, tee 3. p. kontroll uuesti: kategoorianimede
   ristkontroll DB vastu, tundmatud = 0).
2. `/haldus/import` → täisrežiim („full") korrastatud failiga, mapping kontroll
   (eriti 4 kategooriaveergu), „Asenda kategooriad" sees, „Võrdle" → null viga.
3. Rakenda. Aken on lühike (minutid) — teha vähese liikluse ajal.
4. Arhiivseid ridu import ei liiguta kategooriates (tühjad lahtrid), kuid nende
   muud väljad uuenevad tavapäraselt — see on oodatud.

### 5.4 Verifikatsioon peale importi
- DB: iga kategooria toodete arv (päring products→product_categories grupeeritult)
  vs tabelist oodatav; juur-`Ilukirjandus` ei tohi enam olla ~1700.
- Stikproov live: `/raamatud?category=laste-ilukirjandus`,
  `/raamatud?category=lastekirjanduskeskus-soovitab` (10+2 raamatut),
  `/raamatud?category=ponevus-ja-krimi`; tooteleht nt „Tähtsate asjade suvi"
  (peab olema Laste ilukirjandus + Lastekirjanduse keskus soovitab).
- Ettetellija „Lühhike öppetus Eesti kultuurist" (SKU 9789916178942): hind ja
  soodushind nähtaval, ilmumiskuupäev 15.10.2026, soodusaken 25.09–15.10.2026.

## 6. Etapp 2 (kliendi vastused ootel — ÄRA ehita enne kinnitust)

**TEHTUD 28.09.2026 (infrastruktuur, ei vaja kliendi kinnitust):**
- Kaanepiltide responsiivsed variandid: impordi/uploadi käigus genereeritakse
  `<hash>_w400.webp` + `_w800.webp` (sharp, ilma Supabase'i tasulise
  transformatsioonita); kaart + tooteleht kasutavad srcset-i. Ühekordne
  backfill vanadele `products/`-kaantele: `npm run covers:variants`.
  NB! 28.09.2026 seisuga on KÕIK toodete kaaned veel legacy `<isbn>.webp`
  staatikafailid `public/covers/`-st (2914 tk) — neile srcset ei rakendu
  (muutumatu käitumine); soovi korral eraldi otsus hiljem.
- Impordipakett: mitu ZIP-i ja/või lahtiseid faile (png/jpg/webp → kaaned,
  pdf/doc/docx/xlsx → privaatne `product-assets` bucket võtmega
  `<ISBN>/<failinimi>`). Sobitamine failinime tüve järgi ISBN-10/13;
  duplikaadid = ambiguous-hoiatus; sobitamatud failid = võrdluse hoiatused.
  Bucket loodud Storage API kaudu + migratsioon 040 (ON CONFLICT DO NOTHING).

**TEHTUD 03.12.2026:**
- Tootegaleriid: `commerce.product_images` read (`product_id`, `url`,
  `sort_order`) + tootelehe galerii (pisipildid, suurem pilt). Vanade galeriide
  ühekordne import vanalt tnp.ee WooCommerce'i lehelt:
  `node scripts/import-product-galleries.mjs --sku <ISBN,...> [--apply]`;
  pildid lähevad `covers` bucketisse võtmega `products/<id>/gallery/<hash>.webp`.
- Meediasünk impordi ajal: kui Adminis rakendatakse import, otsitakse iga
  imporditud toote puuduv kaanepilt + galerii kirjastuse avalikust kataloogist
  `https://tnp.ee/tooted/meedia` (nimi `<ISBN>.JPG`, galerii `<ISBN>_1.jpg`,
  `_2`, …; proovitakse ka ISBN-10/13 varianti ja laiendi suurtähte).
  Olemasolevat kaant ega galeriid ei kirjutata üle. Töö käib impordi sees
  (väike paralleelsus, 2-minutiline ajabudžet) — eraldi cronit ega skripti ei
  ole; ajapiiri taha jäänud tooted võetakse järgmisel impordil uuesti ette.
  `PUBLISHER_MEDIA_BASE_URL` saab allika vajadusel ümber suunata.
- Legacy kaanefailide tõstutundlikkus: `npm run covers:check` võrdleb DB
  `cover_image` viiteid `public/covers` failidega (case-insensitive) ja
  `npm run covers:fix` nimetab failid DB viite järgi ümber. Linux/Vercel ei
  leia `978....JPG` faili, kui DB viitab `978....jpg`.

**OOTAB VEEL:**
- **Sisunäidiste sidumine tootega:** `products.sample_pdf_key` veerg (DDL —
  SQL editor) + „Vaata sisunäidist" nupp + `product-assets` failide linkimine.
  722 vana tnp.ee PDF-i migratsioon skriptiga (Content-veeru linkidest,
  ISBN-järgi) + linkide ümberkirjutamine uutele URL-idele.
- **Sisunäidised:** soovitatud eraldi PDF-väli + „Vaata sisunäidist" nupp
  (galerii hiljem). Link-tekstis (Bowie-muster) toimib täna Content-veeru kaudu.
  Vanad tnp.ee/wp-content lingid surevad — PDF-id tuleb Storage'isse. Ootab:
  kliendi valik + maht (kümned/sajad → massimport?).
- **Kampaania-veerg:** uus veerg „Kampaania" (`|`-eraldi) → `content.campaigns`
  + `campaign_products` sünk; kampaaniate avalikud lehed + esilehe sektsiooni
  allikas. „Viimased eksemplarid" soovitada automaatselt laoseisust (1–5 tk).
- **Kass menüüribale:** link kassinimekirjale (kampaania/kollektsiooni kaudu).
  Graafika: autoriõigus! — kliendi illustraator (nt Karel Korp) või litsents.
- Klient teadis: `Toote Ilmumiskuupäev` `|`-loendid = kordustrükid (juba toimib;
  import võtab varaseima, `editions`-i ei puuduta).

## 7. Tehnilised märkused (selle masina nüansid)

- Supabase Windowsil: alati `$env:NODE_OPTIONS='--use-system-ca'` node-skriptidele.
- `.env.local` lugemine node -e skriptis: käsitsi parsida (dotenv-paketti pole).
- PostgREST piir 1000 rida — lehitse `.range()`-ga (vt eelnevad mustrid).
- `node -e` pikkade päringutega Windowsis: stdout kaob protsessi tapmisel ja
  vahelduvad TLS-hangumised — kirjuta tulemid faili ja välju ilma
  `process.exit(0)`-ta (libuv assert) või lase loopil lõppeda.
- Projektireeglid: vt `AGENTS.md` (kataloog ainult `src/lib/db/catalog.ts`,
  force-dynamic, migratsioonid käsitsi SQL editoris, types regen peale
  skeemimuudatusi, archived/upcoming hinnareeglid).

## 8. Kaanepiltide allikas (SSH)

Kaaned ja lisamaterjalid asuvad kirjastuse serveris, mis on selle masina
SSH-konfiguratsioonis aliasena `tnp` (`~/.ssh/config`, võti
`~/.ssh/tnp_ed25519_key`). Serveri aadressi ega võtit repos ei hoita.

- Peamine pildikaust:
  `/data01/virt2340/domeenid/www.tnp.ee/htdocs/tooted/meedia` —
  failid on ISBN-nimelised (`<ISBN>.jpg`, mõned `<ISBN>.pdf`).
- Vanad pildid:
  `/data01/virt2340/domeenid/www.tnp.ee/htdocs/wp-content/uploads/...`
  (WordPressi suurused; võta originaal ilma `-WxH` sufiksita).
- Kohalik peegel: `D:\WORKS\TNP\htdocs\tooted\meedia` (võib olla ajast maas,
  kontrolli alati SSH-kataloogi vastu).
- Importimine: pane pildid ZIP-i nimega `<ISBN>.<ext>` ja laadi
  `/haldus/import` lehel „Lisafailid” välja kaudu üles. Sobitamine käib
  failinime tüve (ISBN-10/13) järgi.
