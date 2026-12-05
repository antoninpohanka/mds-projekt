// server.js – backend režijního rozhraní. Jako jediný mluví s OBS, prohlížeč komunikuje jen s tímto serverem.
import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import OBSWebSocket from 'obs-websocket-js';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAMES, BASE_PORT } from '../names.js';

const OBS_URL = process.env.OBS_URL || 'ws://127.0.0.1:4455';
const OBS_PASSWORD = process.env.OBS_PASSWORD;
const PORT = Number(process.env.PORT || 3000);
// HLS pro náhled v režii. Výchozí je relativní adresa, kterou servíruje přímo tento server
// ze složky nginx (viz /hls níže), takže prohlížeč nemusí věřit self-signed certifikátu nginx.
const HLS_URL = process.env.HLS_URL ?? '/hls/stream.m3u8';
const HLS_DIR = process.env.HLS_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'nginx', 'temp', 'tmp_hls');
const WATCHDOG_MS = Number(process.env.WATCHDOG_SEC || 15) * 1000;
const POLL_MS = 1500;            // odstup snímků (stejně jako stav-obs.js)
const FLOW_GRACE_MS = 4000;      // po tuto dobu od poslední změny snímku se obraz ještě považuje za živý
const MAX_SPEAKERS = 10;
const SRT_LATENCY_US = 200000;
const HERE = dirname(fileURLToPath(import.meta.url));

if (!OBS_PASSWORD) { console.error('Chybí OBS_PASSWORD v souboru .env'); process.exit(1); }

const obs = new OBSWebSocket();
let connected = false;
let program = '', streaming = false, barText = '', scenes = [], inputs = [];
const speakers = new Map();      // id -> { id, port, passphrase, flow, lastChange, lastSnap }
let lastPreviews = {};

const log = (...a) => console.log(new Date().toLocaleTimeString('cs-CZ'), ...a);
const speakerScene = id => NAMES.speakerScene(id);

// ---------- stav a komunikace s prohlížeči ----------

function publicState() {
  return {
    connected, program, streaming, barText, scenes, inputs, hlsUrl: HLS_URL,
    infoScene: NAMES.infoScene, maxSpeakers: MAX_SPEAKERS,
    speakers: [...speakers.values()].map(s => ({
      id: s.id, scene: speakerScene(s.id), input: NAMES.speakerInput(s.id), port: s.port,
      flow: s.flow, onAir: program === speakerScene(s.id),
      staleSec: s.flow === false ? Math.round((Date.now() - s.lastChange) / 1000) : 0,
    })),
  };
}

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
}
const broadcastState = () => broadcast({ type: 'state', state: publicState() });

wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'state', state: publicState() }));
  ws.send(JSON.stringify({ type: 'previews', previews: lastPreviews }));
});

// ---------- OBS ----------

async function refresh() {
  if (!connected) return;
  const sl = await obs.call('GetSceneList');
  program = sl.currentProgramSceneName;
  scenes = sl.scenes.map(s => s.sceneName).reverse();   // OBS vrací od poslední
  inputs = (await obs.call('GetInputList')).inputs.map(i => ({ name: i.inputName, kind: i.inputKind }));
  streaming = (await obs.call('GetStreamStatus')).outputActive;
  try {
    barText = (await obs.call('GetInputSettings', { inputName: NAMES.barText })).inputSettings.text ?? '';
  } catch { barText = ''; }

  const ids = scenes.map(n => /^SRC_(\d+)$/.exec(n)).filter(Boolean).map(m => +m[1]).sort((a, b) => a - b);
  for (const id of [...speakers.keys()]) if (!ids.includes(id)) speakers.delete(id);
  for (const id of ids) {
    if (speakers.has(id)) continue;
    const sp = { id, port: BASE_PORT + id, passphrase: null, flow: null, lastChange: Date.now(), lastSnap: null };
    try {
      const { inputSettings } = await obs.call('GetInputSettings', { inputName: NAMES.speakerInput(id) });
      const u = new URL(inputSettings.input);
      sp.port = Number(u.port);
      sp.passphrase = u.searchParams.get('passphrase');
    } catch { /* scéna bez zdroje – zobrazí se, ale bez pokynů */ }
    speakers.set(id, sp);
  }
  broadcastState();
}

let refreshTimer;
const scheduleRefresh = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh().catch(e => log('refresh:', e.message)), 150);
};

