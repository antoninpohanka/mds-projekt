# MDS Live

Živé vysílání se vzdálenými řečníky. Řečníci posílají obraz přes SRT do OBS, OBS posílá program přes RTMP do nginx a nginx ho nabízí divákům jako HLS ve třech kvalitách (720p, 480p, 360p).

## Požadavky

Windows 10/11, OBS Studio 30 nebo novější, Node.js LTS a FFmpeg v PATH. Node.js a FFmpeg lze nainstalovat příkazy `winget install OpenJS.NodeJS.LTS` a `winget install Gyan.FFmpeg`. Potom je potřeba otevřít nový terminál a ověřit `node -v`, `npm -v` a `ffmpeg -version`.

## Příprava (jednou)

1. V OBS zapnout Tools → WebSocket Server Settings → Enable WebSocket server (port 4455, s heslem).
2. Zkopírovat `director/.env.example` jako `director/.env` a vyplnit `OBS_PASSWORD`. Do `PUBLIC_HOST` lze napsat IP adresu tohoto PC.
3. V kořeni projektu spustit `npm install` a pak `node setup-obs.js HESLO 3`. Skript vytvoří scény pro 3 řečníky a nastaví stream do nginx.
4. Zkontrolovat v OBS Settings → Stream: Service `Custom...`, Server `rtmp://127.0.0.1/input`, Stream Key `stream`. Když už v OBS byla jiná vlastní adresa, `setup-obs.js` ji nepřepíše. Pak ji stačí opravit ručně, nebo při vypnutém vysílání spustit `node setup-obs.js HESLO 3 --rtmp rtmp://127.0.0.1/input --key stream`.
5. Volitelně `certutil -user -addstore Root nginx\conf\ssl\cert.pem`, aby prohlížeč nehlásil varování k certifikátu.
6. Ve firewallu povolit `NGINX.exe` a OBS (UDP 10001–10010 pro řečníky, TCP 443 pro diváky).

## Spuštění

1. Zapnout OBS.
2. Spustit `start-all.bat`. Otevře se režie a stránka pro diváky.
3. V OBS kliknout na Start Streaming.
4. Konec: Stop Streaming v OBS a `stop-all.bat`.

## Adresy

| | |
| --- | --- |
| Diváci | `https://<IP>/` |
| Režie | `http://localhost:3000` nebo `https://<IP>:8443` |
| Statistiky RTMP | `https://<IP>/stats` |
| SRT řečníka | `srt://<IP>:<10000 + číslo řečníka>` (UDP) |

## Režie

- **Do vysílání** a **Přepnout na INFO** přepínají program.
- **Text v liště** změní lištu ve všech scénách.
- **Přidat řečníka** vytvoří scénu, port a heslo a zobrazí pokyny pro řečníka.
- **Pokyny** obsahují adresu pro OBS řečníka a testovací příkaz FFmpeg.
- **Smazat** odstraní scénu i zdroj řečníka.
- Když řečník ve vysílání 15 s neposílá obraz, program se sám přepne na INFO.

## Řečník

V OBS Settings → Stream → Service Custom… vložit do pole Server celou adresu z pokynů, včetně části za `?`. Stream Key zůstává prázdný. Pak Start Streaming.

```
srt://<IP>:<port>?mode=caller&latency=200000&passphrase=<heslo>&pbkeylen=16
```

Řečník na stejném PC jako OBS použije místo IP adresy `127.0.0.1`.

## Problémy

- **INFO bez obrázku:** znovu spustit `node setup-obs.js HESLO 3`.
- **`npm` nebo `node` není rozpoznán:** chybí Node.js, nebo je otevřený starý terminál (viz Požadavky).
- **Okno `MDS prevod` píše jen „Čeká se na program z OBS“:** OBS posílá na jinou adresu. Opravit adresu streamu podle bodu 4 přípravy. Kam OBS posílá, vypíše `node stav-obs.js HESLO`.
- **`MDS prevod` píše „Program přichází“, ale náhled v režii hlásí chybu:** v `director\.env` musí být `HLS_URL=/hls/stream.m3u8`. Adresa `http://localhost:3000/hls/stream.m3u8` musí ukázat text s odkazy na `stream_720p.m3u8`, `stream_480p.m3u8` a `stream_360p.m3u8`.
- **OBS řečníka hlásí Failed to connect:** v poli Server chybí část adresy za `?`, nebo firewall blokuje UDP port.
- **Jiné chyby:** červené řádky `ffmpeg:` v okně `MDS prevod` a soubor `nginx/logs/error.log`.

## Export

Nastavení OBS se exportuje přes Scene Collection → Export a Profile → Export do složky `obs-export/`. Archiv projektu vznikne příkazem `git archive --format=zip -o Prijmeni.zip HEAD`.
