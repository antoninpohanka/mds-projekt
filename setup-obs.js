// setup-obs.js – jednorázová příprava centrálního OBS
//
// Použití (v kořenové složce projektu, OBS musí běžet se zapnutým WebSocket serverem):
//   node setup-obs.js HESLO [POČET_ŘEČNÍKŮ] [--host IP] [--rtmp URL] [--key KLÍČ]
//
// Nastaví plátno 1920×1080 při 30 fps, adresu RTMP streamu, scény INFO a SRC_1 … SRC_N,
// lištu InfoBar a SRT zdroje řečníků. Pokyny pro řečníky uloží do speakers.json.
// Opakované spuštění existující scény přeskočí a ve scéně INFO jen opraví cestu k obrázku.

import OBSWebSocket from 'obs-websocket-js';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NAMES, BASE_PORT } from './names.js';

// ---------- nastavení ----------

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rtmp: { type: 'string' },
    key: { type: 'string' },
    host: { type: 'string' },
  },
});

const PASSWORD = positionals[0] || process.env.OBS_PASSWORD;
const SPEAKER_COUNT = Number(positionals[1] || 3);
const OBS_URL = process.env.OBS_URL || 'ws://127.0.0.1:4455';
const HERE = dirname(fileURLToPath(import.meta.url));
const INFOGRAFIKA = join(HERE, 'infografika.png');
const SPEAKERS_FILE = join(HERE, 'speakers.json');


const DEFAULT_RTMP = 'rtmp://127.0.0.1/input'; // aplikace `input` v nginx/conf/nginx.conf (nginx na stejném PC)
const DEFAULT_KEY = 'stream';
const SRT_LATENCY_US = 200000;  // 200 ms (OBS/FFmpeg ji chce v mikrosekundách)
const BAR_HEIGHT = 100;         // výška lišty v pixelech
const BAR_DEFAULT_TEXT = 'MDS Live · Jak video putuje k divákovi';

// Barvy v OBS se zapisují jako 0xAABBGGRR (průhlednost, modrá, zelená, červená)
const COLOR_BACKGROUND = 0xFF3C1E14; // tmavě modrá
const COLOR_BAR = 0xD9000000;        // černá, z 85 % neprůhledná
const COLOR_WHITE = 0xFFFFFFFF;

const obs = new OBSWebSocket();
let TEXT_KIND, COLOR_KIND, W, H;
const sceneNames = new Set();
const inputNames = new Set();

// ---------- pomocné funkce ----------

function textSettings(text, size) {
  const font = { face: 'Arial', size, style: 'Regular', flags: 0 };
  return TEXT_KIND.startsWith('text_gdiplus')
    ? { text, font, color: COLOR_WHITE, valign: 'center' }      // Windows
    : { text, font, color1: COLOR_WHITE, color2: COLOR_WHITE }; // macOS / Linux
}

function srtListenUrl(port, passphrase) {
  return `srt://0.0.0.0:${port}?mode=listener&latency=${SRT_LATENCY_US}` +
    `&passphrase=${passphrase}&pbkeylen=16`;
}

function srtCallerUrl(host, port, passphrase) {
  return `srt://${host}:${port}?mode=caller&latency=${SRT_LATENCY_US}` +
    `&passphrase=${passphrase}&pbkeylen=16`;
}

function localIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return '<IP_STUDIA>';
}

// Vytvoří scénu. Když už existuje, vrátí false a nic nedělá.
async function createScene(name) {
  if (sceneNames.has(name)) {
    console.log(`  - scéna ${name} už existuje, přeskočeno`);
    return false;
  }
  await obs.call('CreateScene', { sceneName: name });
  sceneNames.add(name);
  console.log(`  + scéna ${name}`);
  return true;
}

