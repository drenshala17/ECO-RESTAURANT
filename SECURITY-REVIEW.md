# ECO-RESTAURANT — Auditimi teknik

**Fusha:** siguria, funksionaliteti dhe performanca e kodit aktual.
**Vlerësimi:** auditim i repository-t, pa lidhje me Neon/Vercel dhe pa ekzekutim SQL.
**Kufijtë:** `.env.local` dhe vlerat e secrets nuk u lexuan. Migrimet nuk u aplikuan.

## Vlerësimet

| Kategoria | Nota / 10 |
|---|---:|
| Siguria | 7.5 |
| Funksionaliteti | 6.5 |
| Performanca | 6.0 |
| **Mesatarja e përgjithshme** | **6.7** |

## Gjetjet kryesore

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `eco-restaurant/app/api/staf/inventory/route.ts` | 231-239 | Përditësimi absolut i stokut mund të mbishkruajë zbritjen e një porosie nëse paneli dërgon një sasi të vjetër pas pranimit të porosisë. | 9/10 |
| 2 | 🟡 MEDIUM | `eco-restaurant/next.config.ts` | 1-17 | Repository nuk konfiguron CSP, `frame-ancestors`/X-Frame-Options, HSTS ose headers të ngjashëm mbrojtës; konfigurimi i jashtëm i Vercel-it nuk u verifikua. | 8/10 |
| 3 | 🟡 MEDIUM | `eco-restaurant/app/api/orders/route.ts`; `eco-restaurant/app/api/staf/owner/orders/route.ts` | 264-287; 69-147 | Historiku i klientit dhe lista e plotë e porosive të Owner-it nuk kufizohen me pagination në kërkesat e zakonshme; ngarkesa dhe memoria rriten me të dhënat. | 9/10 |
| 4 | 🟡 MEDIUM | `eco-restaurant/app/api/staf/owner/overview/route.ts` | 48-70 | Statistikat agregojnë të gjithë tabelën `orders` në çdo kërkesë, pa kufi kohor ose cache. | 9/10 |
| 5 | ⚪ LOW | `eco-restaurant/app/api/db-test/route.ts` | 9-27 | Endpoint-i diagnostikues është publik; rate-limited, por zbulon disponueshmërinë/kohën e DB-së dhe në gabim përmend emrin e konfigurimit `DATABASE_URL`. | 10/10 |
| 6 | ⚪ LOW | `eco-restaurant/app/page.tsx` | 344 | Numërimi mbrapsht shkakton përditësim React çdo 100 ms në komponentin e madh të faqes, pra deri në 10 renderime/sekondë për kohëzgjatjen e anulimit. | 9/10 |
| 7 | ⚪ LOW | `eco-restaurant/app/client-notifications.tsx` | 216-240 | Historiku i porosive ngarkohet vetëm herën e parë dhe ruhet në state; nuk rifreskohet kur ndryshojnë statuset derisa komponenti të ringarkohet. | 9/10 |
| 8 | ⚪ LOW | `eco-restaurant/app/staf/pronari/inventari/page.tsx` | 13-22 | Faqja e inventarit të Owner-it është ende placeholder; menaxhimi aktual i stokut bëhet nga paneli i Chef-it. | 10/10 |

### Shpjegimi dhe rekomandimet

1. **Gara në përditësimin e stokut:** API-ja e Chef-it vendos `stock_quantity = $2` (vlerë absolute). Nëse porosia pranohet dhe stoku zbritet pasi Chef-i ka lexuar vlerën e vjetër, ruajtja e mëvonshme nga paneli mund ta rikthejë stokun e vjetër. Shtoni kontroll versioni/`updated_at` dhe refuzoni vlerat e vjetruara, ose përdorni hyrje-dalje si ndryshime atomike me ledger auditimi. Funksioni i pranimit vetë përdor locking dhe zbritje atomike; kjo gjetje lidhet me editimin manual paralel.
2. **Headers:** konfigurimi i repository-t nuk shton headers sigurie. Vendosni CSP fillimisht në `Report-Only`, pastaj zbatoni politikë të përshtatshme; shtoni HSTS, `frame-ancestors` dhe `X-Content-Type-Options`. Verifikoni headers efektive në domain-in e production, sepse Vercel mund të ketë konfigurim jashtë repository-t.
3. **Pagination:** shtoni `limit`/cursor pagination për historikun dhe listën e Owner-it; ruani filtrimin sipas `client_id` për klientin. Mos ktheni gjithë historikun në një përgjigje të vetme.
4. **Statistikat:** kufizoni periudhën e statistikave ose përdorni agregime të materializuara/cache dhe matni query-t me `EXPLAIN (ANALYZE, BUFFERS)` në një mjedis të sigurt production-like.
5. **DB diagnostic:** hiqeni endpoint-in në production ose kufizojeni te Owner-i dhe/ose te mjedisi jo-production. Mesazhet publike të gabimeve duhet të jenë të përgjithshme.
6. **Countdown:** ndani countdown-in në komponent të vogël ose përditësojeni sipas sekondave të shfaqura, duke mbajtur afatin e serverit autoritativ.
7. **Historiku në panel:** rifreskoni kur hapet sërish seksioni, ose përdorni polling të kufizuar/invalidimin e cache-it.
8. **Inventari i Owner-it:** ose implementoni veçorinë, ose hiqni përkohësisht lidhjen/menu-item-in, që UI-ja të mos sugjerojë funksion që nuk ekziston.

