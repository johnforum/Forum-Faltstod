# Fältstöd – skoglig inventering

En webbapp för skoglig inventering enligt beståndsmetoden som fungerar offline. Den är byggd efter Excel-mallen "Volymsberäkning" och exporterar direkt till BM-win.

**Appen:** öppna GitHub Pages-adressen på telefon eller surfplatta och installera den (iPhone/iPad: Safari → Dela → Lägg till på hemskärmen). Efter första öppningen fungerar den utan nät.

## Funktioner
- Provytor med grundyta, höjd och diameter per trädslag. Volym = grundyta × formhöjd (formklass 0,55–0,70), samma beräkning som i Excel-mallen.
- Per avdelning: volym/ha, trädslagsandelar, volymvägd Dgv, medelhöjd, SI och ålder. Manuella värden kan fyllas i för ungskog och okulär skattning.
- Inbyggd instruktion (?-knappen) och instruktion.pdf för utskrift.
- Län och kommun väljs från listor (21 län, 290 kommuner), länsbokstaven till BM-win sätts automatiskt.
- SI-förslag från övre höjd och ålder: tall och gran med Hägglunds kurvor (eller SLU 2013), björk (H50, brösthöjdsålder), asp, al, ek, bok, contorta, hybridasp och poppel med SLU:s kurvor 2013 (Johansson m.fl., Fakta Skog 14/2013).
- Export till BM-win: `D<körningsnr>.00A` (avdelningar) och `.00E` (huvud), samt CSV.
- Dataskydd: data sparas i två lagringar i enheten, 60 automatiska versioner, påminnelse om säkerhetskopia och delning via delningsmenyn. Valfri automatisk kopiering till OneDrive (se nedan).

## Struktur
- `src/` – källkod. `calc.js` innehåller beräkning och BM-format, `app.js` gränssnittet.
- `docs/` – den byggda appen som GitHub Pages publicerar. Bygg med `python3 build.py src docs`.
- `test/` – skript som jämför beräkningen mot Excel-mallen via LibreOffice.

## Publicera med GitHub Pages
Gå till Settings → Pages → Source: *Deploy from a branch*, Branch: `main`, mapp `/docs`.
Vid varje ändring: höj `VERSION` i `src/sw.js`, bygg och pusha.

## OneDrive (valfritt, avstängt som standard)
Appen fungerar fullt ut utan detta. Säkerhetskopior skickas via delningsmenyn, t.ex. direkt till OneDrive-appen.
Automatisk kopiering kräver en egen appregistrering i Microsoft Entra ID. Om organisationen tillåter att användare själva godkänner appar räcker en registrering som du gör själv:
- plattform *Single-page application* med Redirect URI = appens GitHub Pages-adress
- behörigheten Microsoft Graph *Files.ReadWrite* (delegerad)

Fyll sedan i `clientId` och `tenantId` i `src/config.js`. Lämnas filen tom är funktionen avstängd, och säkerhetskopiering sker via delningsmenyn.

MSAL (Microsoft Authentication Library) 5.30.0 ingår under MIT-licens, se `msal-LICENSE.txt`.