// Přidá do scény nový zdroj (nebo už existující zdroj stejného jména) a nastaví mu polohu.
async function addSource(sceneName, inputName, inputKind, inputSettings, transform) {
  let sceneItemId;
  if (inputNames.has(inputName)) {
    ({ sceneItemId } = await obs.call('CreateSceneItem', { sceneName, sourceName: inputName }));
  } else {
    ({ sceneItemId } = await obs.call('CreateInput', {
      sceneName, inputName, inputKind, inputSettings, sceneItemEnabled: true,
    }));
    inputNames.add(inputName);
  }
  if (transform) {
    await obs.call('SetSceneItemTransform', { sceneName, sceneItemId, sceneItemTransform: transform });
  }
  return sceneItemId;
}

// Vloží jednu scénu do druhé (tak se lišta dostane do všech scén).
async function addNestedScene(sceneName, nestedSceneName) {
  await obs.call('CreateSceneItem', { sceneName, sourceName: nestedSceneName });
}

// Pokyny pro jednoho řečníka (adresa do OBS a testovací příkaz FFmpeg).
function speakerInfo(id, port, passphrase, host) {
  return {
    id, port, passphrase,
    scene: NAMES.speakerScene(id),
    input: NAMES.speakerInput(id),
    obsServer: srtCallerUrl(host, port, passphrase),
    // Testovací řečník bez kamery: každý má jinou barvu obrazce a jiný tón.
    ffmpegTest:
      `ffmpeg -re -f lavfi -i "testsrc2=size=1280x720:rate=30,hue=h=${(id * 100) % 360}" ` +
      `-f lavfi -i sine=frequency=${300 + id * 110}:sample_rate=48000 ` +
      '-c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -b:v 2500k -g 60 ' +
      `-c:a aac -f mpegts "${srtCallerUrl(host, port, passphrase)}"`,
  };
}

// ---------- jednotlivé scény ----------

async function buildInfoBar() {
  if (!(await createScene(NAMES.barLayer))) return;
  await addSource(NAMES.barLayer, NAMES.barBackground, COLOR_KIND,
    { color: COLOR_BAR, width: W, height: BAR_HEIGHT },
    { positionX: 0, positionY: H - BAR_HEIGHT, alignment: 5 }); // 5 = levý horní roh
  await addSource(NAMES.barLayer, NAMES.barText, TEXT_KIND,
    textSettings(BAR_DEFAULT_TEXT, 44),
    { positionX: 40, positionY: H - BAR_HEIGHT / 2, alignment: 1 }); // 1 = vlevo, svisle na střed
}

const GRAPHIC_TRANSFORM = () => ({
  positionX: 0, positionY: 0, alignment: 5,
  boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: W, boundsHeight: H,
});

// Scéna INFO už existuje (např. z dřívějšího spuštění z jiné složky). Obrázek v ní mohl zůstat
// s cestou, která už neplatí, a OBS pak hlásí chybějící soubor. Nastaví aktuální infografika.png,
// doplní obrázek a lištu, když chybí, a vypne náhradní text.
async function repairInfo() {
  if (!existsSync(INFOGRAFIKA)) {
    console.log(`  ! ${INFOGRAFIKA} nenalezen, INFO zůstává beze změny`);
    return;
  }
  const { sceneItems } = await obs.call('GetSceneItemList', { sceneName: NAMES.infoScene });
  const item = name => sceneItems.find(i => i.sourceName === name);

  if (inputNames.has('INFO_Graphic')) {
    await obs.call('SetInputSettings', { inputName: 'INFO_Graphic', inputSettings: { file: INFOGRAFIKA } });
  }
  if (item('INFO_Graphic')) {
    await obs.call('SetSceneItemEnabled', { sceneName: NAMES.infoScene, sceneItemId: item('INFO_Graphic').sceneItemId, sceneItemEnabled: true });
  } else {
    const sceneItemId = await addSource(NAMES.infoScene, 'INFO_Graphic', 'image_source', { file: INFOGRAFIKA }, GRAPHIC_TRANSFORM());
    await obs.call('SetSceneItemIndex', { sceneName: NAMES.infoScene, sceneItemId, sceneItemIndex: 0 }); // úplně dospod, pod lištu
  }
  for (const name of ['INFO_BG', 'INFO_Title']) {   // náhradní pozadí a text by obrázek zakryly
    if (item(name)) await obs.call('SetSceneItemEnabled', { sceneName: NAMES.infoScene, sceneItemId: item(name).sceneItemId, sceneItemEnabled: false });
  }
  if (!item(NAMES.barLayer)) await addNestedScene(NAMES.infoScene, NAMES.barLayer);
  console.log(`  + INFO: obrázek ${INFOGRAFIKA}`);
}