## Çfarë funksionon mirë

- Sesioni përdor token të rastësishëm 32-byte; në DB ruhet hash-i SHA-256, jo token-i. Cookie-t janë `HttpOnly`, `SameSite=Lax` dhe `Secure` në production (`lib/client-session.ts:33-34, 67, 209-218`).
- Autorizimi është në server: sesionet e stafit kontrollojnë rolin dhe profilin aktiv; Owner dhe Chef kanë API kontrolle të ndara. Faqet private verifikojnë sesionin në server (`app/staf/pronari/layout.tsx`, `app/staf/kuzhinier/chef-dashboard-content.tsx`).
- Fjalëkalimet hash-ohen me bcrypt; query-t e lexuara përdorin parametra SQL. Nuk u identifikua SQL injection në kodin e shqyrtuar.
- Porositë llogarisin çmimet nga DB; API-ja kontrollon pjata aktive dhe validon artikujt. Idempotency ka hash request-i dhe indeks unik për klient/key.
- Anulimi kontrollohet në server me pronësi, afat DB dhe locking; pranimi i Chef-it dhe zbritja e inventarit përdorin funksion atomik me locks dhe kontroll stokut (`database/migrations/20261217_chef_inventory_recipes.sql:107, 205, 247-269`).
- Rate limiting përdor HMAC për identifikuesit, token bucket në PostgreSQL dhe kthen `503` kur shërbimi i kufizimit nuk është në dispozicion. README dokumenton kushtin që proxy i Vercel-it duhet të mbishkruajë `x-forwarded-for`.
- OAuth Google përfshin state/nonce/PKCE; VAPID private key mbetet server-only sipas kodit dhe dokumentacionit.
- Nuk u gjet rrugë e konfirmuar për Client që të kalojë në autorizimin e Owner/Chef-it apo për Chef që të përdorë API-të Owner. Kontrolli vetëm në UI nuk është burimi i vetëm i autorizimit.

## Gjendja sipas funksionalitetit

- **Porositë klienti:** menu, shportë me shumë artikuj, çmime nga serveri, Pickup/Delivery, idempotency dhe anulimi brenda 20 sekondave janë implementuar. Testet API për idempotency/anulim kalojnë, por jo kundrejt një Neon real.
- **Chef:** porositë, kalimet e statusit dhe inventari/recetat janë implementuar. Funksioni PostgreSQL kontrollon recetat/njësitë/stokun dhe bën zbritje atomike pas pranimit.
- **Owner:** dashboard, porosi, statistika dhe kontrolli Delivery ekzistojnë. **Inventari i Owner-it është placeholder.** Nuk u gjet CRUD i Owner-it për pjata/kategori në API-të dhe faqet e shqyrtuara; kjo pjesë duhet konsideruar e papërfunduar, jo e verifikuar si funksion.
- **Njoftimet/favorites/OAuth:** rrjedhat dhe endpoint-et përkatëse ekzistojnë; statuset në panele që ngarkohen vetëm një herë mund të mbeten të vjetruara derisa të rifreskohen.

## Gjendja e testeve dhe verifikimet që mungojnë

- `npm test` u ekzekutua nga projekti: **11 test files, 55 tests passed**.
- Testet e API-së përdorin mock-e të DB-së; testi i migrimit kontrollon tekstin e SQL-së. Kjo nuk provon locking, privilegjet, transaksionet ose sjelljen e indeksit në Neon real.
- TypeScript, ESLint dhe build nuk u ekzekutuan në këtë auditim read-only.
- Nuk u lidhëm me Neon ose Vercel. Prandaj **nuk mund të verifikohen**: migrimet e aplikuara, roli real i `DATABASE_URL`, GRANT/REVOKE efektive, secrets, headers live, proxy/IP forwarding, konfigurimi OAuth në production dhe sjellja nën ngarkesë.
- `20261217_chef_inventory_recipes.sql` revokon EXECUTE nga `PUBLIC`, por nuk cakton GRANT për rolin konkret të aplikacionit. Kjo është e sigurt si parazgjedhje; duhet konfirmuar në Neon që roli runtime ka lejen e nevojshme dhe jo privilegje më të gjera se duhet. Kjo nuk u trajtua si cenueshmëri e konfirmuar.

## Pesë prioritetet para publikimit

1. Mbyllni lost-update në stokun manual dhe provoni konkurrencën me PostgreSQL real.
2. Konfiguroni dhe verifikoni headers sigurie në URL-në e production.
3. Shtoni pagination për historikun/listën e porosive dhe plan për agregimin e statistikave.
4. Verifikoni rolin më pak të privilegjuar të DB-së, GRANT-in e funksionit të inventarit, secrets dhe proxy/IP në Vercel.
5. Përfundoni inventarin e Owner-it dhe menaxhimin e pjatave/kategorive, ose hiqni hyrjet e papërfunduara.

**Përfundim:** baza e sigurisë së sesioneve, autorizimit dhe integritetit të porosive është e mirë për një projekt prezantimi. Gjithsesi, projektit i duhen rregullime të qarta në përditësimin paralel të inventarit, pagination/performancë dhe funksionet e papërfunduara të Owner-it, si dhe verifikim real i konfigurimit të production përpara publikimit publik.
