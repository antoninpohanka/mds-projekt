const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = null, previews = {}, lastKey = '', player = null;

// ---------- pomocné ----------

async function api(method, url, body) {
  const r = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}

function toast(msg, kind = 'danger') {
  const el = document.createElement('div');
  el.className = `alert alert-${kind} shadow`;
  el.textContent = msg;
  $('#alerts').append(el);
  setTimeout(() => el.remove(), 5000);
}

const run = async fn => { try { await fn(); } catch (e) { toast(e.message); } };

function copyBtn(text) {
  return `<button class="btn btn-outline-secondary btn-sm mt-1" data-copy="${esc(text)}">Kopírovat</button>`;
}

function applyPreviews() {
  document.querySelectorAll('img[data-scene]').forEach(img => {
    const p = previews[img.dataset.scene];
    if (p) img.src = p;
  });
}

// ---------- vykreslení ----------

function speakerCard(s) {
  const [color, label] = s.flow === null ? ['secondary', 'ověřuje se…']
    : s.flow ? ['success', 'obraz teče']
    : ['danger', s.staleSec ? `nic nepřichází (${s.staleSec} s)` : 'nic nepřichází'];
  return `
  <div class="col-12 col-md-6 col-xl-4">
    <div class="card h-100 ${s.onAir ? 'onair' : ''}">
      <div class="ratio ratio-16x9"><img data-scene="${esc(s.scene)}" alt="Náhled ${esc(s.scene)}"></div>
      <div class="card-body">
        <div class="d-flex justify-content-between align-items-center mb-2">
          <strong>Řečník ${s.id}</strong>
          <span class="badge text-bg-${color}">${esc(label)}</span>
        </div>
        <div class="small text-secondary mb-2">${esc(s.scene)} · SRT port ${s.port}/UDP${s.onAir ? ' · <span class="text-danger">ve vysílání</span>' : ''}</div>
        <div class="d-flex gap-2 flex-wrap">
          <button class="btn btn-danger btn-sm" data-action="program" data-scene="${esc(s.scene)}" ${s.onAir ? 'disabled' : ''}>Do vysílání</button>
          <button class="btn btn-outline-light btn-sm" data-action="instr" data-id="${s.id}">Pokyny</button>
          <button class="btn btn-outline-danger btn-sm ms-auto" data-action="delete" data-id="${s.id}">Smazat</button>
        </div>
      </div>
    </div>
  </div>`;
}

function render() {
  const s = state;
  $('#obsBadge').innerHTML = `<span class="dot ${s.connected ? 'ok' : 'bad'}"></span>OBS ${s.connected ? 'připojeno' : 'nedostupné'}`;
  $('#streamBadge').innerHTML = `<span class="dot ${s.streaming ? 'ok' : ''}"></span>RTMP ${s.streaming ? 'vysílá' : 'nevysílá'}`;
  $('#programName').textContent = s.program || '–';
  $('#infoBtn').dataset.scene = s.infoScene;
  $('#infoBtn').disabled = s.program === s.infoScene;

  const bar = $('#barText');
  if (document.activeElement !== bar) bar.value = s.barText;

  if (s.hlsUrl && !player) {
    $('#hlsWrap').classList.remove('d-none');
    player = videojs('hls', { autoplay: true, muted: true, liveui: true,
      sources: [{ src: s.hlsUrl, type: 'application/x-mpegURL' }] });
    watchHls(s.hlsUrl);
  }

  // Seznamy se přestaví jen při změně, aby náhledy neblikaly.
  const key = JSON.stringify([s.speakers, s.scenes, s.inputs, s.program]);
  if (key === lastKey) return;
  lastKey = key;

  $('#speakers').innerHTML = s.speakers.map(speakerCard).join('');
  $('#noSpeakers').classList.toggle('d-none', s.speakers.length > 0);
  $('#addSpeaker').disabled = s.speakers.length >= s.maxSpeakers;
  $('#sceneList').innerHTML = s.scenes.map(n => `
    <li class="list-group-item bg-transparent d-flex justify-content-between align-items-center px-0">
      <span>${esc(n)}${n === s.program ? ' <span class="badge text-bg-danger">program</span>' : ''}</span>
      <button class="btn btn-outline-light btn-sm" data-action="program" data-scene="${esc(n)}" ${n === s.program ? 'disabled' : ''}>Přepnout</button>
    </li>`).join('');
  $('#inputList').innerHTML = s.inputs.map(i => `
    <li class="list-group-item bg-transparent px-0">${esc(i.name)} <span class="text-secondary">· ${esc(i.kind)}</span></li>`).join('');
  applyPreviews();
}

