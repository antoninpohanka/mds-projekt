# MDS Live – živé vysílání se vzdálenými řečníky

Týmový projekt BPC-MDS 2026/27. Vzdálení řečníci posílají obraz a zvuk přes šifrované SRT do centrálního OBS Studia. Režisér ve webové režii přepíná scény, mění text lišty a přidává nebo maže řečníky. OBS posílá hotový program přes RTMP do nginx, FFmpeg z něj udělá tři kvality a nginx je nabídne divákům jako adaptivní HLS stream přes HTTPS.

```
Řečníci (OBS / FFmpeg)
   │  SRT, AES-128, každý řečník vlastní UDP port 10000+id a vlastní heslo
   ▼
Centrální OBS Studio ── scény SRC_1 … SRC_N, INFO, lišta InfoBar
   │                  ╲
   │ RTMP              ╲ obs-websocket v5 (ws://127.0.0.1:4455, heslo)
   ▼                    ▼
nginx, aplikace input   režie (Node.js, director/) ◄── prohlížeč režiséra
   │
   ▼  nginx/transcode.js spustí FFmpeg: 720p / 480p / 360p
nginx, aplikace output ── HLS ── https://<IP>/ stránka pro diváky
```

## Struktura projektu

| Cesta | Obsah |
| --- | --- |
| `start-all.bat`, `stop-all.bat` | spuštění a zastavení nginx, převodu a režie jedním kliknutím |
| `setup-obs.js` | jednorázová příprava OBS (plátno, adresa streamu, scény, lišta, SRT zdroje řečníků) |
| `stav-obs.js` | kontrola OBS z terminálu, umí přepnout scénu a změnit lištu |
| `names.js` | názvy scén a zdrojů, sdílí je skripty i režie |
| `infografika.png` | obrázek do scény `INFO` (1920×1080) |
| `director/server.js` | backend režie, jediný mluví s OBS, dělá náhledy a hlídá výpadek |
| `director/public/` | webové rozhraní režie |
| `director/.env.example` | vzor konfigurace režie, zkopírovat jako `director/.env` |
| `nginx/` | nginx 1.25.3 s nginx-rtmp-module pro Windows (verze ze cvičení) |
| `nginx/conf/nginx.conf` | RTMP aplikace `input` a `output`, HLS, HTTPS, proxy pro režii |
| `nginx/conf/ssl/` | self-signed certifikát pro `localhost` a `127.0.0.1` |
| `nginx/site/` | stránka pro diváky (Video.js a Bootstrap jsou ve `site/vendor`, funguje bez internetu) |
| `nginx/transcode.js` | spouští FFmpeg, který dělá tři kvalitativní varianty |
| `obs-export/` | export kolekce scén a profilu OBS |

## Požadavky

- Windows 10/11, OBS Studio 30 nebo novější, Node.js LTS a FFmpeg v PATH (`node -v`, `ffmpeg -version`).
- Chrome nebo Edge. Režie načítá Bootstrap a Video.js z CDN, stránka pro diváky je má u sebe.

## Jednorázová příprava

1. **OBS websocket.** Tools → WebSocket Server Settings → Enable WebSocket server, port `4455`, Enable Authentication. Heslo zkopírovat přes Show Connect Info.
2. **Knihovny.** V kořeni projektu `npm install`, pak ve složce `director` taky `npm install` (`start-all.bat` to udělá sám, když chybí).
3. **Konfigurace režie.** Zkopírovat `director/.env.example` jako `director/.env` a vyplnit `OBS_PASSWORD`. Do `PUBLIC_HOST` napsat IP adresu tohoto PC v síti (`ipconfig`), tu dostanou řečníci v pokynech.
4. **Scény v OBS.** `node setup-obs.js HESLO 3 --rtmp rtmp://127.0.0.1/input --key stream`. Nastaví plátno 1920×1080 při 30 fps, adresu streamu a scény pro 3 řečníky. Skript jde spustit znovu, existující scény přeskočí.
5. **Výstup OBS.** Settings → Output: Video Bitrate 6000 Kbps, hardwarový enkodér (QuickSync / NVENC / AMF), pokud je k dispozici.
6. **Certifikát (doporučeno).** `certutil -user -addstore Root nginx\conf\ssl\cert.pem` a potvrdit. Chrome a Edge pak `https://127.0.0.1` a `https://localhost` berou bez varování. Jinak stačí varování v prohlížeči jednou potvrdit. Náhled HLS v režii certifikát nepotřebuje, protože ho režie čte přímo ze složky nginx.
7. **Firewall.** Při prvním spuštění povolit `NGINX.exe` a OBS pro privátní sítě. Řečníci posílají na UDP 10001–10010, diváci chodí na TCP 443.

