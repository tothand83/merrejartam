# Merre jártam

Utazások, sportesemények, túrák és koncertek idővonalon és térképen, Excel-importtal.

## Élesítés a Renderen

1. Hozz létre egy új (akár privát) GitHub-repót, és töltsd fel ezeknek a fájloknak a tartalmát a gyökerébe.
2. Renderen: **New → Blueprint**, válaszd ki a repót. A `render.yaml` mindent beállít.
3. Amikor kéri az `APP_PASSWORD` értékét, adj meg egy hosszú, máshol nem használt jelszót. Ezzel lehet belépni.
4. Ha elkészült, nyisd meg a kapott `….onrender.com` címet.

Blueprint nélkül, kézzel: Web Service, Language: Docker (a Docker Command maradjon üres), egy lemez `/data` útvonallal, valamint a `DATA_DIR=/data`, `APP_PASSWORD` és `SESSION_SECRET` környezeti változók.

**A `/data` lemez nélkül minden újraindításkor elvesznek az adatok.**

### Linkjavaslatok bekapcsolása (nem kötelező)

Sporteseménynél és koncertnél a szerkesztő beszámolókat, videókat és setlistet ajánl. Ehhez egy ingyenes kulcs kell:

1. Regisztrálj a https://tavily.com oldalon, és másold ki az API-kulcsot (`tvly-…`).
2. Renderen: **Environment → Add Environment Variable**, név `TAVILY_API_KEY`, érték a kulcs.

Egy keresés sporteseménynél 3, koncertnél 2 kreditet használ. A csapatok vagy fellépők neve, a dátum, a hely és az eredmény megy el a keresőnek.

### Privát jegyzetek

A privát jegyzeteket a rendes belépés sem látja, csak azt, hogy van ilyen. A megnyitásukhoz állítsd be a `PRIVATE_PASSWORD` változót (legyen más, mint a belépési jelszó), majd az esemény részleteinél add meg ezt a jelszót. A feloldás 30 percig él. Beállítás nélkül a privát jegyzetek nem olvashatók. A lemezen és a biztonsági másolatokban a szövegük titkosítás nélkül szerepel, ezeket az éri el, aki a Render-fiókodhoz hozzáfér.

### Vendégbelépés (nem kötelező)

Ha beállítasz egy `GUEST_PASSWORD` változót, azzal a jelszóval bárki megnézheti a naplót, de nem módosíthatja, és a privát jegyzeteket a szerver el sem küldi neki. A sima jegyzetet és az útitársak nevét viszont látja.

## Futtatás a saját gépen

Node 20 vagy újabb kell hozzá.

    APP_PASSWORD=valami npm start                       # macOS, Linux
    $env:APP_PASSWORD="valami"; npm start               # Windows PowerShell

Vagy Dockerrel:

    docker build -t merre-jartam .
    docker run -p 3000:3000 -e NODE_ENV=development -e APP_PASSWORD=valami -v merre-jartam-adatok:/data merre-jartam

Majd: http://localhost:3000. Az adatok ilyenkor a `data` mappába kerülnek, ami nem megy fel a GitHubra.

## Cégikonok

A Munka Appello és a Munka Finshape ikonját a szerver a cégek oldaláról tölti le (a böngészőfülön látható ikont), és 30 naponta frissíti. Saját képet a `public/ikonok` mappába tehetsz `appello.png` és `finshape.png` néven, ez elsőbbséget élvez.

## Adatok

- Minden esemény a `/data/events.json` fájlban van.
- Naponta, az első módosítás előtt másolat készül a `/data/backup` mappába, az utolsó 30 marad meg.
- Az alkalmazás Export gombja Excelbe menti az egészet, és ugyanaz a fájl vissza is importálható.

## Külső szolgáltatások

- Térképcsempék és helykeresés: OpenStreetMap, © OpenStreetMap közreműködők (ODbL). A keresett helynevek a böngésződből mennek el a Nominatim, tartalékként a Photon keresőnek.
- A d3, topojson-client, SheetJS és a Plotly országhatárai a jsDelivr CDN-ről töltődnek, ahogy a zászlók is (flag-icons, MIT licenc).
