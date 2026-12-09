// Kazanım birimi: Bugün listesi, Adaylar, Satış hunisi, aday kartı ve içe aktarma
import { waAttrs } from '../wa.js';
import { mountKart } from '../kisi/kart.js';
import { supabase, fetchAll } from '../supabase.js';
import { esc, toast, trError, todayISO } from '../ui.js';
import {
  STAGES, TEMPS, KINDS, CHANNELS, SOURCES, ACTIVE_STAGES, QUIET_DAYS,
  stageLabel, addDays, relativeDay, daysBetween, waNumber,
  dueFollowUps, quietHotProspects, filterProspects, countByStage, tagCounts, parseTags,
  readLegacy, mapLegacy
} from '../kazanim/model.js';
import { crmSummaryHTML, crmMessages, messagesHTML, crmAutoSync, resultText, crmWaiting } from '../crm/client.js';
import { LIST_CATEGORIES, LIST_GOALS, categoryLabel, nextGoal, parseBulk, splitNew, contactsToText, spreadFollowUps } from '../kazanim/liste.js';

const TABS = [
  { id: 'bugun', label: 'Bugün', icon: 'ti-sun' },
  { id: 'adaylar', label: 'Adaylar', icon: 'ti-address-book' },
  { id: 'liste', label: 'Liste çalışması', icon: 'ti-list-check' },
  { id: 'huni', label: 'Satış hunisi', icon: 'ti-filter' }
];
const IMPORT_FLAG = 'nmd_legacy_import_done';

let state = { tab: 'bugun', prospects: [], tasks: [], filter: { q: '', temp: '', stage: '', tag: '' },
  lw: { step: 'tur', cat: 0, draft: {}, pick: null, share: undefined } };
let el, ctx;