## Spuštění

1. Zapnout OBS.
2. Spustit `start-all.bat`. Otevřou se tři okna (`MDS nginx`, `MDS prevod`, `MDS rezie`) a v prohlížeči režie a stránka pro diváky.
3. V OBS Start Streaming. Okno `MDS prevod` vypíše „Program přichází“ a do pár sekund se divákům objeví přehrávač.
4. Konec: Stop Streaming v OBS a `stop-all.bat`.

Ruční spuštění bez .bat: v `nginx` spustit `NGINX.exe`, v kořeni `node nginx/transcode.js`, ve `director` `npm start`. Kontrola konfigurace nginx: ve složce `nginx` příkaz `NGINX.exe -t`.

## Adresy a porty

| Co | Adresa | Port |
| --- | --- | --- |
| stránka pro diváky | `https://<IP>/` | 443/TCP (80 přesměruje na HTTPS) |
| HLS master playlist | `https://<IP>/hls/stream.m3u8` | 443/TCP |
| statistiky RTMP | `https://<IP>/stats` | 443/TCP |
| režie | `http://localhost:3000` nebo `https://<IP>:8443` | 3000/TCP, 8443/TCP |
| RTMP z OBS do nginx | `rtmp://127.0.0.1/input`, klíč `stream` | 1935/TCP, jen z tohoto PC |
| obs-websocket | `ws://127.0.0.1:4455` | 4455/TCP, jen pro backend režie |
| SRT od řečníků | `srt://<IP-studia>:10000+id` | 10001–10010/UDP |

## Ovládání

### Režie (`http://localhost:3000`)

- **Záhlaví** ukazuje, jestli je backend připojený k OBS a jestli OBS vysílá RTMP.
- **Ve vysílání** je náhled programu z OBS a název scény, která je právě ve vysílání.
- **Text v liště** změní text spodní lišty ve všech scénách najednou (Enter nebo Změnit text).
- **Výstup pro diváky** je HLS přehrávač, tedy to, co vidí diváci (o pár sekund později než program).
- **Přepnout na INFO** dá do vysílání scénu s infografikou.
- **Řečníci** mají každý svou kartu s náhledem a stavem. „obraz teče“ znamená, že obraz přichází, „nic nepřichází (N s)“ znamená výpadek. Červený rámeček má karta, která je ve vysílání.
  - **Do vysílání** přepne program na tohoto řečníka.
  - **Pokyny** ukážou identifikátor, adresu, port a heslo řečníka, hotovou adresu do OBS a testovací příkaz FFmpeg (tlačítko Kopírovat).
  - **Smazat** odstraní scénu i SRT zdroj řečníka. Když byl ve vysílání, program se nejdřív přepne na INFO.
- **Přidat řečníka** vytvoří nového řečníka s dalším volným číslem, vlastním portem a náhodným heslem a rovnou ukáže jeho pokyny.
- **Scény a zdroje v OBS** vypisuje všechno, co v OBS je, a jde odtud přepnout libovolnou scénu.
- **Hlídač výpadku** běží v backendu. Když vysílaný řečník 15 s nepošle nový obraz, přepne program na `INFO`, i když režie není otevřená v prohlížeči.

### Stránka pro diváky (`https://<IP>/`)

- Než vysílání začne, ukazuje „Čekáme na zahájení vysílání“. Po startu se přehrávač zobrazí sám, bez obnovení stránky. Po konci vysílání se do ~20 s vrátí k čekací hlášce.
- **Kvalita Automaticky** vybírá variantu podle rychlosti připojení a velikosti přehrávače (na celou obrazovku přejde na vyšší). Ručně jde zvolit 720p, 480p nebo 360p. Vedle je vidět, která varianta právě hraje.
- Stránka je responzivní, z mobilu v síti stačí otevřít `https://<IP-PC>/` a potvrdit varování k certifikátu.

### Okna a kontrola

- `MDS prevod` vypisuje použitý enkodér (při startu zkusí NVENC, QuickSync a AMF, jinak libx264) a každých 10 s fps a rychlost převodu. Rychlost pod 1.0x znamená, že PC převod nestíhá.
- `MDS rezie` vypisuje připojení k OBS, zásahy hlídače a přidání nebo smazání řečníků.
- `MDS nginx` je prázdné, chyby jsou v `nginx/logs/error.log`.
- `https://127.0.0.1/stats` ukazuje, kdo publikuje do `input` a `output` a kolik dat teče.
- `node stav-obs.js HESLO` vypíše program, stav RTMP, lištu a stav řečníků. `--text "..."` změní lištu, `--scene SRC_2` přepne program.

### Když něco nejde

