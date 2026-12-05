// na windows v nginx-rtmp nefunguje exec_push, takže transcoding spouštíme odsud

import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const STREAM = process.env.STREAM || 'stream';
const INPUT = `rtmp://127.0.0.1/input/${STREAM}`;
const OUTPUT = `rtmp://127.0.0.1/output/${STREAM}`;
const RESTART_MS = 2000;
const STATUS_EVERY_MS = 10000;
const HLS_DIR = process.env.HLS_DIR || join(dirname(fileURLToPath(import.meta.url)), 'temp', 'tmp_hls');
const SEGMENT_MAX_AGE_MS = 60000;

// přípony musí sedět s hls_variant v nginx.conf
const VARIANTS = [
  { suffix: '_720p', height: 720, video: '2500k', maxrate: '2675k', bufsize: '3750k', audio: '128k' },
  { suffix: '_480p', height: 480, video: '1200k', maxrate: '1284k', bufsize: '1800k', audio: '128k' },
  { suffix: '_360p', height: 360, video: '600k', maxrate: '642k', bufsize: '900k', audio: '96k' },
];

// délka GOP 60 snímků = 2 s při 30 fps, aby seděla s hls_fragment
const ENCODERS = {
  h264_nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', '60', '-bf', '0', '-no-scenecut', '1'],
  h264_qsv: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'nv12', '-g', '60', '-bf', '0'],
  h264_amf: ['-c:v', 'h264_amf', '-quality', 'speed', '-profile:v', 'main', '-pix_fmt', 'nv12', '-g', '60', '-bf', '0'],
  libx264: ['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0'],
};

const log = (...a) => console.log(new Date().toLocaleTimeString('cs-CZ'), ...a);

function encoderWorks(name) {
  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
    '-frames:v', '15', ...ENCODERS[name], '-f', 'null', '-'];
  const r = spawnSync(FFMPEG, args, { timeout: 15000, windowsHide: true });
  if (r.error) {
    console.error(`FFmpeg se nepodařilo spustit (${r.error.message}). Je FFmpeg v PATH? Kontrola: ffmpeg -version`);
    process.exit(1);
  }
  return r.status === 0;
}

function pickEncoder() {
  const forced = process.env.ENCODER;
  if (forced) {
    if (!ENCODERS[forced]) {
      console.error(`Neznámý ENCODER=${forced}. Možnosti: ${Object.keys(ENCODERS).join(', ')}`);
      process.exit(1);
    }
    return forced;
  }
  for (const name of ['h264_nvenc', 'h264_qsv', 'h264_amf']) {
    if (encoderWorks(name)) return name;
  }
  // jen kontrola, že ffmpeg vůbec funguje
  encoderWorks('libx264');
  return 'libx264';
}

function ffmpegArgs(encoder) {
  const args = ['-hide_banner', '-loglevel', 'warning', '-nostdin', '-progress', 'pipe:1', '-stats_period', '5', '-i', INPUT];
  for (const v of VARIANTS) {
    args.push(
      '-map', '0:v', '-map', '0:a?', '-r', '30', '-vf', `scale=-2:${v.height}`,
      ...ENCODERS[encoder], '-b:v', v.video, '-maxrate', v.maxrate, '-bufsize', v.bufsize,
      '-c:a', 'aac', '-b:a', v.audio, '-ar', '44100', '-ac', '2',
      '-f', 'flv', OUTPUT + v.suffix,
    );
  }
  return args;
}

let encoder = pickEncoder();
let child = null;
let stopping = false;

function run() {
  log(`Čeká se na program z OBS (${INPUT}), enkodér ${encoder}`);
  let receiving = 0, lastStatus = 0, stderrTail = '';
  child = spawn(FFMPEG, ffmpegArgs(encoder), { windowsHide: true });

  let progress = {};
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    for (const line of chunk.split(/\r?\n/)) {
      const [k, v] = line.split('=');
      if (!k || v === undefined) continue;
      progress[k.trim()] = v.trim();
      if (k.trim() !== 'progress') continue;
      if (!receiving && Number(progress.frame) > 0) {
        receiving = Date.now();
        log(`Program přichází, do nginx odchází ${VARIANTS.map(v => STREAM + v.suffix).join(', ')}`);
      }
      if (receiving && Date.now() - lastStatus > STATUS_EVERY_MS) {
        lastStatus = Date.now();
        log(`běží: ${progress.fps} fps, rychlost ${progress.speed}, čas ${String(progress.out_time || '').slice(0, 8)}`);
      }
      progress = {};
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => {
    stderrTail = (stderrTail + chunk).slice(-4000);
    for (const line of chunk.split(/\r?\n/)) {
      // hlášky o hlavičce FLV jsou u RTMP normální
      if (line.trim() && !/Failed to update header/.test(line)) log('ffmpeg:', line.trim());
    }
  });

  child.on('exit', code => {
    child = null;
    if (stopping) return;
    if (receiving) log(`Vysílání skončilo po ${Math.round((Date.now() - receiving) / 1000)} s`);
    else if (code !== 0) log(`FFmpeg skončil s kódem ${code}`);
    // fallback na cpu, když hw enkodér spadne na reálném vstupu
    if (code !== 0 && encoder !== 'libx264' && /encoder|qsv|nvenc|amf|mfx|cuda|device/i.test(stderrTail)) {
      log(`Enkodér ${encoder} selhal, přepnuto na libx264`);
      encoder = 'libx264';
    }
    setTimeout(run, RESTART_MS);
  });
}

// s master_process off nginx staré HLS segmenty nemaže, uklízíme je sami
function cleanHls(all) {
  let removed = 0;
  let files = [];
  try { files = readdirSync(HLS_DIR); } catch { return; }
  for (const f of files) {
    if (!/\.(ts|m3u8)$/.test(f)) continue;
    if (!all && !f.endsWith('.ts')) continue;
    const path = join(HLS_DIR, f);
    try {
      if (all || Date.now() - statSync(path).mtimeMs > SEGMENT_MAX_AGE_MS) { unlinkSync(path); removed++; }
    } catch { /* zrovna ho čte nginx */ }
  }
  if (all && removed) log(`Smazáno ${removed} starých HLS souborů v ${HLS_DIR}`);
}

function shutdown() {
  stopping = true;
  if (child) child.kill();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

log(`Převod do variant 720p, 480p, 360p, enkodér: ${encoder}`);
cleanHls(true);
setInterval(() => cleanHls(false), 10000);
run();