let retryTimer;
function scheduleReconnect() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, 3000);
}
async function connect() {
  try {
    await obs.connect(OBS_URL, OBS_PASSWORD);
    connected = true;
    log('Připojeno k OBS', OBS_URL);
    await refresh();
  } catch (e) {
    connected = false;
    log('OBS nedostupné:', e.message);
    scheduleReconnect();
  }
}
obs.on('ConnectionClosed', () => { connected = false; broadcastState(); scheduleReconnect(); });
for (const ev of ['CurrentProgramSceneChanged', 'SceneListChanged', 'SceneCreated', 'SceneRemoved',
  'StreamStateChanged', 'InputSettingsChanged', 'InputCreated', 'InputRemoved']) {
  obs.on(ev, scheduleRefresh);
}

async function shot(sourceName, format, width, height) {
  const { imageData } = await obs.call('GetSourceScreenshot', {
    sourceName, imageFormat: format, imageWidth: width, imageHeight: height,
    ...(format === 'jpg' ? { imageCompressionQuality: 60 } : {}),
  });
  return imageData;
}

// Jedna smyčka dělá náhledy pro režii i hlídač výpadku (porovnává snímky SRT_<id>).
async function pollLoop() {
  try {
    if (connected) {
      const withPreviews = wss.clients.size > 0;
      const previews = {};
      for (const sp of speakers.values()) {
        const scene = speakerScene(sp.id);
        try {
          const snap = await shot(NAMES.speakerInput(sp.id), 'png', 160, 90);
          if (sp.lastSnap !== null) {
            if (snap !== sp.lastSnap) sp.lastChange = Date.now();
            sp.flow = Date.now() - sp.lastChange < FLOW_GRACE_MS;
          } else {
            sp.lastChange = Date.now();
          }
          sp.lastSnap = snap;
        } catch { sp.flow = false; }

        if (sp.flow === false && program === scene && Date.now() - sp.lastChange > WATCHDOG_MS
          && scenes.includes(NAMES.infoScene)) {
          log(`Hlídač: ${scene} je ${Math.round(WATCHDOG_MS / 1000)} s bez obrazu, přepnuto na ${NAMES.infoScene}`);
          await obs.call('SetCurrentProgramScene', { sceneName: NAMES.infoScene }).catch(() => {});
        }
        if (withPreviews) {
          try { previews[scene] = await shot(scene, 'jpg', 480, 270); } catch { /* scéna zrovna mizí */ }
        }
      }
      if (withPreviews && program) {
        try { previews.PROGRAM = await shot(program, 'jpg', 640, 360); } catch { }
        lastPreviews = previews;
        broadcast({ type: 'previews', previews });
      }
      broadcastState();
    }
  } catch (e) {
    log('poll:', e.message);
  } finally {
    setTimeout(pollLoop, POLL_MS);
  }
}

// ---------- řečníci ----------

function localIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}
const srtUrl = (host, port, pass, mode) =>
  `srt://${host}:${port}?mode=${mode}&latency=${SRT_LATENCY_US}&passphrase=${pass}&pbkeylen=16`;

