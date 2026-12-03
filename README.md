## Not release-ready README!

This README is only a draft, and is not meant to be used in the project.

## Obsah složky

| Soubor | Účel |
| --- | --- |
| `setup-obs.js` | jednorázová příprava OBS: rozlišení, adresa streamu, scény, lišta, SRT zdroje |
| `stav-obs.js` | kontrola: co je ve vysílání, kteří řečníci jsou připojení; umí změnit text lišty a přepnout scénu |
| `names.js` | názvy scén a zdrojů na jednom místě (podle nich pracuje i backend) |
| `infografika.png` | obrázek do scény `INFO` (1920×1080) |
| `package.json` | seznam knihoven pro Node.js (jen `obs-websocket-js`) |
| `speakers.json` | vznikne po spuštění `setup-obs.js`, pokyny a hesla pro řečníky, **nepatří do gitu** |

## Požadavky

- OBS Studio 30 nebo novější (obs-websocket v5 je už vestavěný)
- Node.js LTS (v terminálu funguje `node -v`)
- FFmpeg jen pro testovací řečníky bez kamery (v terminálu funguje `ffmpeg -version`)

## Jednorázová příprava

1. **Zapnout websocket v OBS:** Tools → WebSocket Server Settings → Enable WebSocket server, port `4455`, Enable Authentication. Heslo zkopírovat (Show Connect Info).
2. **Nainstalovat knihovnu:** v terminálu ve složce `mds-obs-studio` spustit `npm install`.
3. **Připravit OBS:** `node setup-obs.js HESLO`. Skript nastaví plátno 1920×1080 při 30 fps, adresu streamu, vytvoří scény a vypíše pokyny pro řečníky (uloží je i do `speakers.json`).
   - Jiný počet řečníků: `node setup-obs.js HESLO 5`.
   - Adresa nginx od Árona: `node setup-obs.js HESLO 3 --rtmp rtmp://<IP>/program --key stream`.
   - Skript jde spustit znovu bez rizika. Existující scény přeskočí a u stávajících řečníků zachová port i heslo.
4. **Výstup ručně v OBS:** Settings → Output → Output Mode Simple, Video Bitrate 6000 Kbps, enkodér hardwarový (NVENC / QuickSync / AMF), pokud je k dispozici.
5. **Firewall:** při prvním příchodu řečníka se Windows může zeptat na povolení OBS, povolit privátní sítě. Řečníci posílají na UDP porty 10001–10010.

## Co skript v OBS vytvoří

| Název | Typ | Popis |
| --- | --- | --- |
| `InfoBar_Layer` | scéna | pomocná scéna s lištou dole, vložená do všech ostatních scén |
| `InfoBar` | textový zdroj | text lišty, **jediný** pro všechny scény |
| `InfoBar_BG` | barva | poloprůhledný černý pruh pod textem |
| `INFO` | scéna | infografika + lišta, záložní obraz při výpadku řečníka |
| `SRC_<id>` | scéna | scéna řečníka, např. `SRC_1` |
| `SRT_<id>` | mediální zdroj | SRT příjem řečníka, čeká na UDP portu `10000 + id` |

Lišta je jedna scéna vložená do ostatních (nested scene). Text se proto mění na jednom místě a změna se projeví všude.

## Kontrola, že všechno funguje

```
node stav-obs.js HESLO
```

Vypíše scénu ve vysílání, jestli OBS streamuje, text lišty a u každého řečníka jeho stav (`PŘIPOJEN, obraz teče` / `NIC NEPŘICHÁZÍ` / `čeká na řečníka`). Jestli obraz teče, pozná podle dvou malých snímků zdroje vzatých 1,5 s po sobě: když se liší, obraz se hýbe. Samotný stav zdroje v OBS na to nestačí, protože po odpojení řečníka zůstává „playing“. Další možnosti:

```
node stav-obs.js HESLO --text "Panelová diskuse: řečník 2"
node stav-obs.js HESLO --scene SRC_2
```

## Test se třemi řečníky bez kamer

1. Spustit OBS, případně `node setup-obs.js HESLO`.
2. Ze `speakers.json` (nebo z výpisu skriptu) vzít příkaz `ffmpegTest` pro řečníka 1 a spustit ho v novém terminálu. Na stejném PC místo IP studia použít `127.0.0.1`.
3. Totéž pro řečníky 2 a 3, každý ve vlastním terminálu. Každý má jinou barvu obrazce a jiný tón.
4. V OBS se v `SRC_1` až `SRC_3` objeví obrazce, `node stav-obs.js HESLO` ukáže tři připojené řečníky.
5. Test hesla: v příkazu změnit jeden znak hesla. Spojení musí selhat (FFmpeg hlásí chybu připojení, v OBS se nic neobjeví).
6. Test výpadku: jeden terminál zavřít. Scéna zčerná a `stav-obs.js` u něj ukáže `NIC NEPŘICHÁZÍ`. Přepnutí na `INFO` po 15 s dělá backend.

## Návod pro řečníky

Od režie dostanete **ID, port a heslo**, případně rovnou celou adresu.

**OBS Studio:** Settings → Stream → Service `Custom...`, do **Server** vložit adresu:

```
srt://<IP-studia>:<port>?mode=caller&latency=200000&passphrase=<heslo>&pbkeylen=16
```

Stream Key nechat prázdný, Settings → Output → Video Bitrate cca 2500–4000 Kbps, pak Start Streaming.

**FFmpeg** (např. ze souboru):