- **INFO bez infografiky nebo OBS hlásí chybějící soubor:** `node setup-obs.js HESLO 3`. U existující scény `INFO` nastaví cestu k aktuálnímu `infografika.png` a doplní, co chybí.
- **Náhled HLS v režii ukazuje chybu:** v `director/.env` musí být `HLS_URL=/hls/stream.m3u8`. Režie pak čte HLS přímo ze složky nginx a nevadí jí self-signed certifikát. Když stream ještě neběží, zkouší to každých 8 s znovu.
- **Divákům se přehrávač neobjeví:** okno `MDS prevod` musí psát „Program přichází“. Jinak zkontrolovat v OBS adresu `rtmp://127.0.0.1/input` a klíč `stream` a soubor `nginx/logs/error.log`.

## Návod pro publikující (řečníky)

Od režie dostanete identifikátor, port a heslo, nebo rovnou celou adresu.

**OBS Studio:** Settings → Stream → Service `Custom...`, do Server vložit

```
srt://<IP-studia>:<port>?mode=caller&latency=200000&passphrase=<heslo>&pbkeylen=16
```

Do pole Server patří celá adresa včetně části za `?`, jinak se OBS nepřipojí (Failed to connect). Stream Key nechat prázdný, Settings → Output → Video Bitrate 2500–4000 Kbps, pak Start Streaming.

**FFmpeg** (např. ze souboru):

```
ffmpeg -re -i video.mp4 -c:v libx264 -preset veryfast -tune zerolatency -b:v 2500k -g 60 -c:a aac -f mpegts "srt://<IP-studia>:<port>?mode=caller&latency=200000&passphrase=<heslo>&pbkeylen=16"
```

Řečník na stejném PC jako studio použije místo IP adresy `127.0.0.1`. Heslo je osobní, nesdílejte ho.

## Jak to funguje

- **SRT** běží nad UDP, ztracené pakety si vyžádá znovu (ARQ) a kolísání sítě vyrovná latencí 200 ms. OBS ve studiu čeká na portu (listener), řečník se připojuje (caller), takže nepotřebuje veřejnou IP.
- **Šifrování** `passphrase` + `pbkeylen=16` znamená AES-128. Bez správného hesla studio spojení odmítne už při navazování. Každý řečník má vlastní port i heslo, jde ho tedy odpojit samostatně.
- **Heslo řečníka** vzniká náhodně při vytvoření jeho scény (`setup-obs.js` nebo tlačítko Přidat řečníka), z 12 náhodných bajtů (`crypto.randomBytes`) jako 24 hexadecimálních znaků. SRT vyžaduje 10 až 79 znaků. Heslo je uložené v adrese SRT zdroje `SRT_<id>` v OBS, odkud ho režie čte pro Pokyny, a opakované spuštění `setup-obs.js` ho nemění.
- **Lišta** je jedna vnořená scéna `InfoBar_Layer` vložená do všech scén, změna textu se projeví všude.
- **obs-websocket** je chráněný heslem, které zná jen backend režie. Prohlížeč mluví jen s backendem.
- **Detekce výpadku** porovnává malé snímky SRT zdroje po 1,5 s. Stav mediálního zdroje nestačí, protože OBS po odpojení řečníka dál hlásí „playing“.
- **nginx-rtmp** přijímá program v samostatné aplikaci `input`, publikovat do ní smí jen `127.0.0.1`. Windows verze nginx neumí `exec_push`, proto FFmpeg spouští `nginx/transcode.js`. FFmpeg čeká na stream, po skončení vysílání skončí (`play_restart on`) a skript ho spustí znovu.
- **Varianty** 720p (2,5 Mb/s), 480p (1,2 Mb/s) a 360p (0,6 Mb/s) mají GOP 2 s, stejně dlouhý jako HLS segment, takže přehrávač může přepínat na hranici segmentu. Aplikace `output` je nařeže na HLS a `hls_variant` vytvoří master playlist.
- **HTTPS** zajišťuje nginx se self-signed certifikátem pro stránku diváků i pro režii (reverzní proxy na port 3000 včetně WebSocketu).
- **Přehrávač** Video.js (VHS) vybírá kvalitu sám, ruční volba povolí jen jednu variantu. Jestli vysílání běží, pozná stránka podle toho, že se playlist v posledních 10 s změnil.

## Export a archiv projektu

1. OBS: Scene Collection → Export a Profile → Export do složky `obs-export/` a commitnout.
2. ZIP z gitu (bez `node_modules`, `.env`, `speakers.json`, logů a HLS segmentů): `git archive --format=zip -o Prijmeni.zip HEAD`, kde Prijmeni je příjmení vedoucího týmu.