// ====================================================================
export async function renderKazanim(target, context) {
  el = target; ctx = context;
  const tab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab');
  if (TABS.some(t => t.id === tab)) state.tab = tab;

  el.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Aday ve büyüme</div>
        <h1>Kazanım</h1>
        <p class="muted">Kimi arayacağım, ne yapacağım — hepsi burada.</p>
      </div>
      <button class="btn btn-gold" data-act="new"><i class="ti ti-user-plus" aria-hidden="true"></i> Aday ekle</button>
    </div>
    <div class="seg" role="tablist" aria-label="Kazanım sekmeleri">
      ${TABS.map(t => `<button role="tab" data-tab="${t.id}" aria-selected="${t.id === state.tab}">
        <i class="ti ${t.icon}" aria-hidden="true"></i>${t.label}</button>`).join('')}
    </div>
    <div id="k-import"></div>
    <div id="k-body"><div class="card empty"><p class="muted">Yükleniyor…</p></div></div>
    <dialog id="k-dialog" class="sheet" aria-labelledby="k-dialog-title"></dialog>`;

  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', onInput);
  el.addEventListener('submit', onSubmit);

  await reload();
  const openId = new URLSearchParams(location.hash.split('?')[1] || '').get('aday');
  if (openId && state.prospects.some(x => x.id === openId)) detailDialog(openId);
  // WhatsApp bot CRM'den arka planda senkron (30 dakikada bir)
  crmAutoSync().then(async r => {
    if (r && (r.yeni || r.telefonla_eslesen) && el?.isConnected) {
      toast(`WhatsApp CRM: ${resultText(r)}`);
      await reload();
    }
  });
}

async function reload() {
  const [p, t] = await Promise.all([
    fetchAll(() => supabase.from('prospects').select('*').is('deleted_at', null).order('updated_at', { ascending: false })),
    supabase.from('tasks').select('*').lte('due_date', todayISO()).order('created_at')
  ]);
  if (p.error) throw p.error;
  if (t.error) throw t.error;
  state.prospects = p.data;
  // Bugünün görevleri + bitmemiş eski görevler
  state.tasks = t.data.filter(x => !x.done_at || x.due_date === todayISO());
  renderImportBanner();
  draw();
}

function draw() {
  el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === state.tab));
  const body = el.querySelector('#k-body');
  if (state.tab === 'bugun') body.innerHTML = viewToday();
  else if (state.tab === 'adaylar') body.innerHTML = viewList();
  else if (state.tab === 'liste') { body.innerHTML = viewListWork(); lwPreview(); }
  else body.innerHTML = viewFunnel();
}

// ====================================================================
// Bugün
function viewToday() {
  const due = dueFollowUps(state.prospects);
  const quiet = quietHotProspects(state.prospects);
  const waiting = crmWaiting(state.prospects);
  const openTasks = state.tasks.filter(t => !t.done_at).length;
  const doneTasks = state.tasks.length - openTasks;

  if (!state.prospects.length && !state.tasks.length) {
    return `<div class="card empty">
      <i class="ti ti-users-plus" aria-hidden="true"></i>
      <h2>Listen henüz boş</h2>
      <p class="muted">İşe sıcak listenle başla: tanıdığın, güvendiğin 20 kişiyi ekle.</p>
      <button class="btn btn-gold" data-act="new"><i class="ti ti-user-plus" aria-hidden="true"></i> İlk adayını ekle</button>
    </div>`;
  }

  return `
    <div class="grid grid-stats" style="margin-bottom:18px">
      ${mini('Takip zamanı', due.length, 'bugün ve gecikenler')}
      ${mini('Sessiz sıcaklar', quiet.length, `${QUIET_DAYS}+ gündür temas yok`)}
      ${mini('Görevler', `${doneTasks} / ${state.tasks.length}`, 'tamamlanan / toplam')}
      ${mini('Açık aday', state.prospects.filter(p => ACTIVE_STAGES.includes(p.stage)).length, 'hunide ilerleyen')}
    </div>

    ${waiting.length ? `<section class="card crm-card" style="margin-bottom:16px">
      <h2><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp'ta seni bekleyenler</h2>
      <p class="muted small">Bot bu konuşmaları sana devretti. Önce bunlara cevap ver.</p>
      <div class="p-list">${waiting.map(p => row(p, `<span class="small muted">${esc(p.extra.crm.conv.handoff_reason || p.extra.crm.conv.preview || 'Cevap bekliyor')}</span>`)).join('')}</div>
    </section>` : ''}

    <section class="card">
      <h2><i class="ti ti-bell-ringing" aria-hidden="true"></i> Takip zamanı gelenler</h2>
      ${due.length ? `<div class="p-list">${due.map(p => row(p, followNote(p))).join('')}</div>`
        : '<p class="muted small">Bugün için planlı takip yok. Aşağıdaki sessiz adaylarla başlayabilirsin.</p>'}
    </section>

    <section class="card" style="margin-top:16px">
      <h2><i class="ti ti-flame" aria-hidden="true"></i> Sessiz kalan sıcak adaylar</h2>
      ${quiet.length ? `<div class="p-list">${quiet.map(p => row(p, quietNote(p))).join('')}</div>`
        : '<p class="muted small">Tüm sıcak adaylarınla temas güncel. Harika.</p>'}
    </section>

    <section class="card" style="margin-top:16px">
      <h2><i class="ti ti-checklist" aria-hidden="true"></i> Bugünkü görevlerim</h2>
      <ul class="task-list">
        ${state.tasks.map(t => `<li class="${t.done_at ? 'done' : ''}">
          <label><input type="checkbox" data-task="${t.id}" ${t.done_at ? 'checked' : ''}>
          <span>${esc(t.title)}${t.due_date < todayISO() && !t.done_at ? ' <span class="badge warn">gecikti</span>' : ''}</span></label>
          <button class="icon-btn" data-act="del-task" data-id="${t.id}" aria-label="Görevi sil"><i class="ti ti-x" aria-hidden="true"></i></button>
        </li>`).join('') || '<li class="muted small">Henüz görev yok.</li>'}
      </ul>
      <form class="inline-form" data-form="task" novalidate>
        <input name="title" placeholder="Yeni görev (ör. 3 kişiye davet mesajı)" aria-label="Yeni görev" maxlength="200">
        <button class="btn btn-primary" type="submit">Ekle</button>
      </form>
      <p class="error" id="task-error" role="alert"></p>
    </section>`;
}

const mini = (label, value, hint) => `<div class="card stat"><div class="label">${esc(label)}</div>
  <div class="value">${esc(value)}</div><div class="hint">${esc(hint)}</div></div>`;

function followNote(p) {
  const late = new Date(p.next_follow_up_at) < new Date(new Date().setHours(0, 0, 0, 0));
  return `<span class="badge ${late ? 'warn' : 'gold'}">Takip: ${esc(relativeDay(p.next_follow_up_at))}</span>`;
}
function quietNote(p) {
  const days = daysBetween(p.last_contact_at || p.created_at);
  return `<span class="badge warn">${days} gündür sessiz</span>`;
}

// ====================================================================
// Adaylar
function viewList() {
  const f = state.filter;
  const list = filterProspects(state.prospects, f);
  const tags = tagCounts(state.prospects);
  return `
    <div class="toolbar">
      <div class="field" style="margin:0;flex:1;min-width:180px">
        <input type="search" id="k-q" placeholder="İsim, telefon, not ara…" value="${esc(f.q)}" aria-label="Aday ara">
      </div>
      <div class="chips" role="group" aria-label="Sıcaklık filtresi">
        <button class="chip" data-temp="" aria-pressed="${!f.temp}">Hepsi</button>
        ${Object.entries(TEMPS).map(([id, t]) => `<button class="chip ${t.cls}" data-temp="${id}" aria-pressed="${f.temp === id}">${t.label}</button>`).join('')}
      </div>
      <div class="field" style="margin:0">
        <select id="k-stage" aria-label="Aşama filtresi">
          <option value="">Tüm aşamalar</option>
          ${STAGES.map(s => `<option value="${s.id}" ${f.stage === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select>
      </div>
    </div>
    ${tags.length ? `<div class="chips tag-chips" role="group" aria-label="Etiket filtresi">
      <span class="small muted">Etiket:</span>
      <button class="chip" data-tag="" aria-pressed="${!f.tag}">Hepsi</button>
      ${tags.map(([t, n]) => `<button class="chip tag" data-tag="${esc(t)}" aria-pressed="${f.tag === t}">${t === '!' ? '<i class="ti ti-alert-circle" aria-hidden="true"></i> ! işaretli' : esc(t)} <span class="cnt">${n}</span></button>`).join('')}
    </div>` : ''}
    <p class="small muted" id="k-count">${list.length} aday</p>
    <div class="p-list card" id="k-list" style="padding:6px 0">
      ${list.length ? list.map(p => row(p)).join('') : '<p class="muted" style="padding:16px">Bu filtreye uyan aday yok.</p>'}
    </div>`;
}

function row(p, note = '') {
  const t = TEMPS[p.temperature] || TEMPS.ilik;
  const wa = waNumber(p.phone);
  return `<div class="p-row">
    <button class="p-main" data-act="open" data-id="${p.id}">
      <span class="avatar ${t.cls}" aria-hidden="true">${esc(initials(p.full_name))}</span>
      <span class="p-text">
        <span class="p-name">${esc(p.full_name)}</span>
        <span class="p-meta">
          <span class="badge ${t.cls}">${t.label}</span>
          <span class="badge">${esc(stageLabel(p.stage))}</span>
          ${(p.tags || []).map(t => `<span class="badge gold">${esc(t)}</span>`).join('')}
          ${note || (p.next_follow_up_at ? `<span class="small muted">Takip ${esc(relativeDay(p.next_follow_up_at))}</span>` : '')}
        </span>
      </span>
    </button>
    <span class="p-actions">
      ${wa ? `<a class="icon-btn" ${waAttrs(wa)} aria-label="${esc(p.full_name)} WhatsApp"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i></a>` : ''}
      ${p.phone ? `<a class="icon-btn" href="tel:${esc(p.phone.replace(/\s/g, ''))}" aria-label="${esc(p.full_name)} ara"><i class="ti ti-phone" aria-hidden="true"></i></a>` : ''}
      <button class="icon-btn" data-act="log" data-id="${p.id}" aria-label="${esc(p.full_name)} temas kaydet"><i class="ti ti-message-plus" aria-hidden="true"></i></button>
    </span>
  </div>`;
}

function initials(name) {
  return String(name || '?').replace(/^[^\p{L}\d]+/u, '').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toLocaleUpperCase('tr-TR');
}

// ====================================================================
// Satış hunisi
function viewFunnel() {
  const counts = countByStage(state.prospects);
  const open = ACTIVE_STAGES.reduce((n, s) => n + counts[s], 0);
  return `
    <p class="small muted">Kartlara dokunarak aday kartını aç, <i class="ti ti-arrow-right" aria-hidden="true"></i> ile bir sonraki aşamaya taşı.</p>
    <div class="funnel-summary">
      ${STAGES.map(s => `<div><strong>${counts[s.id]}</strong><span>${s.label}</span></div>`).join('')}
    </div>
    <div class="kanban" aria-label="Satış hunisi">
      ${STAGES.filter(s => s.id !== 'pasif').map((s, i, arr) => {
        const items = state.prospects.filter(p => p.stage === s.id);
        const next = arr[i + 1];
        return `<section class="k-col">
          <header><h3>${s.label}</h3><span class="badge">${items.length}</span></header>
          ${items.map(p => `<div class="k-card">
            <button class="k-open" data-act="open" data-id="${p.id}">
              <span class="dot ${(TEMPS[p.temperature] || TEMPS.ilik).cls}" aria-hidden="true"></span>${esc(p.full_name)}</button>
            ${next && s.id !== 'is_ortagi' ? `<button class="icon-btn sm" data-act="advance" data-id="${p.id}" data-to="${next.id}"
               aria-label="${esc(p.full_name)} → ${next.label}"><i class="ti ti-arrow-right" aria-hidden="true"></i></button>` : ''}
          </div>`).join('') || '<p class="small muted">Boş</p>'}
        </section>`;
      }).join('')}
    </div>
    <p class="small muted">Açık hunide ${open} aday · ${counts.pasif} pasif</p>`;
}

// ====================================================================
// Dialoglar
function openDialog(html) {
  const d = el.querySelector('#k-dialog');
  d.innerHTML = html;
  if (!d.open) d.showModal();
  d.querySelector('[autofocus]')?.focus();
}
function closeDialog() { const d = el.querySelector('#k-dialog'); if (d.open) d.close(); }

function formDialog(p = null) {
  const v = p || { temperature: 'ilik', stage: 'liste' };
  const follow = v.next_follow_up_at ? new Date(v.next_follow_up_at).toISOString().slice(0, 10) : '';
  const opt = (list, cur) => list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  openDialog(`
    <form data-form="prospect" data-id="${p ? p.id : ''}" novalidate>
      <header class="sheet-head"><h2 id="k-dialog-title">${p ? 'Adayı düzenle' : 'Yeni aday'}</h2>
        <button type="button" class="icon-btn" data-act="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button></header>
      <div class="sheet-body">
        <div class="field"><label for="f-full">Ad soyad *</label>
          <input id="f-full" name="full_name" value="${esc(v.full_name)}" maxlength="120" autofocus></div>
        <div class="form-2">
          <div class="field"><label for="f-phone">Telefon</label>
            <input id="f-phone" name="phone" type="tel" value="${esc(v.phone)}" placeholder="05xx xxx xx xx"></div>
          <div class="field"><label for="f-ig">Instagram</label>
            <input id="f-ig" name="instagram" value="${esc(v.instagram)}" placeholder="@kullanici"></div>
        </div>
        <div class="field"><label>Sıcaklık</label>
          <div class="chips">${Object.entries(TEMPS).map(([id, t]) => `
            <label class="chip ${t.cls}"><input type="radio" name="temperature" value="${id}" ${v.temperature === id ? 'checked' : ''}>${t.label}</label>`).join('')}</div></div>
        <div class="form-2">
          <div class="field"><label for="f-stage">Aşama</label>
            <select id="f-stage" name="stage">${STAGES.map(s => `<option value="${s.id}" ${v.stage === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}</select></div>
          <div class="field"><label for="f-follow">Sonraki takip</label>
            <input id="f-follow" name="follow" type="date" value="${follow}"></div>
        </div>
        <div class="form-2">
          <div class="field"><label for="f-channel">Kanal</label>
            <select id="f-channel" name="channel"><option value="">Seç</option>${opt(CHANNELS, v.channel)}</select></div>
          <div class="field"><label for="f-source">Kaynak</label>
            <select id="f-source" name="source"><option value="">Seç</option>${opt(SOURCES, v.source)}${v.source && !SOURCES.includes(v.source) ? `<option selected>${esc(v.source)}</option>` : ''}</select></div>
        </div>
        <div class="form-2">
          <div class="field"><label for="f-occ">Meslek</label><input id="f-occ" name="occupation" value="${esc(v.occupation)}"></div>
          <div class="field"><label for="f-int">İlgi alanları</label><input id="f-int" name="interests" value="${esc(v.interests)}"></div>
        </div>
        <div class="field"><label for="f-tags">Etiketler</label>
          <input id="f-tags" name="tags" value="${esc((v.tags || []).join(', '))}" placeholder="Ör. !, aile, iş arkadaşı (virgülle ayır)"></div>
        <div class="field"><label for="f-notes">Notlar</label>
          <textarea id="f-notes" name="notes" rows="3">${esc(v.notes)}</textarea></div>
        ${p ? '' : `<label class="check"><input type="checkbox" name="kvkk">
          <span>Kişiye, bilgilerini iletişim amacıyla kaydettiğimi söyledim (KVKK aydınlatma).</span></label>`}
        <p class="hint-box"><i class="ti ti-shield-lock" aria-hidden="true"></i>
          Sağlık bilgisi gibi hassas verileri buraya yazma. Kayıtları yalnızca sen görürsün.</p>
        <p class="error" id="f-error" role="alert"></p>
      </div>
      <footer class="sheet-foot">
        <button type="button" class="btn btn-ghost" data-act="close">Vazgeç</button>
        <button type="submit" class="btn btn-primary">${p ? 'Kaydet' : 'Adayı ekle'}</button>
      </footer>
    </form>`);
}

async function detailDialog(id) {
  const p = state.prospects.find(x => x.id === id);
  if (!p) return;
  const t = TEMPS[p.temperature] || TEMPS.ilik;
  const wa = waNumber(p.phone);
  openDialog(`
    <header class="sheet-head">
      <div style="display:flex;gap:12px;align-items:center">
        <span class="avatar lg ${t.cls}" aria-hidden="true">${esc(initials(p.full_name))}</span>
        <div><h2 id="k-dialog-title" style="margin:0">${esc(p.full_name)}</h2>
          <span class="badge ${t.cls}">${t.label}</span> <span class="badge">${esc(stageLabel(p.stage))}</span></div>
      </div>
      <button type="button" class="icon-btn" data-act="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button>
    </header>
    <div class="sheet-body">
      <div class="quick">
        ${wa ? `<a class="btn btn-ghost" ${waAttrs(wa)}><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp</a>` : ''}
        ${p.phone ? `<a class="btn btn-ghost" href="tel:${esc(p.phone.replace(/\s/g, ''))}"><i class="ti ti-phone" aria-hidden="true"></i> Ara</a>` : ''}
        ${p.instagram ? `<a class="btn btn-ghost" href="https://instagram.com/${esc(p.instagram.replace(/^@/, ''))}" target="_blank" rel="noopener"><i class="ti ti-brand-instagram" aria-hidden="true"></i> Instagram</a>` : ''}
        <a class="btn btn-ghost" href="#/iletisim?aday=${p.id}"><i class="ti ti-message-2" aria-hidden="true"></i> Mesaj yaz</a>
        <button class="btn btn-ghost" data-act="edit" data-id="${p.id}"><i class="ti ti-pencil" aria-hidden="true"></i> Düzenle</button>
      </div>

      <h3>Aşama</h3>
      <div class="chips stage-chips">
        ${STAGES.map(s => `<button class="chip" data-act="stage" data-id="${p.id}" data-to="${s.id}" aria-pressed="${p.stage === s.id}">${s.label}</button>`).join('')}
      </div>

      <form data-form="log" data-id="${p.id}" class="card log-card" novalidate>
        <h3>Temas kaydet</h3>
        <div class="chips">${Object.entries(KINDS).map(([k, l], i) => `
          <label class="chip"><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}>${l}</label>`).join('')}</div>
        <div class="field" style="margin-top:10px"><label for="l-sum">Ne konuştunuz?</label>
          <textarea id="l-sum" name="summary" rows="2" placeholder="Ör. Ürünleri merak etti, cuma sunuma davet ettim"></textarea></div>
        <div class="field"><label>Sonraki takip</label>
          <div class="chips">
            ${[['1', 'Yarın'], ['3', '3 gün'], ['7', '1 hafta'], ['', 'Planlama']].map(([d, l], i) => `
              <label class="chip"><input type="radio" name="next" value="${d}" ${i === 1 ? 'checked' : ''}>${l}</label>`).join('')}
          </div></div>
        <p class="error" id="l-error" role="alert"></p>
        <button class="btn btn-primary" type="submit">Kaydet</button>
      </form>

      <div id="k-kart"></div>

      ${crmSummaryHTML(p.extra?.crm, p.id)}

      <dl class="facts">
        ${fact('Telefon', p.phone)}${fact('Kanal', p.channel)}${fact('Kaynak', p.source)}
        ${fact('Sonraki takip', p.next_follow_up_at && relativeDay(p.next_follow_up_at))}
        ${fact('Son temas', p.last_contact_at && relativeDay(p.last_contact_at))}
        ${fact('Notlar', p.notes)}
      </dl>

      <h3>Geçmiş</h3>
      <ol class="timeline" id="k-timeline"><li class="muted small">Yükleniyor…</li></ol>

      <div class="danger-zone">
        <button class="btn btn-ghost" data-act="delete" data-id="${p.id}"><i class="ti ti-trash" aria-hidden="true"></i> Adayı sil</button>
      </div>
    </div>`);

  mountKart(el.querySelector('#k-kart'), p, {
    onChange: np => { state.prospects = state.prospects.map(x => (x.id === np.id ? np : x)); draw(); }
  });

  const [{ data: logs }, { data: consents }] = await Promise.all([
    supabase.from('interactions').select('*').eq('prospect_id', p.id).order('occurred_at', { ascending: false }).limit(50),
    supabase.from('consents').select('*').eq('prospect_id', p.id).order('recorded_at', { ascending: false })
  ]);
  const tl = el.querySelector('#k-timeline');
  if (!tl) return;
  const items = [
    ...(logs || []).map(l => ({ at: l.occurred_at, html: `<strong>${esc(KINDS[l.kind] || l.kind)}</strong>${l.summary ? ' — ' + esc(l.summary) : ''}` })),
    ...(consents || []).map(c => ({ at: c.recorded_at, html: `<i class="ti ti-shield-check" aria-hidden="true"></i> KVKK aydınlatma kaydedildi` })),
    { at: p.created_at, html: `Listeye eklendi${p.source ? ' · ' + esc(p.source) : ''}` }
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  tl.innerHTML = items.map(i => `<li><span class="when">${esc(new Date(i.at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }))}</span>${i.html}</li>`).join('');
}

async function showCrmMessages(btn, id) {
  const box = el.querySelector('#crm-msgs');
  if (!box) return;
  if (!box.hidden) { box.hidden = true; return; }
  btn.disabled = true;
  box.hidden = false;
  box.innerHTML = '<p class="muted small">Yükleniyor…</p>';
  try {
    box.innerHTML = messagesHTML(await crmMessages(id, 80));
    box.querySelector('.chat')?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  } catch (err) {
    box.innerHTML = `<p class="error">Mesajlar alınamadı: ${esc(err.message)}</p>`;
  } finally { btn.disabled = false; }
}

const fact = (label, value) => (value ? `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : '');

// ====================================================================
// Olaylar
function onClick(e) {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) { state.tab = tabBtn.dataset.tab; history.replaceState(null, '', `#/kazanim?tab=${state.tab}`); draw(); return; }

  const tempBtn = e.target.closest('[data-temp]');
  if (tempBtn) { state.filter.temp = tempBtn.dataset.temp; draw(); return; }
  const tagBtn = e.target.closest('[data-tag]');
  if (tagBtn) { state.filter.tag = tagBtn.dataset.tag; draw(); return; }

  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'new': formDialog(); break;
    case 'close': closeDialog(); break;
    case 'open': detailDialog(id); break;
    case 'log': detailDialog(id).then(() => el.querySelector('#l-sum')?.focus()); break;
    case 'edit': formDialog(state.prospects.find(p => p.id === id)); break;
    case 'stage': case 'advance': changeStage(id, b.dataset.to, b.dataset.act === 'stage'); break;
    case 'delete': confirmDelete(b, id); break;
    case 'del-task': deleteTask(id); break;
    case 'import': runImport(b); break;
    case 'crm-msgs': showCrmMessages(b, id); break;
    case 'import-hide': localStorage.setItem(IMPORT_FLAG, 'hidden'); renderImportBanner(); break;
    case 'lw-step': lwKeep(); state.lw.step = b.dataset.step; draw(); break;
    case 'lw-cat': lwKeep(); state.lw.cat = +b.dataset.i; draw(); break;
    case 'lw-add': lwAdd(b); break;
    case 'lw-skip': lwKeep(); lwNextCat(); break;
    case 'lw-back': lwKeep(); state.lw.cat = Math.max(0, state.lw.cat - 1); draw(); break;
    case 'lw-contacts': lwContacts(); break;
    case 'lw-save20': lwSave20(b); break;
    case 'lw-share': lwShare(b, b.dataset.on === '1'); break;
  }
}