// Náhled HLS: když stream při otevření režie ještě neběží, po výpadku nebo po novém
// spuštění vysílání přehrávač skončí chybou nebo zamrzne. Každých 8 s se proto kontroluje,
// jestli se hýbe, a když ne, načte se stream znovu.
function watchHls(url) {
  let lastTime = -1;
  setInterval(() => {
    const t = player.currentTime();
    if (player.error() || (!player.paused() && t === lastTime)) {
      player.error(null);
      player.src({ src: url + '?t=' + Date.now(), type: 'application/x-mpegURL' });
      player.play()?.catch(() => {});
    }
    lastTime = t;
  }, 8000);
}

// ---------- pokyny ----------

function showInstructions(i) {
  $('#instrTitle').textContent = `Pokyny pro řečníka ${i.id}`;
  $('#instrBody').innerHTML = `
    <dl class="row mb-3">
      <dt class="col-sm-4">Identifikátor</dt><dd class="col-sm-8">${i.id} (scéna ${esc(i.scene)}, zdroj ${esc(i.input)})</dd>
      <dt class="col-sm-4">Server</dt><dd class="col-sm-8">${esc(i.host)}</dd>
      <dt class="col-sm-4">Port</dt><dd class="col-sm-8">${i.port} (${esc(i.protocol)})</dd>
      <dt class="col-sm-4">Klíč (passphrase)</dt><dd class="col-sm-8"><code>${esc(i.passphrase)}</code></dd>
    </dl>
    <p class="mb-1">V OBS řečníka: Settings → Stream → Service: Custom… (česky Nastavení → Vysílání → Služba: Vlastní…), do pole Server se vkládá celá adresa včetně části za otazníkem. Stream Key zůstává prázdný.</p>
    <pre>${esc(i.obsServer)}</pre>${copyBtn(i.obsServer)}
    <p class="mt-3 mb-1">Test bez kamery (FFmpeg):</p>
    <pre>${esc(i.ffmpegTest)}</pre>${copyBtn(i.ffmpegTest)}
    <p class="small text-secondary mt-3 mb-0">Klíč je tajný a předává se pouze tomuto řečníkovi. Řečník na stejném PC použije místo adresy studia 127.0.0.1.</p>`;
  bootstrap.Modal.getOrCreateInstance('#instrModal').show();
}

// ---------- události ----------

document.addEventListener('click', e => {
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    navigator.clipboard.writeText(copy.dataset.copy).then(() => toast('Zkopírováno', 'success'), () => toast('Kopírování se nepodařilo'));
    return;
  }
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const { action, scene, id } = b.dataset;
  if (action === 'program') run(() => api('POST', '/api/program', { scene }));
  if (action === 'instr') run(async () => showInstructions(await api('GET', `/api/speakers/${id}/instructions`)));
  if (action === 'delete' && confirm(`Opravdu smazat řečníka ${id}? Smaže se jeho scéna i SRT zdroj.`)) {
    run(async () => { await api('DELETE', `/api/speakers/${id}`); toast(`Řečník ${id} smazán`, 'success'); });
  }
});

$('#addSpeaker').addEventListener('click', () => run(async () => {
  const i = await api('POST', '/api/speakers');
  showInstructions(i);
}));

$('#barSave').addEventListener('click', () => run(async () => {
  await api('POST', '/api/bar', { text: $('#barText').value });
  toast('Text lišty změněn', 'success');
}));
$('#barText').addEventListener('keydown', e => { if (e.key === 'Enter') $('#barSave').click(); });

// ---------- WebSocket na backend ----------

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'state') { state = msg.state; render(); }
    if (msg.type === 'previews') { previews = msg.previews; applyPreviews(); }
  };
  ws.onclose = () => {
    $('#obsBadge').innerHTML = '<span class="dot bad"></span>Backend nedostupný';
    setTimeout(connect, 2000);
  };
}
connect();
