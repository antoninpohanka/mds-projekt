// stav-obs.js – rychlá kontrola centrálního OBS (bez backendu)
//
// Použití (v kořenové složce projektu):
//   node stav-obs.js HESLO                      -> vypíše stav
//   node stav-obs.js HESLO --text "Nový text"   -> změní text lišty InfoBar
//   node stav-obs.js HESLO --scene SRC_2        -> přepne program na scénu SRC_2
//
// Vypíše, která scéna je ve vysílání, jestli OBS streamuje, text lišty
// a u každého řečníka, jestli k němu právě teče obraz přes SRT.
//
// Jak se pozná, že obraz teče: stav mediálního zdroje nestačí. Když řečník
// přestane vysílat, SRT příjem v OBS dál čeká na data a OBS hlásí „playing“.
// Proto skript od každého řečníka vezme dva malé snímky ~1,5 s po sobě.
// Když se liší, obraz se hýbe (živá kamera má vždy aspoň šum). Když jsou
// stejné, nic nepřichází (černo nebo zamrzlý obraz).
// V malém dělá totéž co hlídač výpadku v režii (director/server.js), takže se hodí
// k ověření, že websocket, názvy i SRT fungují.

import OBSWebSocket from 'obs-websocket-js';
import { parseArgs } from 'node:util';
import { NAMES } from './names.js';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: { text: { type: 'string' }, scene: { type: 'string' } },
});
const PASSWORD = positionals[0] || process.env.OBS_PASSWORD;
const OBS_URL = process.env.OBS_URL || 'ws://127.0.0.1:4455';

// Stavy mediálního zdroje, kdy řečník určitě není připojený
const MEDIA_STATE_DOWN = {
  OBS_MEDIA_STATE_NONE: 'čeká na řečníka',
  OBS_MEDIA_STATE_STOPPED: 'čeká na řečníka',
  OBS_MEDIA_STATE_ENDED: 'spojení skončilo (výpadek)',
  OBS_MEDIA_STATE_ERROR: 'chyba',
};
const SAMPLE_GAP_MS = 1500; // odstup dvou snímků

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Malý snímek zdroje (160×90, PNG je bezztrátové, takže stejný obraz = stejný text)
async function snapshot(sourceName) {
  const { imageData } = await obs.call('GetSourceScreenshot', {
    sourceName, imageFormat: 'png', imageWidth: 160, imageHeight: 90,
  });
  return imageData;
}

const obs = new OBSWebSocket();

async function main() {
  if (!PASSWORD) {
    console.error('Chybí heslo k WebSocket serveru OBS. Použití: node stav-obs.js HESLO [--text "..."] [--scene NÁZEV]');
    process.exit(1);
  }
  try {
    await obs.connect(OBS_URL, PASSWORD);
  } catch (err) {
    console.error(`Nepodařilo se připojit k OBS (${OBS_URL}): ${err.message}`);
    process.exit(1);
  }

  if (opts.text !== undefined) {
    await obs.call('SetInputSettings', { inputName: NAMES.barText, inputSettings: { text: opts.text } });
    console.log(`Text lišty změněn na: ${opts.text}`);
  }
  if (opts.scene) {
    await obs.call('SetCurrentProgramScene', { sceneName: opts.scene });
    console.log(`Program přepnut na scénu ${opts.scene}`);
  }

  const { currentProgramSceneName, scenes } = await obs.call('GetSceneList');
  const { outputActive } = await obs.call('GetStreamStatus');
  const { streamServiceSettings: svc } = await obs.call('GetStreamServiceSettings');
  const { inputSettings: bar } = await obs.call('GetInputSettings', { inputName: NAMES.barText });

  console.log(`\nVe vysílání (program): ${currentProgramSceneName}`);
  console.log(`Výstup RTMP: ${outputActive ? 'VYSÍLÁ' : 'nevysílá'} -> ${svc?.server}/${svc?.key}`);
  console.log(`Text lišty:  ${bar.text}`);

  // Scény řečníků se poznají podle názvu SRC_<číslo>.
  const speakerScenes = scenes
    .map(s => s.sceneName)
    .filter(n => /^SRC_\d+$/.test(n))
    .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));

  // 1. Pro každého řečníka port, stav zdroje a první snímek
  const rows = [];
  for (const sceneName of speakerScenes) {
    const id = Number(sceneName.slice(4));
    const inputName = NAMES.speakerInput(id);
    const row = { sceneName, inputName };
    try {
      const { inputSettings } = await obs.call('GetInputSettings', { inputName });
      row.port = new URL(inputSettings.input).port;
      const { mediaState } = await obs.call('GetMediaInputStatus', { inputName });
      row.down = MEDIA_STATE_DOWN[mediaState];
      if (!row.down) row.first = await snapshot(inputName);
    } catch {
      row.missing = true;
    }
    rows.push(row);
  }

  // 2. Chvíli počkat a vzít druhý snímek; když se liší, obraz teče
  if (rows.some(r => r.first)) await sleep(SAMPLE_GAP_MS);
  console.log('\nŘečníci:');
  for (const r of rows) {
    if (r.missing) {
      console.log(`  ${r.sceneName}  ! chybí zdroj ${r.inputName}`);
      continue;
    }
    let state = r.down;
    if (!state) {
      const second = await snapshot(r.inputName);
      state = second !== r.first ? 'PŘIPOJEN, obraz teče' : 'NIC NEPŘICHÁZÍ (odpojený nebo zamrzlý)';
    }
    const onAir = r.sceneName === currentProgramSceneName ? '  <- ve vysílání' : '';
    console.log(`  ${r.sceneName}  port ${r.port}/UDP  ${state}${onAir}`);
  }
  await obs.disconnect();
}

main().catch(async err => {
  console.error('Chyba:', err.message);
  try { await obs.disconnect(); } catch { }
  process.exit(1);
});