```
ffmpeg -re -i video.mp4 -c:v libx264 -preset veryfast -tune zerolatency -b:v 2500k -g 60 -c:a aac -f mpegts "srt://<IP-studia>:<port>?mode=caller&latency=200000&passphrase=<heslo>&pbkeylen=16"
```

## Rozhraní pro ostatní

### Pro backend

- **Připojení:** `ws://127.0.0.1:4455`, obs-websocket v5, heslo předám osobně. Heslo patří jen do backendu (soubor `.env`), nikdy ne do JavaScriptu v prohlížeči.
- **Názvy:** viz tabulka výše a soubor `names.js`.
- **Užitečné požadavky:**

| Co | Požadavek obs-websocket |
| --- | --- |
| seznam scén a co je ve vysílání | `GetSceneList` |
| přepnout program | `SetCurrentProgramScene` (`sceneName`) |
| změnit text lišty | `SetInputSettings` (`inputName: "InfoBar"`, `inputSettings: { text }`) |
| náhled řečníka | `GetSourceScreenshot` (`sourceName: "SRC_1"`, malé rozlišení, max. jednou za 1–2 s) |
| teče od řečníka obraz? | `GetSourceScreenshot` (`sourceName: "SRT_1"`, PNG 160×90) dvakrát po ~1,5 s, různé snímky = obraz teče |

- **Pozor na hlídač výpadku:** `GetMediaInputStatus` ani událost `MediaInputPlaybackEnded` výpadek SRT spolehlivě nepoznají. Když řečník přestane vysílat, SRT příjem dál čeká na data a OBS hlásí `OBS_MEDIA_STATE_PLAYING`, i když je obraz černý. Ověřeno na OBS 32.2. Hlídač proto musí porovnávat snímky jako `stav-obs.js` (funkce `snapshot`): když jsou snímky 15 s pořád stejné, přepnout na `INFO`. Náhledy pro režii stejně stahuje, takže to může spojit dohromady.
- **Nový řečník** musí vypadat stejně jako ty ze skriptu (viz `buildSpeaker` v `setup-obs.js`):
  1. `CreateScene` → `SRC_<id>`,
  2. `CreateInput` → `SRT_<id>`, typ `ffmpeg_source`, nastavení `is_local_file: false`, `input: "srt://0.0.0.0:<10000+id>?mode=listener&latency=200000&passphrase=<heslo>&pbkeylen=16"`, `input_format: "mpegts"`, `restart_on_activate: false`, `close_when_inactive: false`, `clear_on_media_end: true`,
  3. `CreateSceneItem` → do `SRC_<id>` vložit `InfoBar_Layer`.

  Heslo musí mít 10–79 znaků (skript používá 24 náhodných hex znaků).
- **Smazání řečníka:** `RemoveScene` (`SRC_<id>`) a `RemoveInput` (`SRT_<id>`).

### Pro nginx

- OBS posílá program přes RTMP na adresu a stream key od Árona. Výchozí je `rtmp://127.0.0.1/program`, klíč `stream` (nginx na stejném PC). Jinou adresu nastaví `node setup-obs.js HESLO --rtmp ... --key ...`.
- Výstup je 1920×1080, 30 fps, H.264 cca 6000 kb/s + AAC.

## Režisérské rozhraní

### Sestavení
 
```bash
cd director
npm install
```
 
Složka `director/` leží vedle `names.js`, protože backend sdílí názvy scén se skripty (`../names.js`).
 
### Konfigurace (`.env`)
 
| Proměnná | Význam | Výchozí |
|---|---|---|
| `OBS_PASSWORD` | heslo k obs-websocket (povinné) | – |
| `OBS_URL` | adresa WebSocket serveru OBS | `ws://127.0.0.1:4455` |
| `PORT` | port webového rozhraní | `3000` |
| `PUBLIC_HOST` | adresa studia, kterou uvidí řečníci v pokynech | první IPv4 adresa PC |
| `HLS_URL` | adresa HLS výstupu z nginx; zapne Video.js přehrávač | prázdné (přehrávač skrytý) |
| `WATCHDOG_SEC` | po kolika sekundách bez pohybu obrazu se přepne na INFO | `15` |
 
### Spuštění
 
1. Zapni OBS a ověř, že WebSocket server běží.
2. Spusť backend:
```bash
npm start
```
3. Otevři `http://localhost:3000`.
 
Když OBS neběží nebo se odpojí, backend se k němu každé 3 s znovu připojuje a v záhlaví stránky svítí „OBS nedostupné“. Po obnovení spojení se stav načte sám.
 
Firewall studia musí pouštět TCP na port rozhraní (3000) a UDP na porty řečníků (10000 + číslo řečníka, tedy 10001, 10002, …).

## Na obhajobu stručně

- **SRT** (Secure Reliable Transport) běží nad UDP, ztracené pakety si vyžádá znovu (ARQ) a vyrovnává kolísání sítě latencí 200 ms.
- **Listener / caller:** OBS ve studiu čeká na svém portu (listener), řečník se připojuje (caller). Řečník tak nepotřebuje veřejnou IP ani otevřené porty.
- **Šifrování:** `passphrase` + `pbkeylen=16` znamená AES-128. Bez správného hesla studio spojení odmítne už při navazování (chyba `BADSECRET`).
- **Vlastní port a heslo pro každého** znamená, že řečníci se nepletou, jde jednoho odpojit změnou jeho hesla a OBS ví, který obraz patří do které scény.
- **Lišta jako vnořená scéna** znamená, že stačí jedna změna textu a projeví se ve všech scénách.
- **obs-websocket s heslem** proto, aby OBS neovládl kdokoli v síti. Heslo zná jen backend.