async function buildInfo() {
  if (!(await createScene(NAMES.infoScene))) {
    await repairInfo();
    return;
  }
  if (existsSync(INFOGRAFIKA)) {
    // Obrázek přes celé plátno (infografika.png, 1920×1080).
    await addSource(NAMES.infoScene, 'INFO_Graphic', 'image_source', { file: INFOGRAFIKA }, GRAPHIC_TRANSFORM());
  } else {
    // Náhradní řešení, když obrázek chybí: barevné pozadí a nadpis.
    console.log(`  ! ${INFOGRAFIKA} nenalezen, INFO bude jen s textem`);
    await addSource(NAMES.infoScene, 'INFO_BG', COLOR_KIND,
      { color: COLOR_BACKGROUND, width: W, height: H },
      { positionX: 0, positionY: 0, alignment: 5 });
    await addSource(NAMES.infoScene, 'INFO_Title', TEXT_KIND,
      textSettings('Za okamžik pokračujeme', 96),
      { positionX: W / 2, positionY: H / 2, alignment: 0 }); // 0 = střed
  }
  await addNestedScene(NAMES.infoScene, NAMES.barLayer);
}

async function buildSpeaker(id, host) {
  const sceneName = NAMES.speakerScene(id);
  const inputName = NAMES.speakerInput(id);

  if (!(await createScene(sceneName))) {
    // Scéna už existuje: port a heslo se načtou z jejího SRT zdroje, aby byly i ve speakers.json.
    try {
      const { inputSettings } = await obs.call('GetInputSettings', { inputName });
      const url = new URL(inputSettings.input);
      return speakerInfo(id, Number(url.port), url.searchParams.get('passphrase'), host);
    } catch {
      console.log(`  ! ve scéně ${sceneName} nebyl nalezen zdroj ${inputName}`);
      return null;
    }
  }

  const port = BASE_PORT + id;
  const passphrase = randomBytes(12).toString('hex'); // 24 znaků, SRT chce 10–79
  await addSource(sceneName, inputName, 'ffmpeg_source', {
    is_local_file: false,
    input: srtListenUrl(port, passphrase),
    input_format: 'mpegts',
    reconnect_delay_sec: 1,
    restart_on_activate: false,   // při přepnutí scény se spojení nepřeruší
    close_when_inactive: false,   // zdroj běží i mimo vysílání (kvůli náhledům v režii)
    clear_on_media_end: true,     // při výpadku zčerná
  }, {
    positionX: 0, positionY: 0, alignment: 5,
    boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: W, boundsHeight: H, boundsAlignment: 0,
  });
  await addNestedScene(sceneName, NAMES.barLayer);
  return speakerInfo(id, port, passphrase, host);
}

// Rozlišení 1920×1080 při 30 fps a adresa, kam OBS vysílá program (nginx na stejném PC).
async function configureOutput() {
  const { outputActive } = await obs.call('GetStreamStatus');
  if (outputActive) {
    console.log('  ! OBS právě vysílá, rozlišení ani adresa streamu se nemění');
    return;
  }
  await obs.call('SetVideoSettings', {
    baseWidth: 1920, baseHeight: 1080, outputWidth: 1920, outputHeight: 1080,
    fpsNumerator: 30, fpsDenominator: 1,
  });
  console.log('  + video 1920×1080, 30 fps');
  // Adresa streamu se přepíše jen při zadání --rtmp nebo --key, nebo když v OBS ještě žádná není.
  // Opakované spuštění skriptu tak nepřepíše adresu nastavenou dříve.
  const current = await obs.call('GetStreamServiceSettings');
  const currentServer = current.streamServiceSettings?.server;
  if (opts.rtmp || opts.key || current.streamServiceType !== 'rtmp_custom' || !currentServer) {
    const server = opts.rtmp || (current.streamServiceType === 'rtmp_custom' && currentServer) || DEFAULT_RTMP;
    const key = opts.key || (current.streamServiceType === 'rtmp_custom' && current.streamServiceSettings?.key) || DEFAULT_KEY;
    await obs.call('SetStreamServiceSettings', {
      streamServiceType: 'rtmp_custom',
      streamServiceSettings: { server, key },
    });
    console.log(`  + stream: ${server}, klíč ${key}`);
  } else {
    console.log(`  - stream už nastavený (${currentServer}), beze změny. Jinou adresu lze zadat přepínačem --rtmp`);
  }
}