function onChange(e) {
  if (e.target.id === 'k-stage') { state.filter.stage = e.target.value; draw(); }
  if (e.target.dataset.pick20) { lwPick(e.target); return; }
  if (e.target.id === 'lw-bulk-cat') { lwKeep(); return; }
  if (e.target.dataset.task) toggleTask(e.target.dataset.task, e.target.checked);
}

function onInput(e) {
  if (e.target.id === 'lw-names') { lwPreview(); return; }
  if (e.target.id !== 'k-q') return;
  state.filter.q = e.target.value;
  // Arama kutusunu yeniden çizmeden yalnızca listeyi güncelle (odak kaybolmasın)
  const list = filterProspects(state.prospects, state.filter);
  el.querySelector('#k-count').textContent = `${list.length} aday`;
  el.querySelector('#k-list').innerHTML = list.length ? list.map(p => row(p)).join('') : '<p class="muted" style="padding:16px">Bu filtreye uyan aday yok.</p>';
}

async function onSubmit(e) {
  const form = e.target;
  if (!form.dataset.form) return; // kişi kartı formu kendi işini görür
  e.preventDefault();
  const kind = form.dataset.form;
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  try {
    if (kind === 'prospect') await saveProspect(form);
    else if (kind === 'log') await saveLog(form);
    else if (kind === 'task') await addTask(form);
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
}

// ====================================================================
// Kayıt işlemleri
async function saveProspect(form) {
  const err = form.querySelector('#f-error');
  const f = name => form.elements.namedItem(name);
  const full_name = f('full_name').value.trim();
  if (!full_name) { err.textContent = 'Ad soyad zorunlu.'; f('full_name').focus(); return; }
  err.textContent = '';
  const followVal = f('follow').value;
  const payload = {
    full_name,
    phone: f('phone').value.trim() || null,
    instagram: f('instagram').value.trim() || null,
    temperature: form.querySelector('[name="temperature"]:checked')?.value || 'ilik',
    stage: f('stage').value,
    channel: f('channel').value || null,
    source: f('source').value || null,
    occupation: f('occupation').value.trim() || null,
    interests: f('interests').value.trim() || null,
    notes: f('notes').value.trim() || null,
    tags: parseTags(f('tags').value),
    next_follow_up_at: followVal ? new Date(followVal + 'T10:00:00').toISOString() : null
  };

  const id = form.dataset.id;
  let saved;
  if (id) {
    const { data, error } = await supabase.from('prospects').update(payload).eq('id', id).select().single();
    if (error) { err.textContent = trError(error); return; }
    saved = data;
    state.prospects = state.prospects.map(p => (p.id === id ? saved : p));
  } else {
    const { data, error } = await supabase.from('prospects').insert({ ...payload, org_id: ctx.org.id }).select().single();
    if (error) { err.textContent = trError(error); return; }
    saved = data;
    state.prospects.unshift(saved);
    if (f('kvkk')?.checked) {
      await supabase.from('consents').insert({ org_id: ctx.org.id, prospect_id: saved.id, kind: 'kvkk_aydinlatma', granted: true, method: 'sözlü / mesaj' });
    }
  }
  closeDialog();
  draw();
  toast(id ? 'Aday güncellendi.' : `${saved.full_name} listeye eklendi.`);
}

async function saveLog(form) {
  const id = form.dataset.id;
  const err = form.querySelector('#l-error');
  const kind = form.querySelector('[name="kind"]:checked')?.value || 'mesaj';
  const summary = form.elements.namedItem('summary').value.trim();
  const next = form.querySelector('[name="next"]:checked')?.value;
  if (kind === 'not' && !summary) { err.textContent = 'Not için bir şey yaz.'; return; }
  err.textContent = '';

  const { error } = await supabase.from('interactions').insert({ org_id: ctx.org.id, prospect_id: id, kind, summary: summary || null });
  if (error) { err.textContent = trError(error); return; }

  const p = state.prospects.find(x => x.id === id);
  const patch = { next_follow_up_at: next ? addDays(+next).toISOString() : null };
  if (kind !== 'not' && p.stage === 'liste') patch.stage = 'temas';
  if (kind === 'sunum' && ['liste', 'temas', 'davet'].includes(p.stage)) patch.stage = 'sunum';
  const { data, error: e2 } = await supabase.from('prospects').update(patch).eq('id', id).select().single();
  if (e2) { err.textContent = trError(e2); return; }
  state.prospects = state.prospects.map(x => (x.id === id ? data : x));
  draw();
  await detailDialog(id);
  toast(next ? `Kaydedildi. Takip: ${relativeDay(data.next_follow_up_at)}.` : 'Temas kaydedildi.');
}

async function changeStage(id, to, reopen) {
  const { data, error } = await supabase.from('prospects').update({ stage: to }).eq('id', id).select().single();
  if (error) { toast(trError(error)); return; }
  state.prospects = state.prospects.map(p => (p.id === id ? data : p));
  draw();
  if (reopen) await detailDialog(id);
  toast(`${data.full_name} → ${stageLabel(to)}${to === 'is_ortagi' ? ' 🎉' : ''}`);
}

function confirmDelete(btn, id) {
  if (btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.classList.add('btn-danger');
    btn.innerHTML = '<i class="ti ti-alert-triangle" aria-hidden="true"></i> Emin misin? Tekrar dokun';
    return;
  }
  supabase.from('prospects').update({ deleted_at: new Date().toISOString() }).eq('id', id).then(({ error }) => {
    if (error) { toast(trError(error)); return; }
    state.prospects = state.prospects.filter(p => p.id !== id);
    closeDialog(); draw(); toast('Aday silindi.');
  });
}

// ---------- Görevler ----------
async function addTask(form) {
  const input = form.elements.namedItem('title');
  const err = el.querySelector('#task-error');
  const title = input.value.trim();
  if (!title) { err.textContent = 'Görev için bir şey yaz.'; input.focus(); return; }
  err.textContent = '';
  const { data, error } = await supabase.from('tasks').insert({ org_id: ctx.org.id, title, due_date: todayISO() }).select().single();
  if (error) { err.textContent = trError(error); return; }
  state.tasks.push(data);
  draw();
  el.querySelector('[data-form="task"] input')?.focus();
}

async function toggleTask(id, done) {
  const { data, error } = await supabase.from('tasks').update({ done_at: done ? new Date().toISOString() : null }).eq('id', id).select().single();
  if (error) { toast(trError(error)); return; }
  state.tasks = state.tasks.map(t => (t.id === id ? data : t));
  draw();
  if (done && state.tasks.every(t => t.done_at)) toast('Bugünün tüm görevleri tamam. Küçük ama istikrarlı adımlar!');
}

async function deleteTask(id) {
  const { error } = await supabase.from('tasks').delete().eq('id', id);
  if (error) { toast(trError(error)); return; }
  state.tasks = state.tasks.filter(t => t.id !== id);
  draw();
}

// ====================================================================
// Eski NM Asistanı'ndan içe aktarma (aynı sitede, aynı tarayıcıda kayıtlı veriler)
function renderImportBanner() {
  const box = el.querySelector('#k-import');
  if (!box) return;
  const legacy = readLegacy(localStorage);
  const imported = new Set(state.prospects.map(p => p.legacy_id).filter(Boolean));
  const pending = legacy.filter(p => !imported.has(String(p.id ?? `${p.isim}-${p.tarih}`)));
  if (!pending.length || localStorage.getItem(IMPORT_FLAG) === 'hidden') { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card import-card">
    <i class="ti ti-database-import" aria-hidden="true"></i>
    <div><strong>Eski NM Asistanı'nda ${pending.length} aday bulundu.</strong>
      <p class="small muted">Tek tuşla buraya taşıyabilirsin. Sağlık ve gelir bilgileri KVKK gereği taşınmaz, eski uygulamada kalır.</p></div>
    <div class="import-actions">
      <button class="btn btn-gold" data-act="import">İçe aktar</button>
      <button class="btn btn-ghost" data-act="import-hide">Şimdi değil</button>
    </div></div>`;
}

async function runImport(btn) {
  btn.disabled = true;
  btn.textContent = 'Aktarılıyor…';
  const imported = new Set(state.prospects.map(p => p.legacy_id).filter(Boolean));
  const rows = readLegacy(localStorage).map(p => mapLegacy(p, ctx.org.id)).filter(r => !imported.has(r.legacy_id));
  // Aynı eski id iki kez varsa birini al
  const unique = [...new Map(rows.map(r => [r.legacy_id, r])).values()];
  let done = 0;
  for (let i = 0; i < unique.length; i += 200) {
    // defaultToNull:false → bir satırda olmayan alan için veritabanı varsayılanı kullanılır
    const { data, error } = await supabase.from('prospects').insert(unique.slice(i, i + 200), { defaultToNull: false }).select();
    if (error) { toast(trError(error)); btn.disabled = false; btn.textContent = 'Tekrar dene'; return; }
    state.prospects.unshift(...data);
    done += data.length;
  }
  localStorage.setItem(IMPORT_FLAG, 'done');
  renderImportBanner();
  draw();
  toast(`${done} aday içe aktarıldı.`);
}

// ====================================================================
// Liste çalışması: hafıza turu → toplu ekleme → İlk 20 → sponsorla paylaş (isteğe bağlı)
const LW_STEPS = [
  { id: 'tur', label: 'Hafıza turu', icon: 'ti-bulb' },
  { id: 'toplu', label: 'Toplu ekle', icon: 'ti-clipboard-list' },
  { id: 'ilk20', label: 'İlk 20', icon: 'ti-star' },
  { id: 'paylas', label: 'Sponsorla paylaş', icon: 'ti-share' }
];
const canPickContacts = () => 'contacts' in navigator && 'select' in (navigator.contacts || {});
const catCount = id => state.prospects.filter(p => (p.extra?.liste || '') === id).length;

function viewListWork() {
  const lw = state.lw, total = state.prospects.length, goal = nextGoal(total);
  const pct = goal ? Math.round((total / goal) * 100) : 100;
  return `<section class="card lw-head">
      <div class="lw-count"><strong>${total}</strong><span>kişi listende</span></div>
      <div class="lw-goal">
        <div class="meter lg"><span style="width:${pct}%" class="${goal ? '' : 'done'}"></span></div>
        <p class="small muted">${goal ? `Sıradaki hedef <b>${goal}</b> kişi (${goal - total} kaldı). Basamaklar: ${LIST_GOALS.join(' → ')}.` : '100 kişiyi geçtin; şimdi İlk 20 ile temasa başla.'}
          Kimin ilgileneceğine sen karar verme; sadece yaz.</p>
      </div>
    </section>
    <div class="seg lw-steps" role="tablist" aria-label="Liste çalışması adımları">${LW_STEPS.map((x, i) =>
      `<button role="tab" data-act="lw-step" data-step="${x.id}" aria-selected="${lw.step === x.id}"><i class="ti ${x.icon}" aria-hidden="true"></i> ${i + 1}. ${x.label}</button>`).join('')}</div>
    ${{ tur: lwTour, toplu: lwBulk, ilk20: lw20, paylas: lwShareView }[lw.step]()}`;
}

function lwTour() {
  const lw = state.lw, c = LIST_CATEGORIES[lw.cat], last = lw.cat === LIST_CATEGORIES.length - 1;
  return `<section class="card lw-cat">
    <header class="lw-cat-head"><i class="ti ${c.icon}" aria-hidden="true"></i>
      <div><h2>${esc(c.label)}</h2><p class="small muted">Kategori ${lw.cat + 1}/${LIST_CATEGORIES.length} · bu kategoride ${catCount(c.id)} kişi</p></div></header>
    <p class="small">Şunları düşün:</p>
    <ul class="lw-prompts">${c.prompts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="field"><label for="lw-names">Aklına gelenler: her satıra bir kişi, istersen yanına telefonu</label>
      <textarea id="lw-names" rows="6" placeholder="Ayşe Yılmaz&#10;Mehmet Demir, 0532 123 45 67">${esc(lw.draft[c.id] || '')}</textarea>
      <p class="small muted" id="lw-preview" aria-live="polite"></p></div>
    <div class="quick lw-actions">
      ${canPickContacts() ? '<button type="button" class="btn btn-ghost" data-act="lw-contacts"><i class="ti ti-address-book" aria-hidden="true"></i> Rehberden seç</button>' : ''}
      ${lw.cat > 0 ? '<button type="button" class="btn btn-ghost" data-act="lw-back">Geri</button>' : ''}
      <button type="button" class="btn btn-ghost" data-act="lw-skip">${last ? 'Turu bitir' : 'Atla'}</button>
      <button type="button" class="btn btn-gold" data-act="lw-add" data-cat="${c.id}"><i class="ti ti-plus" aria-hidden="true"></i> ${last ? 'Ekle ve bitir' : 'Ekle ve devam et'}</button>
    </div>
    <p class="error" id="lw-error" role="alert"></p>
  </section>
  <nav class="chips lw-cats" aria-label="Kategoriler">${LIST_CATEGORIES.map((x, i) =>
    `<button type="button" class="chip" data-act="lw-cat" data-i="${i}" aria-pressed="${i === lw.cat}">${esc(x.label)} <span class="small">${catCount(x.id) || ''}</span></button>`).join('')}</nav>`;
}

function lwBulk() {
  const lw = state.lw;
  return `<section class="card">
    <h2><i class="ti ti-clipboard-list" aria-hidden="true"></i> Toplu ekle</h2>
    <p class="small muted">Not defterindeki, Excel'deki ya da WhatsApp'taki listeni yapıştır. Her satır bir kişi; telefon varsa aynı satıra yaz. Listende olanlar tekrar eklenmez.</p>
    <div class="field"><label for="lw-names">Kişiler</label>
      <textarea id="lw-names" rows="10" placeholder="Ayşe Yılmaz&#10;Mehmet Demir, 0532 123 45 67&#10;Ali Kaya - 0555 123 45 67">${esc(lw.draft._bulk || '')}</textarea>
      <p class="small muted" id="lw-preview" aria-live="polite"></p></div>
    <div class="field"><label for="lw-bulk-cat">Kategori (isteğe bağlı)</label>
      <select id="lw-bulk-cat"><option value="">Kategorisiz</option>${LIST_CATEGORIES.map(c => `<option value="${c.id}" ${lw.draft._bulkCat === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>
    <div class="quick">
      ${canPickContacts() ? '<button type="button" class="btn btn-ghost" data-act="lw-contacts"><i class="ti ti-address-book" aria-hidden="true"></i> Rehberden seç</button>' : ''}
      <button type="button" class="btn btn-gold" data-act="lw-add" data-cat=""><i class="ti ti-plus" aria-hidden="true"></i> Listeye ekle</button></div>
    <p class="error" id="lw-error" role="alert"></p>
  </section>`;
}

// İlk 20: en çok güvendiğin, en kolay ulaşacağın kişiler. Seçim kaydedilene kadar ekranda tutulur.
function lw20() {
  const lw = state.lw;
  const pool = state.prospects.filter(p => ACTIVE_STAGES.includes(p.stage));
  if (!lw.pick) lw.pick = new Set(pool.filter(p => (p.tags || []).includes('ilk20')).map(p => p.id));
  const order = { sicak: 0, ilik: 1, soguk: 2 };
  const list = [...pool].sort((a, b) => Number(lw.pick.has(b.id)) - Number(lw.pick.has(a.id)) || (order[a.temperature] ?? 1) - (order[b.temperature] ?? 1));
  const n = lw.pick.size;
  if (!pool.length) return `<div class="card empty"><i class="ti ti-star" aria-hidden="true"></i><h2>Önce listeni oluştur</h2>
    <p class="muted">Hafıza turuyla en az 20 kişi ekle, sonra buradan ilk temas kuracağın 20 kişiyi seç.</p>
    <button class="btn btn-gold" data-act="lw-step" data-step="tur">Hafıza turuna başla</button></div>`;
  return `<section class="card">
    <h2><i class="ti ti-star" aria-hidden="true"></i> İlk 20</h2>
    <p class="small muted">En çok güvendiğin ve en kolay ulaşacağın kişileri seç. Kaydedince günde 5 kişi olacak şekilde <b>Bugün</b> listene dağıtılır; her temas birebir ve kişisel olur.</p>
    <p class="lw-counter"><b id="lw-n">${n}</b>/20 seçildi</p>
    <ul class="lw-pick">${list.map(p => {
      const t = TEMPS[p.temperature] || TEMPS.ilik, on = lw.pick.has(p.id);
      return `<li><label><input type="checkbox" data-pick20="${p.id}" ${on ? 'checked' : ''} ${!on && n >= 20 ? 'disabled' : ''}>
        <span class="p-name">${esc(p.full_name)}</span>
        <span class="badge ${t.cls}">${t.label}</span>${p.extra?.liste ? `<span class="small muted">${esc(categoryLabel(p.extra.liste))}</span>` : ''}</label></li>`;
    }).join('')}</ul>
    <div class="quick"><button type="button" class="btn btn-gold" data-act="lw-save20"><i class="ti ti-check" aria-hidden="true"></i> İlk 20'yi kaydet</button></div>
  </section>`;
}

function lwShareView() {
  const lw = state.lw;
  if (lw.share === undefined) { lwLoadShare(); return '<div class="card"><p class="muted">Yükleniyor…</p></div>'; }
  const owner = ctx.membership?.role === 'owner' && !ctx.membership?.sponsor_user_id;
  const on = !!lw.share?.enabled;
  return `<section class="card">
    <h2><i class="ti ti-share" aria-hidden="true"></i> Sponsorla paylaş</h2>
    <p>Liste çalışmasını sponsorunla birlikte yapmak istersen listeni ona açabilirsin. Sponsorun ve <b>${esc(ctx.org.name)}</b> liderleri yalnızca şunları görür:</p>
    <ul class="lw-prompts"><li>İsim, sıcaklık ve aşama</li><li>Kategori ve "İlk 20" işareti</li></ul>
    <p class="small muted">Telefon numaraları, notlar, görüşme kayıtları ve etiketlerin <b>paylaşılmaz</b>. İstediğin an kapatabilirsin.</p>
    ${owner ? '<p class="small muted">Bu ekibin sahibisin; paylaşım, ekibe sonradan katılan üyelerin sponsorlarıyla çalışması içindir.</p>' : ''}
    <div class="check-box ${on ? 'ok' : ''}"><i class="ti ti-${on ? 'eye' : 'eye-off'}" aria-hidden="true"></i> ${on ? 'Listen şu an sponsorunla paylaşılıyor.' : 'Listen şu an sadece sende.'}</div>
    <div class="quick"><button type="button" class="btn ${on ? 'btn-ghost' : 'btn-gold'}" data-act="lw-share" data-on="${on ? '0' : '1'}">${on ? 'Paylaşımı kapat' : 'Listemi sponsorumla paylaş'}</button></div>
  </section>`;
}

function lwKeep() {
  const ta = el.querySelector('#lw-names');
  if (!ta) return;
  const lw = state.lw;
  if (lw.step === 'tur') lw.draft[LIST_CATEGORIES[lw.cat].id] = ta.value;
  else { lw.draft._bulk = ta.value; lw.draft._bulkCat = el.querySelector('#lw-bulk-cat')?.value || ''; }
}
function lwNextCat() {
  const lw = state.lw;
  if (lw.cat < LIST_CATEGORIES.length - 1) lw.cat++;
  else { lw.step = 'ilk20'; lw.pick = null; toast('Hafıza turu bitti. Şimdi ilk temas kuracağın 20 kişiyi seç.'); }
  draw();
}
function lwPreview() {
  const ta = el.querySelector('#lw-names'), out = el.querySelector('#lw-preview');
  if (!ta || !out) return;
  const rows = parseBulk(ta.value);
  if (!rows.length) { out.textContent = ''; return; }
  const { fresh, dupes } = splitNew(rows, state.prospects);
  out.textContent = `${fresh.length} kişi eklenecek${dupes.length ? ` · ${dupes.length} kişi zaten listende ya da tekrar` : ''}`;
}

async function lwContacts() {
  try {
    const picked = await navigator.contacts.select(['name', 'tel'], { multiple: true });
    const text = contactsToText(picked);
    if (!text) return;
    const ta = el.querySelector('#lw-names');
    ta.value = [ta.value.trim(), text].filter(Boolean).join('\n');
    lwKeep(); lwPreview();
    toast(`${picked.length} kişi seçildi; kontrol edip "Ekle"ye dokun.`);
  } catch { /* kullanıcı vazgeçti */ }
}

async function lwAdd(btn) {
  const ta = el.querySelector('#lw-names'), err = el.querySelector('#lw-error');
  const lw = state.lw, inTour = lw.step === 'tur';
  const cat = inTour ? btn.dataset.cat : (el.querySelector('#lw-bulk-cat')?.value || '');
  const { fresh, dupes } = splitNew(parseBulk(ta.value), state.prospects);
  if (!fresh.length) {
    if (inTour && !ta.value.trim()) { lwKeep(); lwNextCat(); return; }
    err.textContent = dupes.length ? 'Yazdığın kişilerin hepsi zaten listende.' : 'Her satıra bir isim yaz.';
    return;
  }
  btn.disabled = true;
  const rows = fresh.map(r => ({ org_id: ctx.org.id, full_name: r.full_name, phone: r.phone, source: 'Sıcak liste',
    stage: 'liste', temperature: 'ilik', ...(cat ? { extra: { liste: cat } } : {}) }));
  const { data, error } = await supabase.from('prospects').insert(rows).select();
  btn.disabled = false;
  if (error) { err.textContent = trError(error); return; }
  state.prospects = [...data, ...state.prospects];
  if (inTour) delete lw.draft[cat]; else { lw.draft._bulk = ''; }
  toast(`${data.length} kişi listene eklendi${dupes.length ? ` (${dupes.length} tekrar atlandı)` : ''}. Toplam ${state.prospects.length}.`);
  lwAcademy();
  if (inTour) lwNextCat(); else draw();
}

// Akademi "İlk 14 gün": 20 ve 50 kişiye ulaşınca ilgili adımlar kendiliğinden işaretlenir
async function lwAcademy() {
  const n = state.prospects.length, ids = [n >= 20 && 'g04', n >= 50 && 'g07'].filter(Boolean);
  if (ids.length) await supabase.from('academy_progress').upsert(ids.map(item_id => ({ user_id: ctx.user.id, item_id, kind: 'gorev' })), { onConflict: 'user_id,item_id', ignoreDuplicates: true });
}

function lwPick(box) {
  const pick = state.lw.pick, id = box.dataset.pick20;
  if (box.checked) { if (pick.size >= 20) { box.checked = false; return; } pick.add(id); } else pick.delete(id);
  el.querySelector('#lw-n').textContent = pick.size;
  el.querySelectorAll('[data-pick20]').forEach(x => { if (!x.checked) x.disabled = pick.size >= 20; });
}

async function lwSave20(btn) {
  const pick = state.lw.pick;
  const changes = [];
  const newly = [];
  for (const p of state.prospects) {
    const has = (p.tags || []).includes('ilk20'), want = pick.has(p.id);
    if (has === want) continue;
    const tags = want ? [...(p.tags || []), 'ilk20'] : (p.tags || []).filter(t => t !== 'ilk20');
    changes.push({ id: p.id, tags });
    if (want && !p.next_follow_up_at) newly.push(p.id);
  }
  if (!changes.length) { toast('Değişiklik yok.'); return; }
  btn.disabled = true;
  const when = spreadFollowUps(newly);
  const results = await Promise.all(changes.map(c =>
    supabase.from('prospects').update({ tags: c.tags, ...(when[c.id] ? { next_follow_up_at: when[c.id] } : {}) }).eq('id', c.id).select().single()));
  btn.disabled = false;
  const failed = results.filter(r => r.error);
  results.filter(r => r.data).forEach(r => { state.prospects = state.prospects.map(p => (p.id === r.data.id ? r.data : p)); });
  if (failed.length) { toast(trError(failed[0].error)); return; }
  const days = Math.ceil(newly.length / 5);
  toast(newly.length ? `İlk 20 kaydedildi. ${newly.length} kişi önümüzdeki ${days} güne dağıtıldı; Bugün sekmesinde göreceksin.` : 'İlk 20 güncellendi.');
  draw();
}

async function lwLoadShare() {
  const { data } = await supabase.from('list_shares').select('*').eq('org_id', ctx.org.id).maybeSingle();
  state.lw.share = data || null;
  if (state.tab === 'liste' && state.lw.step === 'paylas') draw();
}
async function lwShare(btn, on) {
  btn.disabled = true;
  const { data, error } = await supabase.from('list_shares')
    .upsert({ user_id: ctx.user.id, org_id: ctx.org.id, enabled: on, updated_at: new Date().toISOString() }).select().single();
  btn.disabled = false;
  if (error) { toast(trError(error)); return; }
  state.lw.share = data;
  toast(on ? 'Listen sponsorunla paylaşıldı (telefon ve notlar hariç).' : 'Paylaşım kapatıldı; listen artık sadece sende.');
  draw();
}