function instructions(sp) {
  const host = process.env.PUBLIC_HOST || localIp();
  const caller = srtUrl(host, sp.port, sp.passphrase, 'caller');
  return {
    id: sp.id, scene: speakerScene(sp.id), input: NAMES.speakerInput(sp.id),
    host, port: sp.port, protocol: 'SRT (UDP)', passphrase: sp.passphrase, obsServer: caller,
    ffmpegTest:
      `ffmpeg -re -f lavfi -i "testsrc2=size=1280x720:rate=30,hue=h=${(sp.id * 100) % 360}" ` +
      `-f lavfi -i sine=frequency=${300 + sp.id * 110}:sample_rate=48000 ` +
      '-c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -b:v 2500k -g 60 ' +
      `-c:a aac -f mpegts "${caller}"`,
  };
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function createSpeaker() {
  let id = 1;
  while (speakers.has(id)) id++;
  if (id > MAX_SPEAKERS) throw new HttpError(409, `Maximum je ${MAX_SPEAKERS} řečníků.`);
  if (!scenes.includes(NAMES.barLayer)) {
    throw new HttpError(409, `V OBS chybí scéna ${NAMES.barLayer}. Nejprve je potřeba spustit setup-obs.js.`);
  }
  const sceneName = speakerScene(id), inputName = NAMES.speakerInput(id);
  const { baseWidth: W, baseHeight: H } = await obs.call('GetVideoSettings');
  const port = BASE_PORT + id;
  const passphrase = randomBytes(12).toString('hex');   // 24 znaků, SRT chce 10–79
  const inputSettings = {
    is_local_file: false,
    input: srtUrl('0.0.0.0', port, passphrase, 'listener'),
    input_format: 'mpegts',
    reconnect_delay_sec: 1,
    restart_on_activate: false,
    close_when_inactive: false,
    clear_on_media_end: true,
  };
  const transform = {
    positionX: 0, positionY: 0, alignment: 5,
    boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: W, boundsHeight: H, boundsAlignment: 0,
  };

  await obs.call('CreateScene', { sceneName });
  try {
    let sceneItemId;
    if (inputs.some(i => i.name === inputName)) {
      // zdroj zbyl po smazané scéně, použije se znovu s novým heslem
      await obs.call('SetInputSettings', { inputName, inputSettings, overlay: true });
      ({ sceneItemId } = await obs.call('CreateSceneItem', { sceneName, sourceName: inputName }));
    } else {
      ({ sceneItemId } = await obs.call('CreateInput', {
        sceneName, inputName, inputKind: 'ffmpeg_source', inputSettings, sceneItemEnabled: true,
      }));
    }
    await obs.call('SetSceneItemTransform', { sceneName, sceneItemId, sceneItemTransform: transform });
    await obs.call('CreateSceneItem', { sceneName, sourceName: NAMES.barLayer });
  } catch (e) {
    await obs.call('RemoveScene', { sceneName }).catch(() => {});
    await obs.call('RemoveInput', { inputName }).catch(() => {});
    throw e;
  }
  const sp = { id, port, passphrase, flow: null, lastChange: Date.now(), lastSnap: null };
  speakers.set(id, sp);
  await refresh();
  log(`Vytvořen řečník ${id} (port ${port})`);
  return instructions(sp);
}

async function deleteSpeaker(id) {
  const sceneName = speakerScene(id);
  if (!scenes.includes(sceneName)) throw new HttpError(404, 'Řečník neexistuje.');
  if (program === sceneName && scenes.includes(NAMES.infoScene)) {
    await obs.call('SetCurrentProgramScene', { sceneName: NAMES.infoScene });
  }
  await obs.call('RemoveScene', { sceneName });
  await obs.call('RemoveInput', { inputName: NAMES.speakerInput(id) }).catch(() => {});
  speakers.delete(id);
  await refresh();
  log(`Smazán řečník ${id}`);
}

// ---------- HTTP API ----------

app.use(express.json({ limit: '10kb' }));
app.use(express.static(join(HERE, 'public')));

// HLS segmenty a playlisty z nginx (běží na stejném PC) pro náhled „Výstup pro diváky“
app.use('/hls', express.static(HLS_DIR, {
  etag: false,
  setHeaders: (res, path) => {
    res.setHeader('Cache-Control', 'no-cache');
    if (path.endsWith('.m3u8')) res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    if (path.endsWith('.ts')) res.setHeader('Content-Type', 'video/mp2t');
  },
}));

const wrap = fn => async (req, res) => {
  try {
    if (!connected) throw new HttpError(503, 'OBS není připojené.');
    res.json(await fn(req, res) ?? { ok: true });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
};

app.get('/api/state', (req, res) => res.json(publicState()));

app.post('/api/program', wrap(async req => {
  const { scene } = req.body;
  if (!scenes.includes(scene)) throw new HttpError(400, 'Taková scéna neexistuje.');
  await obs.call('SetCurrentProgramScene', { sceneName: scene });
}));

app.post('/api/bar', wrap(async req => {
  const text = String(req.body.text ?? '').slice(0, 300);
  await obs.call('SetInputSettings', { inputName: NAMES.barText, inputSettings: { text } });
  barText = text;
  broadcastState();
}));

app.post('/api/speakers', wrap(() => createSpeaker()));

app.get('/api/speakers/:id/instructions', wrap(async req => {
  const sp = speakers.get(Number(req.params.id));
  if (!sp || !sp.passphrase) throw new HttpError(404, 'Řečník nebo jeho SRT zdroj neexistuje.');
  return instructions(sp);
}));

app.delete('/api/speakers/:id', wrap(req => deleteSpeaker(Number(req.params.id))));

server.listen(PORT, () => log(`Režie běží na http://localhost:${PORT}`));
connect();
pollLoop();