// ---------- hlavní program ----------

async function main() {
  if (!PASSWORD) {
    console.error('Chybí heslo k WebSocket serveru OBS. Použití: node setup-obs.js HESLO [POČET_ŘEČNÍKŮ] [--host IP] [--rtmp URL] [--key KLÍČ]');
    process.exit(1);
  }
  if (!Number.isInteger(SPEAKER_COUNT) || SPEAKER_COUNT < 1 || SPEAKER_COUNT > 10) {
    console.error('Počet řečníků musí být 1 až 10.');
    process.exit(1);
  }

  try {
    await obs.connect(OBS_URL, PASSWORD);
  } catch (err) {
    console.error(`Nepodařilo se připojit k OBS (${OBS_URL}): ${err.message}`);
    console.error('Je OBS zapnuté? Je v Tools → WebSocket Server Settings zapnutý server a souhlasí heslo?');
    process.exit(1);
  }
  console.log(`Připojeno k OBS (${OBS_URL})`);

  console.log('Nastavení OBS:');
  await configureOutput();
  ({ baseWidth: W, baseHeight: H } = await obs.call('GetVideoSettings'));
  console.log(`Plátno: ${W}×${H}`);

  const { inputKinds } = await obs.call('GetInputKindList', { unversioned: false });
  TEXT_KIND = inputKinds.find(k => k.startsWith('text_gdiplus'))
    || inputKinds.find(k => k.startsWith('text_ft2_source'));
  COLOR_KIND = inputKinds.find(k => k.startsWith('color_source'));
  if (!TEXT_KIND || !COLOR_KIND || !inputKinds.includes('ffmpeg_source')) {
    throw new Error('V OBS chybí potřebné typy zdrojů. Dostupné: ' + inputKinds.join(', '));
  }

  const { scenes } = await obs.call('GetSceneList');
  scenes.forEach(s => sceneNames.add(s.sceneName));
  const { inputs } = await obs.call('GetInputList');
  inputs.forEach(i => inputNames.add(i.inputName));

  console.log('Vytváření scén:');
  await buildInfoBar();
  await buildInfo();
  const host = opts.host || localIp();
  const speakers = [];
  for (let id = 1; id <= SPEAKER_COUNT; id++) {
    const s = await buildSpeaker(id, host);
    if (s) speakers.push(s);
  }

  await obs.call('SetCurrentProgramScene', { sceneName: NAMES.infoScene });

  writeFileSync(SPEAKERS_FILE, JSON.stringify(speakers, null, 2), 'utf8');
  console.log('\nPokyny pro řečníky (uloženo i do speakers.json):');
  for (const s of speakers) {
    console.log(`\n=== Řečník ${s.id} (scéna ${s.scene}, port ${s.port}/UDP) ===`);
    console.log(`OBS řečníka → Settings → Stream → Service: Custom…, Server:\n  ${s.obsServer}`);
    console.log(`Test bez kamery (FFmpeg):\n  ${s.ffmpegTest}`);
  }
  console.log(`\nIP studia: ${host}. Řečník na stejném PC použije místo ní 127.0.0.1.`);
  console.log(`Hotovo. Ve vysílání je scéna ${NAMES.infoScene}.`);
  await obs.disconnect();
}

main().catch(async err => {
  console.error('Chyba:', err.message);
  try { await obs.disconnect(); } catch { }
  process.exit(1);
});
