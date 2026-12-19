// İletişim birimi: mesaj oluştur, şablon kütüphanesi, itiraz rehberi
import { openWa } from '../wa.js';
import { supabase, fetchAll } from '../supabase.js';
import { esc, toast, trError } from '../ui.js';
import { PURPOSES, purposeLabel, SYSTEM_TEMPLATES, OBJECTIONS } from '../iletisim/content.js';
import { checkMessage, checkForScenario, autoFix, fillTemplate } from '../iletisim/uyum.js';
import { crmMessages, crmSync, crmStatus, crmDesk, crmOutbox, crmQrAdd, resultText, transcript, lastIncoming, awaitingReply, recentWriters, messagesHTML } from '../crm/client.js';
import { buildQueue, reportRows, eventFacts, eventMismatch, eventDate, eventTime, eventPlace, dayClose, OUTBOX_LABEL } from '../iletisim/masa.js';
import { SCENARIOS as MSG_SC, HITAP, SENDERS, STOP_FOLLOWUP, LIMITS, BRAND_RULES, buildReplyPrompt, rewritePrompt, isExcluded, isCold, windowState, last4, checkLimits, hitapRule } from '../iletisim/strateji.js';
import { CHANNELS, waNumber, addDays, stageLabel } from '../kazanim/model.js';
import { pickerHTML, bindPicker } from '../ui/picker.js';
import { SCENARIOS, MAX_TURNS, systemPrompt, feedbackPrompt, apiMessages } from '../iletisim/pratik.js';
import { aiChat, aiAvailable, extractJSON, ensureShareConsent, prospectBrief, getApiKey, AI_KEY } from '../ai/client.js';
import { TEMPS, relativeDay } from '../kazanim/model.js';
import { FREQS, NEXT_OPTIONS, RETRY_DAYS, NO_ANSWER_NOTE, normalizeSettings, normalizeCal, projectDays, tagColor, tagCatalog, visibleTags, toggleTag, renameTag, cleanTag, SYSTEM_TAGS, HIDDEN_TAGS, TAG_COLORS, MAX_TAGS, freqOf, freqLabel, todayList, nextDays, lateLabel, telHref, dayStr, addDayStr } from '../iletisim/arama.js';

const TABS = [
  { id: 'bugun', label: 'Bugün', icon: 'ti-sun' },
  // Aramalar sekmesi kaldırıldı (v3.35): günlük aramalar Arama Takip uygulamasından yapılır
  { id: 'cevap', label: 'Masa', icon: 'ti-sparkles' },
  { id: 'yaz', label: 'Mesaj yaz', icon: 'ti-pencil' },
  { id: 'sablon', label: 'Şablonlar', icon: 'ti-template' },
  { id: 'itiraz', label: 'İtiraz rehberi', icon: 'ti-shield-question' },
  { id: 'pratik', label: 'Pratik', icon: 'ti-messages' }
];
export { AI_KEY, getApiKey };

let el, ctx;
let state = { tab: 'bugun', desk: { status: 'idle', data: null, queue: [], error: '', at: 0, linked: null }, queuePos: -1, prospects: [], mine: [], purpose: '', prospectId: '', text: '', filterPurpose: '', ai: false, reply: { goal: 'auto', hitap: 'siz', sender: 'kisisel', warmOk: false, input: '', conv: null, result: null, approve: null, busy: false, error: '' }, arama: { status: 'idle', error: '', day: '', calls: [], noAnswer: [], tag: '', cal: { status: '', at: 0, error: '', days: 0 } } };

export async function renderIletisim(target, context) {
  el = target; ctx = context;
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  if (TABS.some(t => t.id === params.get('tab'))) state.tab = params.get('tab');
  if (params.get('aday')) { state.prospectId = params.get('aday'); state.tab = 'yaz'; }

  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">Aday ve büyüme</div><h1>İletişim</h1>
        <p class="muted">Ne diyeceğim? Şablonlar, itiraz rehberi ve uyum kontrolü.</p></div>
    </div>
    <div class="seg" role="tablist" aria-label="İletişim sekmeleri">
      ${TABS.map(t => `<button role="tab" data-tab="${t.id}" aria-selected="${t.id === state.tab}">
        <i class="ti ${t.icon}" aria-hidden="true"></i>${t.label}</button>`).join('')}
    </div>
    <div id="i-body"><div class="card empty"><p class="muted">Yükleniyor…</p></div></div>
    <dialog id="i-dialog" class="sheet" aria-labelledby="i-dialog-title"></dialog>`;

  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('submit', onSubmit);

  const [, s] = await Promise.all([
    loadProspects(),
    supabase.from('scripts').select('*').order('created_at', { ascending: false })
  ]);
  if (s.error) throw s.error;
  state.mine = s.data;
  state.ai = await aiAvailable();
  // Başka sayfadan gönderilen taslak (Koç / Liste çalışması)
  try {
    const draft = JSON.parse(sessionStorage.getItem('nmd_draft') || 'null');
    if (draft) { sessionStorage.removeItem('nmd_draft'); state.tab = 'yaz'; state.text = draft.text || ''; if (draft.prospectId) state.prospectId = draft.prospectId; }
  } catch { /* yok */ }
  draw();
  if (state.tab === 'cevap') loadConv();
  if (state.tab === 'arama') loadCallsToday();
  // Masa verisi (rapor + kuyruk + etkinlik + hazır cevap): Bugün açılınca ya da 3 dakikadan eskiyse
  loadDesk();
}

async function loadDesk(force = false) {
  const d = state.desk;
  if (d.status === 'loading') return;
  if (!force && d.data && Date.now() - d.at < 3 * 60e3) return;
  if (d.linked === null) d.linked = !!(await crmStatus()).linked;
  if (!d.linked) { d.status = 'off'; if (state.tab === 'bugun') draw(); return; }
  d.status = 'loading'; d.error = '';
  if (state.tab === 'bugun') draw();
  try {
    const res = await crmDesk();
    d.data = res.desk; d.at = Date.now(); d.status = 'ok';
    if (res.sync?.yeni) toast(`WhatsApp: ${res.sync.yeni} yeni kişi listeye eklendi.`);
    await loadProspects();
    d.queue = buildQueue({ convs: d.data.convs, prospects: state.prospects, events: d.data.etkinlikler });
  } catch (err) { d.status = 'error'; d.error = err.message; }
  if (!el?.isConnected) return;
  // Masa'da çalışırken formu bozma; sadece sıra başlığını güncelle
  if (state.tab === 'cevap') { const qh = el.querySelector('#q-head'); if (qh) qh.outerHTML = queueHeadHTML(); }
  else if (state.tab === 'bugun' || state.tab === 'sablon') draw();
}

const deskEvents = () => state.desk.data?.etkinlikler || [];

async function loadProspects() {
  const p = await fetchAll(() => supabase.from('prospects').select('id, full_name, phone, instagram, stage, temperature, tags, occupation, interests, notes, next_follow_up_at, last_contact_at, created_at, extra').is('deleted_at', null).order('full_name'));
  if (p.error) throw p.error;
  // Çalışma dışı gruplar ("!") iletişim kapsamı dışında
  state.prospects = p.data.filter(x => !isExcluded(x));
}

// Seçili kişinin WhatsApp (CRM) konuşmasını getir — yalnızca ekranda ve AI isteminde kullanılır, kaydedilmez
async function loadConv() {
  const p = currentProspect();
  const r = state.reply;
  if (!p || !p.extra?.crm?.id) { r.conv = null; return; }
  if (r.conv?.pid === p.id && r.conv.status !== 'error') return;
  r.conv = { pid: p.id, status: 'loading', msgs: [] };
  refreshRecipient();
  try {
    const msgs = await crmMessages(p.id, 40);
    if (state.prospectId !== p.id) return;
    r.conv = { pid: p.id, status: 'ok', msgs };
  } catch (err) {
    if (state.prospectId !== p.id) return;
    r.conv = { pid: p.id, status: 'error', msgs: [], error: err.message };
  }
  refreshRecipient();
}

function refreshRecipient() {
  const box = el?.querySelector('#r-recipient');
  if (box) box.innerHTML = recipientHTML(currentProspect(), state.reply);
  const lbl = el?.querySelector('label[for="r-input"]');
  if (lbl) lbl.textContent = convReady() ? 'Ek not (isteğe bağlı) — durumu ya da amacını yaz' : 'Kişinin son mesajını yapıştır ya da durumu anlat *';
}

const convReady = () => {
  const c = state.reply.conv;
  return !!(c && c.pid === state.prospectId && c.status === 'ok' && c.msgs.some(m => m.direction === 'gelen'));
};

function selectReplyProspect(id) {
  state.prospectId = id || ''; state.reply.warmOk = false; state.reply.conv = null;
  state.reply.result = null; state.reply.approve = null;
  draw(); loadConv();
}

// Sistem şablonları + kendi/ekip şablonları tek listede
function allTemplates() {
  const own = state.mine.map(t => ({ id: t.id, purpose: t.purpose, channel: t.channel, title: t.title, body: t.body,
    own: t.owner_id === ctx.user.id, shared: t.is_shared }));
  return [...own, ...SYSTEM_TEMPLATES];
}
const myName = () => firstName(ctx.profile?.full_name);
// İsim başındaki !, *, nokta gibi işaretleri at, ilk kelimeyi al
export const firstName = n => String(n || '').replace(/^[^\p{L}\d]+/u, '').trim().split(/\s+/)[0] || '';
const currentProspect = () => state.prospects.find(p => p.id === state.prospectId) || null;

function draw() {
  el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === state.tab));
  const body = el.querySelector('#i-body');
  body.innerHTML = state.tab === 'bugun' ? viewToday() : state.tab === 'arama' ? viewCalls() : state.tab === 'yaz' ? viewCompose() : state.tab === 'sablon' ? viewLibrary() : state.tab === 'pratik' ? viewPractice() : state.tab === 'cevap' ? viewReply() : viewObjections();
  if (state.tab === 'yaz') { renderCheck(); bindPicker(el, { id: 'i-pick', prospects: state.prospects, onSelect: selectProspect }); }
  if (state.tab === 'cevap') bindPicker(el, { id: 'r-pick', prospects: state.prospects, onSelect: p => {
    state.prospectId = p ? p.id : ''; state.reply.warmOk = false; state.reply.conv = null;
    refreshRecipient(); loadConv();
  } });
}

// ====================================================================
// Mesaj yaz
function viewCompose() {
  const p = currentProspect();
  const list = allTemplates().filter(t => !state.purpose || t.purpose === state.purpose).slice(0, 12);
  const hasKey = state.ai;
  return `
  <div class="compose">
    <section class="card">
      <h2><i class="ti ti-user" aria-hidden="true"></i> Kime?</h2>
      <div class="field" style="margin-bottom:6px">
        ${pickerHTML({ id: 'i-pick', label: 'Aday seç (isteğe bağlı)', prospects: state.prospects, selectedId: state.prospectId })}
      </div>
      ${p ? `<p class="small muted">${[p.occupation, p.interests].filter(Boolean).map(esc).join(' · ') || 'Ek bilgi yok'}</p>` : ''}

      <h2 style="margin-top:16px"><i class="ti ti-template" aria-hidden="true"></i> Şablon seç</h2>
      <div class="chips" role="group" aria-label="Amaç">
        <button class="chip" data-purpose="" aria-pressed="${!state.purpose}">Hepsi</button>
        ${PURPOSES.filter(x => x.id !== 'itiraz').map(x => `<button class="chip" data-purpose="${x.id}" aria-pressed="${state.purpose === x.id}">${x.label}</button>`).join('')}
      </div>
      <div class="tpl-list">
        ${list.map(t => `<button class="tpl" data-use="${t.id}">
          <span class="tpl-title">${esc(t.title)}</span>
          <span class="tpl-meta">${esc(purposeLabel(t.purpose))}${t.channel ? ' · ' + esc(t.channel) : ''}${t.own ? ' · <b>benim</b>' : ''}</span>
          <span class="tpl-body">${esc(fillTemplate(t.body, { isim: firstName(p?.full_name), ben: myName() }))}</span>
        </button>`).join('') || '<p class="muted small">Bu amaçta şablon yok.</p>'}
      </div>
    </section>

    <section class="card compose-editor">
      <h2><i class="ti ti-message" aria-hidden="true"></i> Mesaj</h2>
      <div class="field">
        <label for="i-text" class="sr-only">Mesaj metni</label>
        <textarea id="i-text" rows="7" placeholder="Bir şablon seç ya da kendin yaz…">${esc(state.text)}</textarea>
      </div>
      <div id="i-check" aria-live="polite"></div>
      <div class="quick">
        <button class="btn btn-ghost" data-act="copy"><i class="ti ti-copy" aria-hidden="true"></i> Kopyala</button>
        <button class="btn btn-ghost" data-act="wa"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp'ta aç</button>
        ${hasKey ? `<button class="btn btn-ghost" data-act="ai"><i class="ti ti-sparkles" aria-hidden="true"></i> AI ile kişiselleştir</button>` : ''}
        ${p ? `<button class="btn btn-primary" data-act="log"><i class="ti ti-check" aria-hidden="true"></i> Gönderdim, kaydet</button>` : ''}
      </div>
      ${hasKey ? '' : `<p class="small muted" style="margin-top:10px">AI özellikleri için <a href="#/ayarlar">Ayarlar → AI asistan</a> bölümüne bak.</p>`}
      <p class="hint-box" style="margin-top:12px"><i class="ti ti-bulb" aria-hidden="true"></i>
        Mesajda her şeyi anlatma. Amaç merak uyandırıp görüşmeye davet etmek; detaylar canlı görüşmede.</p>
    </section>
  </div>`;
}

function renderCheck() {
  const box = el.querySelector('#i-check');
  if (!box) return;
  const text = state.text.trim();
  if (!text) { box.innerHTML = ''; return; }
  const findings = checkMessage(text);
  const words = text.split(/\s+/).length;
  const long = words > 70;
  box.innerHTML = findings.length || long ? `
    <div class="check-box warn">
      ${findings.map(f => `<p><strong><i class="ti ti-alert-triangle" aria-hidden="true"></i> ${esc(f.cat)}:</strong>
        "${f.hits.map(esc).join('", "')}" — ${esc(f.tip)}</p>`).join('')}
      ${long ? `<p><strong><i class="ti ti-text-size" aria-hidden="true"></i> Uzun mesaj (${words} kelime):</strong> Bilgi yüklemesi görüşme davetini zayıflatır. 2-3 cümlede kal.</p>` : ''}
    </div>` : `<div class="check-box ok"><i class="ti ti-shield-check" aria-hidden="true"></i> Uyum kontrolü: sorun görünmüyor · ${words} kelime</div>`;
}

// ====================================================================
// Şablon kütüphanesi
function viewLibrary() {
  const list = allTemplates().filter(t => !state.filterPurpose || t.purpose === state.filterPurpose);
  return `
    <div class="toolbar">
      <div class="chips" role="group" aria-label="Amaç filtresi">
        <button class="chip" data-fpurpose="" aria-pressed="${!state.filterPurpose}">Hepsi</button>
        ${PURPOSES.map(x => `<button class="chip" data-fpurpose="${x.id}" aria-pressed="${state.filterPurpose === x.id}">${x.label}</button>`).join('')}
      </div>
      <button class="btn btn-gold" data-act="new-tpl" style="margin-left:auto"><i class="ti ti-plus" aria-hidden="true"></i> Kendi şablonum</button>
    </div>
    ${qrSectionHTML()}
    <div class="grid lib-grid">
      ${list.map(t => `<article class="card tpl-card">
        <header><h3>${esc(t.title)}</h3>
          <span class="badge ${t.own ? 'gold' : ''}">${t.own ? (t.shared ? 'Benim · ekiple paylaşılan' : 'Benim') : (t.shared ? 'Ekip' : 'Sistem')}</span></header>
        <p class="small muted">${esc(purposeLabel(t.purpose))}${t.channel ? ' · ' + esc(t.channel) : ''}</p>
        <p class="tpl-text">${esc(t.body)}</p>
        <footer>
          <button class="btn btn-ghost" data-use="${t.id}"><i class="ti ti-send" aria-hidden="true"></i> Kullan</button>
          ${t.own ? `<button class="icon-btn" data-act="edit-tpl" data-id="${t.id}" aria-label="Düzenle"><i class="ti ti-pencil" aria-hidden="true"></i></button>
            <button class="icon-btn" data-act="del-tpl" data-id="${t.id}" aria-label="Sil"><i class="ti ti-trash" aria-hidden="true"></i></button>` : ''}
        </footer>
      </article>`).join('')}
    </div>`;
}

// CRM (WhatsApp bot paneli) hazır cevapları
function qrSectionHTML() {
  const qr = state.desk.data?.quick_replies || [];
  if (!qr.length) return '';
  return `<section class="card qr-sec"><h2><i class="ti ti-bookmark" aria-hidden="true"></i> CRM hazır cevapları <span class="badge">${qr.length}</span></h2>
    <div class="grid lib-grid">${qr.map((q, i) => {
      const f = checkMessage(q.body);
      return `<article class="tpl-card card-inset"><header><h3>${esc(q.title)}</h3>${f.length ? '<span class="badge warn">Marka filtresi</span>' : ''}</header>
        <p class="tpl-text">${esc(q.body)}</p>
        <footer><button class="btn btn-ghost" data-qr="${i}"><i class="ti ti-send" aria-hidden="true"></i> Kullan</button></footer></article>`;
    }).join('')}</div></section>`;
}

function templateDialog(t = null) {
  const v = t || { purpose: 'ilk_temas', is_shared: false };
  const d = el.querySelector('#i-dialog');
  d.innerHTML = `
    <form data-form="tpl" data-id="${t ? t.id : ''}" novalidate>
      <header class="sheet-head"><h2 id="i-dialog-title">${t ? 'Şablonu düzenle' : 'Yeni şablon'}</h2>
        <button type="button" class="icon-btn" data-act="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button></header>
      <div class="sheet-body">
        <div class="field"><label for="t-title">Başlık *</label><input id="t-title" name="title" value="${esc(v.title)}" maxlength="80" autofocus></div>
        <div class="form-2">
          <div class="field"><label for="t-purpose">Amaç</label><select id="t-purpose" name="purpose">
            ${PURPOSES.map(x => `<option value="${x.id}" ${v.purpose === x.id ? 'selected' : ''}>${x.label}</option>`).join('')}</select></div>
          <div class="field"><label for="t-channel">Kanal</label><select id="t-channel" name="channel"><option value="">Hepsi</option>
            ${CHANNELS.map(c => `<option ${v.channel === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label for="t-body">Metin *</label>
          <textarea id="t-body" name="body" rows="5" placeholder="Selam {isim}! …">${esc(v.body)}</textarea>
          <span class="small muted">{isim} adayın adıyla, {ben} senin adınla değişir.</span></div>
        <div id="t-check"></div>
        <label class="check"><input type="checkbox" name="is_shared" ${v.is_shared ? 'checked' : ''}><span>Ekibimle paylaş</span></label>
        <p class="error" id="t-error" role="alert"></p>
      </div>
      <footer class="sheet-foot">
        <button type="button" class="btn btn-ghost" data-act="close">Vazgeç</button>
        <button type="submit" class="btn btn-primary">Kaydet</button>
      </footer>
    </form>`;
  d.showModal();
  d.querySelector('[autofocus]')?.focus();
  updateTplCheck();
}

function updateTplCheck() {
  const ta = el.querySelector('#t-body');
  const box = el.querySelector('#t-check');
  if (!ta || !box) return;
  const f = checkMessage(ta.value);
  box.innerHTML = f.length ? `<div class="check-box warn">${f.map(x => `<p><strong>${esc(x.cat)}:</strong> "${x.hits.map(esc).join('", "')}"</p>`).join('')}</div>` : '';
}

// ====================================================================
// İtiraz rehberi
function viewObjections() {
  return `
    <p class="small muted">Önce dinle, sonra soruyu anla, en son yanıtla. Her itiraz bir sorunun kılık değiştirmiş hâlidir.</p>
    <div class="obj-list">
      ${OBJECTIONS.map(o => `<details class="card obj">
        <summary><span>${esc(o.title)}</span><i class="ti ti-chevron-down" aria-hidden="true"></i></summary>
        <p><strong>Arkasındaki kaygı:</strong> ${esc(o.behind)}</p>
        <ol>${o.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
        <blockquote>${esc(fillTemplate(o.reply, { isim: 'Ayşe', ben: myName() }))}</blockquote>
        <button class="btn btn-ghost" data-obj="${o.id}"><i class="ti ti-send" aria-hidden="true"></i> Bu yanıtı kullan</button>
      </details>`).join('')}
    </div>`;
}

// ====================================================================
// Olaylar
function onClick(e) {
  const t = e.target;
  if (t.closest('.a-cfg > summary')) { state.arama.cfgOpen = !t.closest('.a-cfg').open; return; }
  const tab = t.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; history.replaceState(null, '', `#/iletisim?tab=${state.tab}`); draw(); if (state.tab === 'cevap') loadConv(); if (state.tab === 'arama') loadCallsToday(); if (['bugun', 'sablon', 'cevap'].includes(state.tab)) loadDesk(); return; }
  const pur = t.closest('[data-purpose]');
  if (pur) { state.purpose = pur.dataset.purpose; draw(); return; }
  const fp = t.closest('[data-fpurpose]');
  if (fp) { state.filterPurpose = fp.dataset.fpurpose; draw(); return; }
  const use = t.closest('[data-use]');
  if (use) { useTemplate(allTemplates().find(x => String(x.id) === use.dataset.use)?.body); return; }
  const rp = t.closest('[data-rpick]');
  if (rp) { state.reply.approve = { text: state.reply.result.secenekler[+rp.dataset.rpick].mesaj, approved: false, status: '' }; draw(); return; }
  const qrb = t.closest('[data-qr]');
  if (qrb) { useTemplate(state.desk.data?.quick_replies?.[+qrb.dataset.qr]?.body); return; }
  const qo = t.closest('[data-q]');
  if (qo) { openQueue(+qo.dataset.q); return; }
  const qn = t.closest('[data-qnav]');
  if (qn) { navQueue(+qn.dataset.qnav); return; }
  const rw = t.closest('[data-rw]');
  if (rw) { selectReplyProspect(rw.dataset.rw); return; }
  const aps = t.closest('[data-apstatus]');
  if (aps) { markStatus(aps.dataset.apstatus); return; }
  const obj = t.closest('[data-obj]');
  if (obj) { useTemplate(OBJECTIONS.find(x => x.id === obj.dataset.obj)?.reply); return; }

  const b = t.closest('[data-act]');
  if (!b) return;
  switch (b.dataset.act) {
    case 'copy': copyText(); break;
    case 'wa': openWhatsApp(); break;
    case 'log': logSent(b); break;
    case 'ai': aiPersonalize(b); break;
    case 'new-tpl': templateDialog(); break;
    case 'edit-tpl': templateDialog(state.mine.find(x => x.id === b.dataset.id)); break;
    case 'del-tpl': deleteTemplate(b); break;
    case 'close': el.querySelector('#i-dialog').close(); break;
    case 'sc-start': startPractice(b.dataset.id); break;
    case 'crm-refresh': refreshFromCrm(b); break;
    case 'ap-copy': approve('copy'); break;
    case 'ap-wa': approve('wa'); break;
    case 'ap-back': state.reply.approve = null; draw(); break;
    case 'ap-new': state.reply.approve = null; state.reply.result = null; draw(); break;
    case 'hist-clear': localStorage.removeItem(histKey()); draw(); break;
    case 'desk-refresh': loadDesk(true); break;
    case 'ap-panel': approve('panel'); break;
    case 'ap-qr': saveQuickReply(); break;
    case 'r-temp': setReplyTemp(); break;
    case 'sc-end': endPractice(b); break;
    case 'sc-reset': state.practice = null; draw(); break;
    case 'a-done': callSheet(b.dataset.id); break;
    case 'a-noans': noAnswer(b); break;
    case 'a-msg': messageFromCall(b.dataset.id); break;
    case 'a-reload': state.arama.status = 'idle'; loadCallsToday(); break;
    case 'a-skipnote': saveCall(b.closest('form'), false); break;
    case 'a-tags': tagSheet(b.dataset.id); break;
    case 'a-tagf': state.arama.tag = b.dataset.tag || ''; draw(); break;
    case 'a-tag-add': addCatalogTag(b); break;
    case 'a-tag-ren': renameTagEverywhere(b.dataset.tag); break;
    case 'a-tag-del': deleteTagEverywhere(b.dataset.tag); break;
  }
}

function onInput(e) {
  if (e.target.id === 'ap-text') { onApproveInput(e); return; }
  if (e.target.id === 'i-text') { state.text = e.target.value; renderCheck(); }
  if (e.target.id === 't-body') updateTplCheck();
}

function onChange(e) {
  if (e.target.name === 'afreq') { onFreqChange(e.target); return; }
  if (e.target.name === 'tagcolor') { setTagColor(e.target.dataset.tag, e.target.value); return; }
  const af = e.target.closest?.('[data-form="acall"]');
  if (af) { callSheetChange(af); return; }
  if (e.target.name === 'sender' && state.tab === 'cevap') {
    state.reply.sender = e.target.value;
    const box = el.querySelector('#r-recipient'); if (box) box.innerHTML = recipientHTML(currentProspect(), state.reply);
  }
}

function selectProspect(p) {
  const prevName = firstName(currentProspect()?.full_name);
  state.prospectId = p ? p.id : '';
  // Metinde önceki adayın adı ya da [isim] geçiyorsa yenisiyle değiştir
  if (p) {
    const first = firstName(p.full_name);
    state.text = state.text.replace(/\[isim\]/g, first);
    if (prevName && prevName !== first) state.text = state.text.split(prevName).join(first);
  }
  draw();
}

function useTemplate(body) {
  if (!body) return;
  const p = currentProspect();
  state.text = fillTemplate(body, { isim: firstName(p?.full_name), ben: myName() });
  state.tab = 'yaz';
  history.replaceState(null, '', '#/iletisim?tab=yaz');
  draw();
  const ta = el.querySelector('#i-text');
  ta?.focus();
  ta?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function textOrWarn() {
  const text = state.text.trim();
  if (!text) { toast('Önce bir mesaj yaz ya da şablon seç.'); return null; }
  const f = checkMessage(text);
  if (f.length) { toast(`Marka filtresi: ${f.map(x => x.cat).join(', ')}. Önce metni düzelt.`); return null; }
  if (text.includes('[isim]')) toast('Uyarı: metinde hâlâ [isim] var.');
  return text;
}

async function copyText() {
  const text = textOrWarn(); if (!text) return;
  try { await navigator.clipboard.writeText(text); toast('Mesaj kopyalandı.'); }
  catch { toast('Kopyalanamadı; metni seçip elle kopyala.'); }
}

function openWhatsApp() {
  const text = textOrWarn(); if (!text) return;
  const num = waNumber(currentProspect()?.phone);
  openWa(num, text);
}

async function logSent(btn) {
  const p = currentProspect();
  const text = textOrWarn(); if (!text || !p) return;
  btn.disabled = true;
  const { error } = await supabase.from('interactions').insert({
    org_id: ctx.org.id, prospect_id: p.id, kind: 'mesaj', channel: 'WhatsApp', summary: 'WhatsApp mesajı gönderildi'
  });
  if (error) { btn.disabled = false; toast(trError(error)); return; }
  // Takip planlı değilse ya da geçmişte kaldıysa 3 gün sonraya planla
  const patch = {};
  if (!p.next_follow_up_at || new Date(p.next_follow_up_at) < new Date()) patch.next_follow_up_at = addDays(3).toISOString();
  if (p.stage === 'liste') patch.stage = 'temas';
  if (Object.keys(patch).length) {
    const { data } = await supabase.from('prospects').update(patch).eq('id', p.id).select().single();
    if (data) state.prospects = state.prospects.map(x => (x.id === p.id ? { ...x, ...data } : x));
  }
  btn.disabled = false;
  toast(`${p.full_name} için temas kaydedildi${patch.next_follow_up_at ? ', takip 3 gün sonra' : ''}.`);
}

async function deleteTemplate(btn) {
  if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.classList.add('btn-danger'); toast('Silmek için tekrar dokun.'); return; }
  const { error } = await supabase.from('scripts').delete().eq('id', btn.dataset.id);
  if (error) { toast(trError(error)); return; }
  state.mine = state.mine.filter(x => x.id !== btn.dataset.id);
  draw(); toast('Şablon silindi.');
}

async function onSubmit(e) {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.form === 'chat') return sendChat(form);
  if (form.dataset.form === 'reply') return suggestReply(form);
  if (form.dataset.form === 'tomorrow') return addTomorrow(form);
  if (form.dataset.form === 'acall') return saveCall(form);
  if (form.dataset.form === 'acfg') return saveCallSettings(form);
  if (form.dataset.form === 'atags') return saveTags(form);
  if (form.dataset.form !== 'tpl') return;
  const f = n => form.elements.namedItem(n);
  const err = form.querySelector('#t-error');
  const title = f('title').value.trim();
  const body = f('body').value.trim();
  if (!title || !body) { err.textContent = 'Başlık ve metin zorunlu.'; return; }
  const risky = checkMessage(body).filter(x => x.level === 'yuksek');
  const submit = form.querySelector('[type="submit"]');
  if (risky.length && submit.dataset.confirm !== '1') {
    submit.dataset.confirm = '1';
    err.textContent = 'Metinde yüksek riskli ifade var. Yine de kaydetmek için tekrar dokun.';
    return;
  }
  err.textContent = '';
  submit.disabled = true;
  const payload = { title, body, purpose: f('purpose').value, channel: f('channel').value || null, is_shared: f('is_shared').checked };
  const id = form.dataset.id;
  const q = id
    ? supabase.from('scripts').update(payload).eq('id', id).select().single()
    : supabase.from('scripts').insert({ ...payload, org_id: ctx.org.id, owner_id: ctx.user.id }).select().single();
  const { data, error } = await q;
  submit.disabled = false;
  if (error) { err.textContent = trError(error); return; }
  state.mine = id ? state.mine.map(x => (x.id === id ? data : x)) : [data, ...state.mine];
  el.querySelector('#i-dialog').close();
  draw();
  toast('Şablon kaydedildi.');
}

// ====================================================================
// AI ile kişiselleştirme (anahtar yalnızca bu tarayıcıda saklanır)
async function aiPersonalize(btn) {
  const p = currentProspect();
  const draft = state.text.trim();
  if (!draft) { toast('Önce bir şablon seç ya da taslak yaz.'); return; }
  if (p && !ensureShareConsent()) return;
  btn.disabled = true;
  const old = btn.innerHTML;
  btn.innerHTML = '<i class="ti ti-loader-2" aria-hidden="true"></i> Yazılıyor…';
  try {
    state.text = autoFix(await aiChat({ maxTokens: 600, messages: [{ role: 'user', content:
      `${myName() || 'Hakan'} için WhatsApp mesajını kişiselleştir.\n${BRAND_RULES}\nHİTAP VE KİMLİK: ${hitapRule('siz', 'kisisel', myName() || 'Hakan')} Taslakta "sen" kullanılmışsa "sen" kalsın.\nSadece mesaj metnini yaz, açıklama ekleme.\n\nKişi: ${p ? prospectBrief(p) : 'bilgi yok'}\n\nTaslak:\n${draft}` }] }));
    draw();
    toast('AI önerisi hazır. Göndermeden önce oku ve düzenle.');
  } catch (err) {
    toast('AI hatası: ' + (err.message || err));
    btn.disabled = false; btn.innerHTML = old;
  }
}

// ====================================================================
// Cevap öner — Mesaj Üretim Stratejisi'ne göre:
// kişi + senaryo seç → metin üret → marka filtresi → alıcı bilgisiyle onay → kopyala/WhatsApp → durum işaretle.
// Üretilen metinler kişi kartına yazılmaz; yalnızca bu cihazdaki kendi geçmişinde tutulur.
const INTENT = { ilgili: ['İlgili', 'ok'], kararsiz: ['Kararsız', 'gold'], itiraz: ['İtirazı var', 'warn'], ilgisiz: ['İlgisiz', ''], belirsiz: ['Belirsiz', ''] };
const HIST_MAX = 100;
const histKey = () => `nmd_msg_hist_${ctx.user.id}`;
const sendKey = () => `nmd_msg_send_${ctx.user.id}`;
const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
const writeLS = (k, v) => localStorage.setItem(k, JSON.stringify(v));

function recipientHTML(p, r) {
  if (!p) return `<div class="hint-box"><i class="ti ti-info-circle" aria-hidden="true"></i><span>Kişi seçmezsen metin genel olarak üretilir; pencere ve sınır kontrolü yapılamaz.</span></div>`;
  const crm = p.extra?.crm;
  const c = r.conv?.pid === p.id ? r.conv : null;
  const liveIn = c?.status === 'ok' ? lastIncoming(c.msgs) : null;
  const w = liveIn ? windowState({ extra: { crm: { conv: { ...(crm?.conv || {}), last_in_at: liveIn } } } }) : windowState(p);
  const lastC = p.last_contact_at ? new Date(p.last_contact_at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'kayıt yok';
  const win = !w.known ? '<span class="badge">Pencere: bot konuşması yok</span>'
    : w.open ? `<span class="badge ok">24 saat penceresi açık · ${w.hoursLeft ? w.hoursLeft + ' sa' : w.minutesLeft + ' dk'} kaldı</span>`
      : '<span class="badge warn">24 saat penceresi kapalı</span>';
  return `<div class="recipient">
    <div><strong>${esc(p.full_name)}</strong> ${last4(p.phone) ? `<span class="muted small">· ••${esc(last4(p.phone))}</span>` : ''}</div>
    <div class="chips">${crm?.protected ? '<span class="badge gold">Korunan kişi (rehber)</span>' : ''}${win}
      <span class="badge">Son temas: ${esc(lastC)}</span></div>
    ${w.known && !w.open && r.sender === 'asistan' ? `<p class="error small">Pencere kapalı: bot numarasından yalnızca onaylı şablon gönderilebilir, serbest metin üretilmez.
      Kendi telefonundan yazacaksan "Gönderen"i değiştir.</p>` : ''}
    ${convBoxHTML(c, crm)}
    ${isCold(p) ? `<label class="check small"><input type="checkbox" name="warm" ${r.warmOk ? 'checked' : ''}>
      <span>Bu kişiyle daha önce yazışma kaydı yok. Soğuk kişiye metin önerilmez; önce ilk temas yolunu netleştir. <strong>Daha önce yazıştık</strong> ise işaretle.</span></label>` : ''}
  </div>`;
}

// ====================================================================
// Bugün — sabah raporu, öncelik kuyruğu, giden kutusu, gün sonu
function viewToday() {
  const d = state.desk;
  if (d.status === 'off') return `<div class="card empty"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i><h2>WhatsApp bot CRM bağlı değil</h2>
    <p class="muted">Günlük rapor ve öncelik listesi CRM'den gelir. Bağlantı için yöneticine ya da Ayarlar → WhatsApp bot CRM bölümüne bak.</p></div>`;
  if (!d.data) return `<div class="card empty">${d.status === 'error'
    ? `<p class="error">Masa yüklenemedi: ${esc(d.error)}</p><button class="btn btn-primary" data-act="desk-refresh">Tekrar dene</button>`
    : '<p class="muted"><i class="ti ti-loader-2" aria-hidden="true"></i> Son 24 saat taranıyor, öncelik listesi hazırlanıyor…</p>'}</div>`;
  const data = d.data;
  const q = d.queue;
  const at = new Date(d.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const close = dayClose(readLS(histKey()), data.outbox || []);
  const nameOf = pid => state.prospects.find(p => p.id === pid)?.full_name || 'Kişi';
  return `<div class="today">
    <section class="card report-card">
      <div class="rw-head"><h2><i class="ti ti-sun" aria-hidden="true"></i> Son 24 saat</h2>
        <button class="btn btn-ghost sm" data-act="desk-refresh" ${d.status === 'loading' ? 'disabled' : ''}><i class="ti ti-refresh" aria-hidden="true"></i> ${d.status === 'loading' ? 'Yenileniyor…' : 'Yenile · ' + esc(at)}</button></div>
      <ul class="report">${reportRows(data.report, data.etkinlikler).map(r => `
        <li class="${r.warn ? 'warn' : ''}"><i class="ti ${r.icon}" aria-hidden="true"></i><span class="lbl">${esc(r.label)}</span><span class="val">${esc(r.value)}</span></li>`).join('')}</ul>
    </section>

    <section class="card">
      <div class="rw-head"><h2><i class="ti ti-list-numbers" aria-hidden="true"></i> Öncelik sırası <span class="badge">${q.length}</span></h2>
        ${q.length ? '<button class="btn btn-primary sm" data-q="0"><i class="ti ti-player-play" aria-hidden="true"></i> Masada başla</button>' : ''}</div>
      <p class="small muted">Sıra: pencere açık ve soru soran → yanlış bilgi düzeltme → etkinlik teyidi → takip günü → soğuk. "!" grupları listede yok.</p>
      ${q.length ? `<ol class="queue">${q.map((it, i) => queueRowHTML(it, i)).join('')}</ol>`
        : '<p class="muted">Şu an cevap bekleyen ya da takip günü gelen kimse yok.</p>'}
    </section>

    ${(data.outbox || []).length ? `<section class="card">
      <h2><i class="ti ti-send" aria-hidden="true"></i> Giden kutusu (son 20)</h2>
      <ul class="outbox">${data.outbox.slice(0, 8).map(o => `<li>
        <span class="badge ${o.durum === 'gonderildi' ? 'ok' : o.durum === 'hata' ? 'warn' : o.durum === 'onay_bekliyor' ? 'gold' : ''}">${esc(OUTBOX_LABEL[o.durum] || o.durum)}</span>
        <strong>${esc(o.prospect_id ? nameOf(o.prospect_id) : 'Kişi')}</strong>
        <span class="muted small">${esc(new Date(o.olusturma).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(o.ozet || '')}</span>
        ${o.hata ? `<span class="error small">${esc(o.hata)}</span>` : ''}</li>`).join('')}</ul>
    </section>` : ''}

    <section class="card day-close">
      <h2><i class="ti ti-moon" aria-hidden="true"></i> Gün sonu</h2>
      <p>Bugün <strong>${close.onaylanan}</strong> metin onayladın: ${close.gonderildi} gönderildi, ${close.cevap} cevap geldi, ${close.vazgecti} vazgeçti${close.isaretsiz ? `, <strong>${close.isaretsiz} işaretsiz</strong>` : ''}.
        Panel kuyruğu: ${close.kuyruk}${close.kuyrukBekleyen ? ` (${close.kuyrukBekleyen} bekliyor)` : ''}${close.kuyrukHata ? `, <span class="error">${close.kuyrukHata} hata</span>` : ''}.
        Sırada bekleyen: <strong>${q.length}</strong> kişi.</p>
      <form data-form="tomorrow" class="row-form">
        <label for="tm-title" class="small">Yarın için tek net iş</label>
        <div class="row"><input id="tm-title" name="title" maxlength="140" placeholder="Ör. Etkinliğe kayıtlı 2 kişiye saat teyidi gönder">
          <button class="btn btn-gold" type="submit"><i class="ti ti-calendar-plus" aria-hidden="true"></i> Yarına ekle</button></div>
        <p class="small muted">Görevlerine yarın için eklenir; Panel'de hatırlatma olarak görünür.</p>
      </form>
    </section>
  </div>`;
}

function queueRowHTML(it, i) {
  const c = it.conv;
  const p = it.p;
  const last = c?.last_in_at ? new Date(c.last_in_at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const STG = { liste: 'Liste', temas: 'İlk temas', davet: 'Davet', sunum: 'Sunum', takip: 'Takip', musteri: 'Müşteri', is_ortagi: 'İş ortağı', pasif: 'Pasif' };
  return `<li class="q-row">
    <button class="q-open" data-q="${i}" aria-label="${esc(p.full_name)} masada aç">
      <div class="q-top"><span class="q-no">${i + 1}</span><strong>${esc(p.full_name)}</strong>${last4(p.phone) ? `<span class="muted small">··${esc(last4(p.phone))}</span>` : ''}
        ${c?.protected ? '<span class="badge gold">Korunan</span>' : ''}
        <span class="badge ${it.windowOpen ? 'ok' : ''}">${it.windowOpen ? 'Pencere açık' : c ? 'Pencere kapalı' : 'Telefondan'}</span></div>
      <div class="q-meta small muted">${esc(STG[p.stage] || p.stage)} · ${esc(TEMPS[p.temperature]?.label || '')} · Son gelen: ${esc(last)}</div>
      ${c?.last_in_body && it.awaiting ? `<div class="q-msg small">“${esc(String(c.last_in_body).slice(0, 140))}”</div>` : ''}
      <div class="chips">${it.reasons.map(r => `<span class="badge ${/Soru|devret/.test(r) ? 'gold' : /Hassas/.test(r) ? 'warn' : ''}">${esc(r)}</span>`).join('')}</div>
    </button></li>`;
}

// Masa'nın üstünde: sıradaki kişiler arasında gezinme
function queueHeadHTML() {
  const q = state.desk.queue;
  const i = q.findIndex(x => x.pid === state.prospectId);
  if (!q.length) return '<div id="q-head"></div>';
  const it = i >= 0 ? q[i] : null;
  return `<div id="q-head" class="q-head card">
    <div><strong>Sıra ${i >= 0 ? `${i + 1}/${q.length}` : `— /${q.length}`}</strong>
      ${it ? it.reasons.map(r => `<span class="badge ${/Soru|devret/.test(r) ? 'gold' : /Hassas/.test(r) ? 'warn' : ''}">${esc(r)}</span>`).join(' ') : '<span class="muted small">Seçili kişi sırada değil</span>'}</div>
    <div class="quick">
      <button class="btn btn-ghost sm" data-qnav="-1" ${i <= 0 ? 'disabled' : ''}><i class="ti ti-chevron-left" aria-hidden="true"></i> Önceki</button>
      <button class="btn btn-primary sm" data-qnav="1" ${i >= q.length - 1 ? 'disabled' : ''}>${i < 0 ? 'Sıradan başla' : 'Sıradaki'} <i class="ti ti-chevron-right" aria-hidden="true"></i></button>
    </div></div>`;
}

function openQueue(i) {
  const it = state.desk.queue[i];
  if (!it) return;
  state.tab = 'cevap';
  history.replaceState(null, '', '#/iletisim?tab=cevap');
  // Senaryo ön seçimi: hassas → maddi, soru/cevap bekliyor → sen karar ver, sadece takip günü → takip
  state.reply.goal = it.sensitive ? 'maddi' : it.awaiting ? 'auto' : 'takip';
  state.reply.input = '';
  selectReplyProspect(it.pid);
}

function navQueue(step) {
  const q = state.desk.queue;
  const i = q.findIndex(x => x.pid === state.prospectId);
  openQueue(i < 0 ? 0 : Math.min(q.length - 1, Math.max(0, i + step)));
}

async function addTomorrow(form) {
  const title = form.elements.namedItem('title').value.trim();
  if (title.length < 3) { toast('Yarın için bir iş yaz.'); return; }
  const d = new Date(); d.setDate(d.getDate() + 1);
  const due = d.toLocaleDateString('en-CA');
  const { error } = await supabase.from('tasks').insert({ org_id: ctx.org.id, title, kind: 'genel', due_date: due });
  if (error) { toast(trError(error)); return; }
  form.reset();
  toast('Yarın için görev eklendi.');
}

function convBoxHTML(c, crm) {
  if (!crm?.id) return '<p class="small muted"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> Bu kişinin WhatsApp bot konuşması yok; son mesajı aşağıya yapıştır.</p>';
  if (!c || c.status === 'loading') return '<p class="small muted"><i class="ti ti-loader-2" aria-hidden="true"></i> WhatsApp konuşması yükleniyor…</p>';
  if (c.status === 'error') return `<p class="small error">WhatsApp konuşması alınamadı: ${esc(c.error)}. Son mesajı aşağıya yapıştırabilirsin.</p>`;
  if (!c.msgs.length) return '<p class="small muted">WhatsApp konuşmasında mesaj yok.</p>';
  const waiting = awaitingReply(c.msgs);
  return `<div class="conv-box">
    <p class="small"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> <strong>${c.msgs.length} mesaj yüklendi</strong>
      ${waiting ? '<span class="badge gold">Son mesaj kişiden — cevap bekliyor</span>' : '<span class="badge">Son mesaj senden/bottan</span>'}</p>
    <p class="small muted">AI bu yazışmayı okuyup son mesaja cevap önerecek. Mesajlar kaydedilmez.</p>
    <details><summary class="small">Son mesajları göster</summary><div class="crm-msgs">${messagesHTML(c.msgs.slice(-8))}</div></details>
  </div>`;
}

function recentHTML() {
  const list = recentWriters(state.prospects, 6);
  return `<div class="recent-writers">
    <div class="rw-head"><span class="small muted">Son yazanlar</span>
      <button type="button" class="btn btn-ghost sm" data-act="crm-refresh"><i class="ti ti-refresh" aria-hidden="true"></i> Yeni yazanları getir</button></div>
    ${list.length ? `<div class="chips">${list.map(p => {
      const cv = p.extra.crm.conv;
      const wait = cv.handoff_status === 'bekliyor' || cv.unread_count > 0;
      return `<button type="button" class="chip ${state.prospectId === p.id ? 'on' : ''}" data-rw="${esc(p.id)}">${wait ? '<span class="dot" aria-label="cevap bekliyor"></span>' : ''}${esc(p.full_name)}</button>`;
    }).join('')}</div>` : '<p class="small muted">WhatsApp bot\'tan gelen konuşma yok.</p>'}
  </div>`;
}

async function refreshFromCrm(btn) {
  const st = await crmStatus();
  if (!st.linked) { toast('WhatsApp bot CRM bağlı değil.'); return; }
  btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" aria-hidden="true"></i> Getiriliyor…';
  try {
    const res = await crmSync();
    await loadProspects();
    state.reply.conv = null;
    toast(`WhatsApp: ${resultText(res)}`);
    draw(); loadConv();
  } catch (err) {
    toast(`Getirilemedi: ${err.message}`);
    btn.disabled = false; btn.textContent = 'Tekrar dene';
  }
}

function viewReply() {
  const r = state.reply;
  if (!state.ai) return `<div class="card empty"><i class="ti ti-sparkles" aria-hidden="true"></i><h2>AI henüz kurulmadı</h2>
    <p class="muted">Cevap önerisi için AI gerekiyor. Ayarlar → AI asistan bölümünden kurabilirsin.</p><a class="btn btn-gold" href="#/ayarlar">Ayarlara git</a></div>`;
  const res = r.result;
  const cp = currentProspect();
  const hist = readLS(histKey()).slice(0, 15);
  return `${queueHeadHTML()}<div class="compose">
    <form class="card" data-form="reply" novalidate>
      <h2><i class="ti ti-message-question" aria-hidden="true"></i> Ne oldu?</h2>
      ${recentHTML()}
      <div class="field">${pickerHTML({ id: 'r-pick', label: 'Kiminle yazışıyorsun?', prospects: state.prospects, selectedId: state.prospectId })}</div>
      <div id="r-recipient">${recipientHTML(cp, r)}</div>
      <div class="field"><label for="r-input">${convReady() ? 'Ek not (isteğe bağlı) — durumu ya da amacını yaz' : 'Kişinin son mesajını yapıştır ya da durumu anlat *'}</label>
        <textarea id="r-input" name="input" rows="5" maxlength="3000" placeholder="Ör. Ürün almak istiyordu, 3 gün süre istedi; şimdi mesajlara dönmüyor.">${esc(r.input)}</textarea>
        <p class="small muted">Sağlık, borç, maddi durum ve aile konuları yalnızca bu metni yazmak için kullanılır, hiçbir yere kaydedilmez.</p></div>
      <fieldset class="field"><legend>Durum</legend><div class="chips">
        ${Object.entries(MSG_SC).map(([k, v]) => `<label class="chip"><input type="radio" name="goal" value="${k}" ${r.goal === k ? 'checked' : ''}>${v.label}</label>`).join('')}</div></fieldset>
      <div class="grid-2">
        <fieldset class="field"><legend>Hitap</legend><div class="chips">
          ${Object.entries(HITAP).map(([k, l]) => `<label class="chip"><input type="radio" name="hitap" value="${k}" ${r.hitap === k ? 'checked' : ''}>${l}</label>`).join('')}</div>
          <p class="small muted">Yeni kişiye "siz". Emin değilsen "siz".</p></fieldset>
        <fieldset class="field"><legend>Gönderen</legend><div class="chips">
          ${Object.entries(SENDERS).map(([k, l]) => `<label class="chip"><input type="radio" name="sender" value="${k}" ${r.sender === k ? 'checked' : ''}>${l}</label>`).join('')}</div></fieldset>
      </div>
      <p class="error" id="r-error" role="alert">${esc(r.error)}</p>
      <button class="btn btn-primary" type="submit" ${r.busy ? 'disabled' : ''}><i class="ti ti-sparkles" aria-hidden="true"></i> ${r.busy ? 'Yazıyor…' : 'Metin öner'}</button>
    </form>
    <section class="card">
      ${res ? resultHTML(res, cp) : `<div class="empty"><i class="ti ti-bulb" aria-hidden="true"></i><h2>Nasıl çalışır?</h2>
        <p class="muted">Kişiyi ve durumu seç; AI senaryoya uygun metni yazar, marka filtresinden geçirir.
        Sen okur, düzenler, onaylarsın. Gönderimi her zaman sen yaparsın.</p></div>`}
      ${hist.length ? `<details class="hist"><summary class="small">Geçmişim (bu cihaz, son ${hist.length})</summary>
        <ol>${hist.map(h => `<li><span class="muted small">${esc(new Date(h.at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(h.name || 'Genel')} · ${esc(MSG_SC[h.sc]?.label || '')}${h.status ? ' · ' + esc(STATUS[h.status]) : ''}</span><br>${esc(h.text)}</li>`).join('')}</ol>
        <button class="btn btn-ghost sm" type="button" data-act="hist-clear">Geçmişi temizle</button></details>` : ''}
    </section></div>`;
}

const STATUS = { gonderildi: 'Gönderildi', cevap: 'Cevap geldi', vazgecti: 'Vazgeçti' };

function resultHTML(res, cp) {
  const r = state.reply;
  const ap = r.approve;
  return `
    <h2><i class="ti ti-eye" aria-hidden="true"></i> Durum okuması</h2>
    <p><span class="badge">${esc(MSG_SC[res.senaryo]?.label || MSG_SC[r.goal]?.label || '')}</span>
      ${INTENT[res.niyet] ? `<span class="badge ${INTENT[res.niyet][1]}">${INTENT[res.niyet][0]}</span> ` : ''}${TEMPS[res.sicaklik] ? `<span class="badge ${TEMPS[res.sicaklik].cls}">${TEMPS[res.sicaklik].label}</span>` : ''}</p>
    <p>${esc(res.analiz)}</p>
    ${res.dropped ? `<p class="small muted">${res.dropped} öneri marka filtresine takıldığı için gösterilmedi.</p>` : ''}
    ${ap ? approveHTML(cp, ap) : `
    <h3>Önerilen metin${res.secenekler.length > 1 ? 'ler' : ''}</h3>
    ${res.secenekler.map((o, i) => `<article class="reply-opt">
        <header><strong>${esc(o.baslik || 'Seçenek ' + (i + 1))}</strong><span class="badge ok">Marka filtresi ✓</span></header>
        <p>${esc(o.mesaj)}</p>
        <button class="btn btn-primary sm" data-rpick="${i}"><i class="ti ti-checks" aria-hidden="true"></i> Bunu seç, oku ve onayla</button></article>`).join('')}`}
    ${res.sonraki_adim ? `<div class="hint-box"><i class="ti ti-arrow-right-circle" aria-hidden="true"></i><span><strong>Sonraki adım:</strong> ${esc(res.sonraki_adim)}
      ${res.takip_gun ? ` · Takip: ${res.takip_gun} gün sonra` : ''}</span></div>` : ''}
    ${cp && TEMPS[res.sicaklik] && res.sicaklik !== cp.temperature ? `<div class="quick" style="margin-top:12px"><button class="btn btn-ghost" data-act="r-temp">Sıcaklığı "${TEMPS[res.sicaklik].label}" yap</button></div>` : ''}`;
}

// Kişinin 24 saat penceresi (yüklenen konuşmadan, yoksa senkron bilgisinden)
function winFor(p) {
  if (!p) return { known: false };
  const c = state.reply.conv;
  const liveIn = c?.pid === p.id && c.status === 'ok' ? lastIncoming(c.msgs) : null;
  return liveIn ? windowState({ extra: { crm: { conv: { last_in_at: liveIn } } } }) : windowState(p);
}
const canPanel = p => !!(p?.extra?.crm?.id && state.desk.linked !== false && winFor(p).open);

function approveHTML(cp, ap) {
  const f = checkForScenario(ap.text, state.reply.result.senaryo || state.reply.goal);
  const lim = checkLimits(readLS(sendKey()), cp?.id);
  const blocked = f.length || (!ap.approved && !lim.ok);
  const panel = canPanel(cp);
  return `<div class="approve card-inset">
    <h3><i class="ti ti-user-check" aria-hidden="true"></i> Onay</h3>
    ${cp ? `<p class="small"><strong>Alıcı:</strong> ${esc(cp.full_name)}${last4(cp.phone) ? ' · ••' + esc(last4(cp.phone)) : ''}${cp.extra?.crm?.protected ? ' · <span class="badge gold">Korunan</span>' : ''}</p>` : '<p class="small muted">Alıcı seçilmedi: yalnızca kopyalayabilirsin.</p>'}
    <div class="field"><label for="ap-text">Metni oku, gerekirse düzenle</label>
      <textarea id="ap-text" rows="5" ${ap.approved ? 'readonly' : ''}>${esc(ap.text)}</textarea></div>
    <div id="ap-check">${checkListHTML(f)}${mismatchHTML(ap.text, cp)}</div>
    ${!ap.approved ? `
      ${!lim.ok ? `<p class="error small">${esc(lim.reason)}</p>` : `<p class="small muted">Bugün kalan onay hakkın: ${lim.remaining}/${LIMITS.daily}</p>`}
      <div class="quick">
        ${panel ? `<button class="btn btn-gold" data-act="ap-panel" ${blocked ? 'disabled' : ''}><i class="ti ti-send" aria-hidden="true"></i> Onayla, panel kuyruğundan gönder</button>` : ''}
        <button class="btn btn-primary" data-act="ap-copy" ${blocked ? 'disabled' : ''}><i class="ti ti-copy" aria-hidden="true"></i> Onayla ve kopyala</button>
        ${cp && waNumber(cp.phone) ? `<button class="btn btn-gold" data-act="ap-wa" ${blocked ? 'disabled' : ''}><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> Onayla, WhatsApp'ta aç</button>` : ''}
        <button class="btn btn-ghost" data-act="ap-back">Geri</button>
      </div>
      <p class="small muted">${panel ? 'Pencere açık: panel kuyruğu mesajı işletme hattından hemen gönderir. Telefondan göndermek istersen kopyala ya da WhatsApp\'ı aç.'
        : cp?.extra?.crm?.id ? 'Pencere kapalı: panelden serbest metin gönderilemez, telefondan gönder.' : 'WhatsApp açıldığında mesajı sen gönderirsin.'}</p>`
    : `${ap.via === 'panel' ? `<p class="small"><span class="badge ${ap.outbox === 'onay_bekliyor' ? 'gold' : 'ok'}">Panel kuyruğu: ${esc(OUTBOX_LABEL[ap.outbox] || ap.outbox || '')}</span></p>` : ''}
      <p class="small"><span class="badge ok">Onaylandı</span> ${ap.via === 'panel' ? 'Cevap gelince ya da vazgeçerse işaretle:' : 'Gönderdikten sonra durumu işaretle:'}</p>
      <div class="quick">${Object.entries(STATUS).map(([k, l]) => `<button class="btn ${ap.status === k ? 'btn-primary' : 'btn-ghost'}" data-apstatus="${k}" ${ap.status || !cp ? 'disabled' : ''}>${l}</button>`).join('')}
        <button class="btn btn-ghost" data-act="ap-new">Yeni metin</button>
        ${state.desk.linked ? '<button class="btn btn-ghost" data-act="ap-qr"><i class="ti ti-bookmark" aria-hidden="true"></i> Hazır cevap olarak kaydet</button>' : ''}
        ${state.desk.queue.length ? '<button class="btn btn-primary" data-qnav="1">Sıradaki kişi <i class="ti ti-chevron-right" aria-hidden="true"></i></button>' : ''}</div>
      ${ap.status ? `<p class="small muted">${esc(STATUS[ap.status])} olarak işaretlendi.</p>` : ''}`}
  </div>`;
}

// Etkinlik saati kayıtla uyuşmuyorsa uyar (engellemez)
function mismatchHTML(text, cp) {
  const m = eventMismatch(text, deskEvents(), cp?.id);
  return m.length ? `<div class="uyum warn"><p class="small"><strong>${esc(m[0].cat)}:</strong> metindeki saat “${esc(m[0].hits.join('”, “'))}”. ${esc(m[0].tip)}</p></div>` : '';
}

function checkListHTML(f) {
  return f.length
    ? `<div class="uyum warn">${f.map(x => `<p class="small"><strong>${esc(x.cat)}:</strong> “${esc(x.hits.join('”, “'))}” — ${esc(x.tip)}</p>`).join('')}
       <p class="small"><strong>Bu haliyle onaylanamaz.</strong> Metni düzelt.</p></div>`
    : '<p class="small"><span class="badge ok">Marka filtresi ✓</span> Yasak ifade yok.</p>';
}

function onApproveInput(e) {
  if (e.target.id !== 'ap-text' || !state.reply.approve) return;
  state.reply.approve.text = e.target.value;
  const f = checkForScenario(e.target.value, state.reply.result.senaryo || state.reply.goal);
  const lim = checkLimits(readLS(sendKey()), currentProspect()?.id);
  el.querySelector('#ap-check').innerHTML = checkListHTML(f) + mismatchHTML(e.target.value, currentProspect());
  el.querySelectorAll('[data-act="ap-copy"], [data-act="ap-wa"], [data-act="ap-panel"]').forEach(b => { b.disabled = !!f.length || !lim.ok; });
}

async function approve(mode) {
  const r = state.reply; const ap = r.approve; const p = currentProspect();
  const text = ap.text.trim();
  if (!text || checkForScenario(text, r.result.senaryo || r.goal).length) return;
  const lim = checkLimits(readLS(sendKey()), p?.id);
  if (!lim.ok) { toast(lim.reason); return; }
  if (mode === 'panel') {
    if (!canPanel(p)) { toast('Pencere kapalı: telefondan gönder.'); return; }
    if (!window.confirm(`${p.full_name} kişisine bu mesaj WhatsApp işletme hattından şimdi gönderilecek. Onaylıyor musun?`)) return;
    try {
      const item = await crmOutbox(p.id, text);
      ap.via = 'panel'; ap.outbox = item?.durum || '';
      toast(item?.durum === 'onay_bekliyor' ? 'Pencere kapanmış: mesaj panelde onay bekliyor.' : 'Panel kuyruğuna eklendi, gönderiliyor.');
      state.desk.at = 0; // rapor bir sonraki açılışta yenilensin
    } catch (err) { toast(`Gönderilemedi: ${err.message}`); return; }
  } else if (mode === 'wa') {
    const n = waNumber(p?.phone); if (!n) return;
    openWa(n, text);
  } else {
    try { await navigator.clipboard.writeText(text); } catch { /* bazı tarayıcılar izin vermez */ }
    toast('Kopyalandı. Gönderdikten sonra durumu işaretle.');
  }
  const now = Date.now();
  writeLS(sendKey(), [{ at: now, pid: p?.id || null }, ...readLS(sendKey())].filter(x => now - x.at < 2 * 864e5).slice(0, 200));
  ap.histAt = now;
  writeLS(histKey(), [{ at: now, name: p ? p.full_name : '', sc: r.result.senaryo || r.goal, text }, ...readLS(histKey())].slice(0, HIST_MAX));
  ap.approved = true;
  draw();
  if (ap.via === 'panel' && ap.outbox && ap.outbox !== 'onay_bekliyor') markStatus('gonderildi');
}

async function saveQuickReply() {
  const ap = state.reply.approve; if (!ap?.text) return;
  const title = window.prompt('Hazır cevap başlığı (CRM panelinde görünür):', (MSG_SC[state.reply.result?.senaryo]?.label || 'Hazır cevap'));
  if (!title) return;
  try { await crmQrAdd(title.trim(), ap.text.trim()); toast('Hazır cevap CRM\'e kaydedildi.'); state.desk.at = 0; }
  catch (err) { toast(`Kaydedilemedi: ${err.message}`); }
}

async function markStatus(status) {
  const r = state.reply; const ap = r.approve; const p = currentProspect();
  if (!p || ap.status) return;
  const summary = { gonderildi: 'WhatsApp mesajı gönderildi', cevap: 'Cevap geldi', vazgecti: 'Vazgeçti, takip durduruldu' }[status];
  const { error } = await supabase.from('interactions').insert({ org_id: ctx.org.id, prospect_id: p.id, kind: 'mesaj', channel: 'WhatsApp', summary });
  if (error) { toast(trError(error)); return; }
  const patch = {};
  if (status === 'vazgecti') { patch.stage = 'pasif'; patch.next_follow_up_at = null; }
  else if (status === 'gonderildi') {
    const sc = r.result.senaryo || r.goal;
    if (STOP_FOLLOWUP.includes(sc)) patch.next_follow_up_at = null;
    else if (r.result.takip_gun) patch.next_follow_up_at = addDays(r.result.takip_gun).toISOString();
    if (p.stage === 'liste') patch.stage = 'temas';
  }
  if (Object.keys(patch).length) {
    const { data } = await supabase.from('prospects').update(patch).eq('id', p.id).select().single();
    if (data) state.prospects = state.prospects.map(x => (x.id === p.id ? { ...x, ...data } : x));
  }
  ap.status = status;
  writeLS(histKey(), readLS(histKey()).map(h => (h.at === ap.histAt ? { ...h, status } : h)));
  toast(status === 'vazgecti' ? 'Takip durduruldu, kişi "Pasif" aşamasına alındı.'
    : status === 'gonderildi' && patch.next_follow_up_at ? `Kaydedildi, takip ${r.result.takip_gun} gün sonra.` : 'Kaydedildi.');
  draw();
}

async function suggestReply(form) {
  const r = state.reply;
  r.input = form.elements.namedItem('input').value.trim();
  r.goal = form.querySelector('[name="goal"]:checked')?.value || 'auto';
  r.hitap = form.querySelector('[name="hitap"]:checked')?.value || 'siz';
  r.sender = form.querySelector('[name="sender"]:checked')?.value || 'kisisel';
  r.warmOk = !!form.querySelector('[name="warm"]')?.checked;
  const p = currentProspect();
  const fail = msg => { r.error = msg; draw(); };
  const conv = convReady() ? transcript(r.conv.msgs, 20) : '';
  if (!conv && r.input.length < 10) return fail('Durumu biraz daha ayrıntılı anlat (en az bir cümle) ya da WhatsApp konuşması olan bir kişi seç.');
  if (p && isExcluded(p)) return fail('Bu kişi çalışma dışı grupta ("!"). Metin üretilmez.');
  if (p && isCold(p) && !r.warmOk) return fail('Daha önce yazışılmamış kişiye metin önerilmez. Önce ilk temas yolunu netleştir.');
  const liveIn = conv ? lastIncoming(r.conv.msgs) : null;
  const w = p ? (liveIn ? windowState({ extra: { crm: { conv: { last_in_at: liveIn } } } }) : windowState(p)) : { known: false };
  if (w.known && !w.open && r.sender === 'asistan') return fail('24 saat penceresi kapalı: bot numarasından serbest metin gönderilemez, yalnızca onaylı şablon.');
  if (p && !ensureShareConsent()) return;
  r.error = ''; r.busy = true; r.result = null; r.approve = null; draw();
  let history = '';
  if (p) {
    const { data } = await supabase.from('interactions').select('kind, summary, occurred_at').eq('prospect_id', p.id)
      .order('occurred_at', { ascending: false }).limit(5);
    history = (data || []).filter(x => x.summary).map(x => `- ${new Date(x.occurred_at).toLocaleDateString('tr-TR')} ${x.kind}: ${String(x.summary).slice(0, 160)}`).join('\n');
  }
  const owner = myName() || 'Hakan';
  try {
    const prompt = buildReplyPrompt({ scenario: r.goal, input: r.input, brief: p ? prospectBrief(p) : '', history, conversation: conv, facts: eventFacts(deskEvents(), p?.id), hitap: r.hitap, sender: r.sender, ownerName: owner });
    let out;
    try {
      out = extractJSON(await aiChat({ maxTokens: 1800, messages: [{ role: 'user', content: prompt }] }));
    } catch (e) {
      if (!/yarım|anlaşılamadı/.test(e.message)) throw e;
      out = extractJSON(await aiChat({ maxTokens: 1800, messages: [{ role: 'user', content:
        prompt + '\n\nÖNEMLİ: Çok kısa yaz. Analiz 1 cümle, her mesaj en fazla 2 cümle. Yalnızca geçerli JSON.' }] }));
    }
    if (!Array.isArray(out.secenekler) || !out.secenekler.length) throw new Error('Öneri gelmedi, tekrar dene.');
    const sc = MSG_SC[out.senaryo] && r.goal === 'auto' ? out.senaryo : r.goal;
    out.senaryo = sc === 'auto' ? (out.niyet === 'ilgisiz' ? 'vazgecti' : 'auto') : sc;
    let opts = out.secenekler.slice(0, (MSG_SC[r.goal] || MSG_SC.auto).count)
      .map(o => ({ baslik: String(o.baslik || ''), mesaj: autoFix(String(o.mesaj || '')) }));
    // Marka filtresi: takılanları bir kez yeniden yazdır, yine takılırsa gösterme
    const bad = opts.map((o, i) => ({ i, f: checkForScenario(o.mesaj, out.senaryo) })).filter(x => x.f.length);
    if (bad.length) {
      try {
        const fx = extractJSON(await aiChat({ maxTokens: 900, messages: [{ role: 'user', content:
          rewritePrompt(bad.map(b => ({ mesaj: opts[b.i].mesaj, issues: b.f.map(x => `${x.cat} (${x.hits.join(', ')})`).join('; ') })), out.senaryo, r.hitap, r.sender, owner) }] }));
        (fx.mesajlar || []).forEach((m, k) => { if (bad[k]) opts[bad[k].i].mesaj = autoFix(String(m || '')); });
      } catch { /* yeniden yazım olmadıysa aşağıda elenir */ }
    }
    const before = opts.length;
    opts = opts.filter(o => o.mesaj.trim() && !checkForScenario(o.mesaj, out.senaryo).length);
    if (!opts.length) throw new Error('Üretilen metinler marka filtresinden geçemedi. Durumu biraz farklı anlatıp tekrar dene.');
    out.dropped = before - opts.length;
    out.secenekler = opts;
    out.takip_gun = STOP_FOLLOWUP.includes(out.senaryo) ? 0 : Math.max(0, Math.min(14, Math.round(+out.takip_gun || 0)));
    r.result = out;
  } catch (err) { r.error = 'AI: ' + err.message; }
  r.busy = false; draw();
}

async function setReplyTemp() {
  const p = currentProspect(); const t = state.reply.result?.sicaklik;
  const { data, error } = await supabase.from('prospects').update({ temperature: t }).eq('id', p.id).select().single();
  if (error) { toast(trError(error)); return; }
  state.prospects = state.prospects.map(x => (x.id === p.id ? { ...x, ...data } : x));
  draw(); toast(`${firstName(p.full_name)}: ${TEMPS[t].label}`);
}

// ====================================================================
// Pratik: AI ile rol yapma
function viewPractice() {
  const key = state.ai;
  const p = state.practice;
  if (!p) {
    return `<p class="small muted">Bir senaryo seç. Karşındaki kişiyi AI canlandırır; ${MAX_TURNS} mesaj sonra (ya da istediğinde) sponsor gözüyle geri bildirim alırsın.</p>
      ${key ? '' : `<div class="card import-card"><i class="ti ti-key" aria-hidden="true"></i><div><strong>Pratik için AI gerekiyor</strong>
        <p class="small muted">Ayarlar → AI asistan bölümünden kurabilirsin. O zamana kadar senaryoları okuyup İtiraz rehberiyle çalışabilirsin.</p></div>
        <div class="import-actions"><a class="btn btn-gold" href="#/ayarlar">Ayarlara git</a></div></div>`}
      <div class="grid lib-grid">${SCENARIOS.map(sc => `<article class="card tpl-card">
        <header><h3><i class="ti ${sc.icon}" aria-hidden="true"></i> ${esc(sc.title)}</h3></header>
        <p class="small muted">${esc(sc.persona)}</p>
        <blockquote class="opener">"${esc(sc.opener)}"</blockquote>
        <footer><button class="btn ${key ? 'btn-primary' : 'btn-ghost'}" data-act="sc-start" data-id="${sc.id}" ${key ? '' : 'disabled'}>
          <i class="ti ti-player-play" aria-hidden="true"></i> Başla</button></footer></article>`).join('')}</div>`;
  }
  const sc = SCENARIOS.find(x => x.id === p.id);
  const turns = p.chat.filter(m => m.role === 'user').length;
  return `<section class="card chat-card">
    <header class="chat-head"><div><strong>${esc(sc.title)}</strong><span class="small muted"> · ${turns}/${MAX_TURNS} mesaj</span></div>
      <button class="btn btn-ghost sm" data-act="sc-reset">Senaryolar</button></header>
    <div class="chat" id="chat">
      <div class="msg them">${esc(sc.opener)}</div>
      ${p.chat.map(m => `<div class="msg ${m.role === 'user' ? 'me' : 'them'}">${esc(m.content)}</div>`).join('')}
      ${p.busy ? '<div class="msg them typing">yazıyor…</div>' : ''}
    </div>
    ${p.feedback ? `<div class="feedback">${esc(p.feedback).replace(/\n/g, '<br>')}</div>
      <div class="quick"><button class="btn btn-primary" data-act="sc-start" data-id="${sc.id}">Tekrar dene</button>
      <button class="btn btn-ghost" data-act="sc-reset">Başka senaryo</button></div>` : `
    <form data-form="chat" class="inline-form" novalidate>
      <input name="msg" placeholder="Cevabını yaz…" aria-label="Mesajın" maxlength="600" ${p.busy || turns >= MAX_TURNS ? 'disabled' : ''} autocomplete="off">
      <button class="btn btn-primary" type="submit" ${p.busy || turns >= MAX_TURNS ? 'disabled' : ''}>Gönder</button>
    </form>
    <div id="i-check"></div>
    <button class="btn btn-gold" data-act="sc-end" ${p.busy || !turns ? 'disabled' : ''} style="margin-top:10px">
      <i class="ti ti-clipboard-check" aria-hidden="true"></i> Bitir ve geri bildirim al</button>`}
    <p class="error" id="chat-err" role="alert">${esc(p.error || '')}</p>
  </section>`;
}

function startPractice(id) {
  state.practice = { id, chat: [], busy: false, feedback: '', error: '' };
  draw();
  el.querySelector('[name="msg"]')?.focus();
}

async function sendChat(form) {
  const p = state.practice;
  const input = form.elements.namedItem('msg');
  const text = input.value.trim();
  if (!text) { p.error = 'Bir şey yaz.'; draw(); return; }
  const sc = SCENARIOS.find(x => x.id === p.id);
  p.chat.push({ role: 'user', content: text }); p.busy = true; p.error = '';
  draw(); scrollChat();
  try {
    const reply = await aiChat({ system: systemPrompt(sc), messages: apiMessages(sc, p.chat), maxTokens: 200 });
    p.chat.push({ role: 'assistant', content: reply });
  } catch (err) {
    p.chat.pop(); p.error = 'AI hatası: ' + err.message;
  }
  p.busy = false;
  draw(); scrollChat();
  if (p.chat.filter(m => m.role === 'user').length >= MAX_TURNS) endPractice();
  else el.querySelector('[name="msg"]')?.focus();
}

async function endPractice() {
  const p = state.practice;
  if (!p || p.busy || !p.chat.length) return;
  const sc = SCENARIOS.find(x => x.id === p.id);
  p.busy = true; draw();
  try {
    p.feedback = await aiChat({
      messages: [{ role: 'user', content: feedbackPrompt(sc, [{ role: 'assistant', content: sc.opener }, ...p.chat]) }], maxTokens: 700 });
  } catch (err) { p.error = 'Geri bildirim alınamadı: ' + err.message; }
  p.busy = false; draw(); scrollChat();
}

function scrollChat() { const c = el.querySelector('#chat'); if (c) c.scrollTop = c.scrollHeight; }

// ====================================================================
// Aramalar: Arama Takip'in günlük arama listesi (veri NM'nin aday listesinden)
// Sıklık kişinin extra.arama.gun alanında; aramadan sonra log_contact ile
// görüşme geçmişine "Arama" yazılır, son temas ve sıradaki tarih güncellenir.
const ARAMA_CFG = 'nmd_arama_ayar';
const TEMP_CFG = [
  { id: 'sicak', label: 'Sıcak' }, { id: 'ilik', label: 'Ilık' }, { id: 'soguk', label: 'Soğuk' },
  { id: 'is_ortagi', label: 'İş ortağı' }, { id: 'musteri', label: 'Müşteri' }
];

function callSettings() {
  try { return normalizeSettings(JSON.parse(localStorage.getItem(ARAMA_CFG) || 'null')); }
  catch { return normalizeSettings(null); }
}

async function loadCallsToday() {
  const a = state.arama;
  if (a.status === 'loading') return;
  a.status = 'loading';
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const { data, error } = await supabase.from('interactions')
    .select('prospect_id, kind, summary, occurred_at')
    .gte('occurred_at', start.toISOString())
    .in('kind', ['arama', 'not'])
    .order('occurred_at');
  if (error) { a.status = 'error'; a.error = trError(error); }
  else {
    a.status = 'ok'; a.day = dayStr();
    a.calls = (data || []).filter(r => r.kind === 'arama').map(r => ({ id: r.prospect_id, at: r.occurred_at, summary: r.summary }));
    a.noAnswer = (data || []).filter(r => r.kind === 'not' && r.summary === NO_ANSWER_NOTE).map(r => ({ id: r.prospect_id, at: r.occurred_at }));
    scheduleCalSync();
  }
  if (el?.isConnected && state.tab === 'arama') draw();
}

function callPlan() {
  const a = state.arama;
  if (a.day && a.day !== dayStr()) { a.calls = []; a.noAnswer = []; a.day = dayStr(); }
  const doneIds = new Set([...a.calls, ...a.noAnswer].map(x => x.id));
  return todayList(state.prospects, { settings: callSettings(), doneIds, calledCount: a.calls.length });
}

function freqSelectHTML(p, name = 'afreq') {
  const own = Math.round(+p.extra?.arama?.gun) || 0;
  const def = freqOf({ ...p, extra: {} }, callSettings());
  return `<select name="${name}" data-id="${p.id}" aria-label="${esc(p.full_name)} arama sıklığı" class="a-freq">
    <option value="" ${own ? '' : 'selected'}>Varsayılan (${esc(freqLabel(def).toLocaleLowerCase('tr-TR'))})</option>
    ${FREQS.map(g => `<option value="${g}" ${own === g ? 'selected' : ''}>${esc(freqLabel(g))}</option>`).join('')}
  </select>`;
}

function callCardHTML(item) {
  const { p, late, followUp, source } = item;
  const t = TEMPS[p.temperature];
  const last = p.last_contact_at ? relativeDay(p.last_contact_at) : 'hiç';
  const note = String(p.notes || '').trim();
  return `<article class="card a-card">
    <header class="a-head">
      <div><h3>${esc(p.full_name)}</h3>
        <p class="small muted">${t ? `<span class="badge ${t.cls}">${esc(t.label)}</span> ` : ''}${esc(stageLabel(p.stage))} · Son temas: ${esc(last)}${late > 0 ? ` · <span class="a-late">${esc(lateLabel(late))}</span>` : ''}</p>
        ${followUp ? '<p class="small"><span class="badge gold"><i class="ti ti-calendar-event" aria-hidden="true"></i> Takip günü</span></p>' : ''}
        ${source === 'yayma' && !p.last_contact_at ? '<p class="small muted">İlk arama</p>' : ''}
        ${note ? `<p class="small muted a-note"><i class="ti ti-notes" aria-hidden="true"></i> ${esc(note.length > 90 ? note.slice(0, 90) + '…' : note)}</p>` : ''}
        ${tagChipsHTML(p)}
      </div>
      <div class="a-side">${freqSelectHTML(p)}
        <button class="btn btn-ghost sm" data-act="a-tags" data-id="${p.id}"><i class="ti ti-tag" aria-hidden="true"></i> Etiket</button></div>
    </header>
    <div class="a-actions">
      <a class="btn btn-ghost" href="${esc(telHref(p.phone))}"><i class="ti ti-phone" aria-hidden="true"></i> Ara</a>
      <button class="btn btn-ghost" data-act="a-msg" data-id="${p.id}"><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> Mesaj</button>
      <button class="btn btn-primary" data-act="a-done" data-id="${p.id}"><i class="ti ti-check" aria-hidden="true"></i> Aradım</button>
      <button class="btn btn-ghost" data-act="a-noans" data-id="${p.id}"><i class="ti ti-phone-off" aria-hidden="true"></i> Ulaşamadım</button>
    </div>
  </article>`;
}

function viewCalls() {
  const a = state.arama;
  if (a.status === 'error' && !a.calls.length) return `<div class="card empty"><p class="error">Bugünün aramaları yüklenemedi: ${esc(a.error)}</p>
    <button class="btn btn-primary" data-act="a-reload">Tekrar dene</button></div>`;
  if (a.status !== 'ok' && !a.day) return '<div class="card empty"><p class="muted"><i class="ti ti-loader-2" aria-hidden="true"></i> Bugünün arama listesi hazırlanıyor…</p></div>';
  const plan = callPlan();
  const tagList = a.tag ? taggedDue(a.tag) : null;
  const done = a.calls.length;
  const target = done + plan.list.length;
  const pct = target ? Math.round(done / target * 100) : 0;
  const s = callSettings();
  const cal = callCal();
  const nameOf = id => state.prospects.find(p => p.id === id)?.full_name || 'Kişi';
  const rest = Math.max(0, plan.totalDue - plan.list.length);
  return `<div class="arama">
    <section class="card a-top">
      <div class="rw-head"><h2><i class="ti ti-phone-call" aria-hidden="true"></i> Bugünün aramaları</h2>
        <span class="a-count"><b>${done}</b> / ${target}</span></div>
      <div class="a-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${target}" aria-valuenow="${done}"><span style="width:${pct}%"></span></div>
      <p class="small muted">Günlük hedef ${plan.quota} kişi${s.gunlukMax ? '' : ' (otomatik)'} · ${plan.people} kişi arama listesinde${rest ? ` · ${rest} kişi sonraki günlere kaydı` : ''}.</p>
    </section>

    ${tagFilterHTML()}
    ${tagList ? (tagList.length
      ? `<p class="small muted">"${esc(a.tag)}" etiketli, sırası gelmiş ${tagList.length} kişi. Filtre açıkken günlük sınır uygulanmaz.</p>${tagList.map(callCardHTML).join('')}`
      : `<div class="card empty"><p class="muted">"${esc(a.tag)}" etiketli kişilerden bugün sırası gelen yok.</p></div>`)
    : plan.list.length ? plan.list.map(callCardHTML).join('')
      : `<div class="card empty"><i class="ti ti-confetti" aria-hidden="true"></i><h2>Bugünün aramaları tamam</h2>
        <p class="muted">${plan.totalDue ? 'Günlük hedefe ulaştın. Kalanlar yarına kaydı.' : 'Bugün aranması gereken kimse yok.'}</p></div>`}

    ${done || a.noAnswer.length ? `<section class="card">
      <h2><i class="ti ti-circle-check" aria-hidden="true"></i> Bugün aradıkların</h2>
      <ul class="a-done">${a.calls.map(c => `<li><i class="ti ti-check" aria-hidden="true"></i> <b>${esc(nameOf(c.id))}</b>${c.summary ? ` <span class="small muted">· ${esc(c.summary)}</span>` : ''}</li>`).join('')}
        ${a.noAnswer.map(c => `<li class="muted"><i class="ti ti-phone-off" aria-hidden="true"></i> ${esc(nameOf(c.id))} <span class="small">· ulaşılamadı, ${RETRY_DAYS} gün sonra tekrar</span></li>`).join('')}</ul>
    </section>` : ''}

    <details class="card a-cfg" ${a.cfgOpen ? 'open' : ''}>
      <summary><span><i class="ti ti-adjustments" aria-hidden="true"></i> Arama ayarları</span><i class="ti ti-chevron-down" aria-hidden="true"></i></summary>
      <form data-form="acfg" novalidate>
        <div class="field"><label for="a-max">Günde en fazla kaç kişi?</label>
          <input id="a-max" name="gunlukMax" type="number" min="0" max="500" inputmode="numeric" value="${s.gunlukMax}">
          <span class="small muted">0 yazarsan uygulama, herkesin sıklığına göre günlük sayıyı kendisi hesaplar.</span></div>
        <p class="small muted" style="margin:12px 0 6px">Kişiye özel sıklık seçilmemişse:</p>
        <div class="form-2">${TEMP_CFG.map(x => `<div class="field"><label for="a-s-${x.id}">${esc(x.label)}</label>
          <select id="a-s-${x.id}" name="s_${x.id}">${FREQS.map(g => `<option value="${g}" ${s.siklik[x.id] === g ? 'selected' : ''}>${esc(freqLabel(g))}</option>`).join('')}</select></div>`).join('')}</div>
        <h3 class="a-cfg-h"><i class="ti ti-tags" aria-hidden="true"></i> Etiketler</h3>
        <div class="a-tag-admin">${tagAdminHTML()}</div>
        <div class="a-tag-new"><input name="newtag_cfg" maxlength="30" placeholder="Yeni etiket adı" aria-label="Yeni etiket adı" autocomplete="off">
          <button type="button" class="btn btn-ghost" data-act="a-tag-add"><i class="ti ti-plus" aria-hidden="true"></i> Ekle</button></div>
        <p class="small muted">Etiketler Kazanım'daki aday etiketleriyle aynıdır. Renkler bu cihazda saklanır. "WhatsApp bot" ve "Google formu" etiketlerini uygulama koyar, değiştirilemez.</p>

        <h3 class="a-cfg-h"><i class="ti ti-calendar-bell" aria-hidden="true"></i> Google Takvim ve hatırlatma</h3>
        <label class="check"><input type="checkbox" name="cal_on" ${cal.on ? 'checked' : ''}><span>Önümüzdeki 14 günün aranacaklarını takvime ekle</span></label>
        <div class="field"><label for="a-cal-at">Hatırlatma saati</label>
          <input id="a-cal-at" name="cal_at" type="time" value="${esc(cal.at)}" style="max-width:140px"></div>
        <p class="small muted">Her gün "NM Departmanı" takviminde tek etkinlik: "📞 Aranacaklar", içinde isim ve telefonlar. Saatinde telefonuna bildirim gelir. Takvim köprüsünün kurulu olması gerekir (Ayarlar → Google Takvim).
          <span id="a-cal-status">${calStatusText()}</span></p>
        <p class="small muted">Bu ayarlar bu cihazda saklanır. Pasif aşamadakiler, telefonu olmayanlar ve "!" grupları listeye girmez.</p>
        <button class="btn btn-primary" type="submit">Kaydet</button>
      </form>
    </details>
  </div>`;
}

function callSheet(id) {
  const p = state.prospects.find(x => x.id === id);
  if (!p) return;
  const g = freqOf(p, callSettings());
  const d = el.querySelector('#i-dialog');
  d.innerHTML = `<form data-form="acall" data-id="${p.id}" class="talk" novalidate>
    <header class="sheet-head">
      <div><h2 id="i-dialog-title">Aradım</h2>
        <p class="small muted" style="margin:2px 0 0">${esc(p.full_name)} · ${esc(stageLabel(p.stage))}</p></div>
      <button type="button" class="icon-btn" data-act="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button>
    </header>
    <div class="sheet-body">
      <div class="field"><label for="a-sum">Nasıl geçti? <span class="small muted">(isteğe bağlı)</span></label>
        <input id="a-sum" name="summary" maxlength="200" autocomplete="off" enterkeyhint="done" placeholder="Ör. Hafta sonu sunuma gelecek"></div>
      <fieldset class="talk-group"><legend>Sonraki arama</legend>
        <div class="chips">${NEXT_OPTIONS.map(o => `<label class="chip"><input type="radio" name="next" value="${o.id}" ${o.id === 'normal' ? 'checked' : ''}>${esc(o.id === 'normal' ? `${o.label} (${freqLabel(g).toLocaleLowerCase('tr-TR')})` : o.label)}</label>`).join('')}</div>
        <div class="field" data-a-date hidden style="margin-top:8px"><label for="a-date">Tarih</label>
          <input id="a-date" name="date" type="date" min="${addDayStr(dayStr(), 1)}" max="${addDayStr(dayStr(), 365)}"></div>
        <p class="small muted" data-a-hint>Sonraki arama: <b>${esc(relativeDay(addDays(g)))}</b></p>
      </fieldset>
      <div class="field"><label for="a-freq">Arama sıklığı</label>${freqSelectHTML(p, 'sfreq').replace('class="a-freq"', 'id="a-freq" class="a-freq"')}</div>
      ${p.stage === 'liste' ? '<p class="small muted"><i class="ti ti-arrow-right" aria-hidden="true"></i> Kaydedince aşaması <b>Temas</b> olur.</p>' : ''}
      <p class="error" id="a-error" role="alert"></p>
    </div>
    <footer class="sheet-foot talk-foot">
      <button type="button" class="btn btn-ghost" data-act="a-skipnote">Notsuz geç</button>
      <button class="btn btn-gold" type="submit"><i class="ti ti-check" aria-hidden="true"></i> Kaydet</button>
    </footer>
  </form>`;
  d.showModal();
}

// Sheet'teki seçime göre sonraki aramaya kalan gün
function sheetDays(form) {
  const p = state.prospects.find(x => x.id === form.dataset.id);
  const fv = form.querySelector('[name="sfreq"]')?.value;
  const g = fv ? +fv : freqOf({ ...p, extra: {} }, callSettings());
  const choice = form.querySelector('[name="next"]:checked')?.value || 'normal';
  if (choice === 'tarih') {
    const v = form.querySelector('[name="date"]')?.value;
    return v ? nextDays(v, g) : null;
  }
  return nextDays(choice, g);
}

function callSheetChange(form) {
  const choice = form.querySelector('[name="next"]:checked')?.value;
  const box = form.querySelector('[data-a-date]');
  if (box) box.hidden = choice !== 'tarih';
  const days = sheetDays(form);
  const hint = form.querySelector('[data-a-hint]');
  if (hint) hint.innerHTML = days ? `Sonraki arama: <b>${esc(relativeDay(addDays(days)))}</b>` : 'Bir tarih seç.';
}

// Kişiye özel sıklığı kaydet (extra'nın diğer alanları korunur; en güncel hâli okunup birleştirilir)
async function saveFreq(id, value) {
  const { data: row, error: e1 } = await supabase.from('prospects').select('extra').eq('id', id).single();
  if (e1) throw e1;
  const extra = { ...(row?.extra || {}) };
  const arama = { ...(extra.arama || {}) };
  if (value) arama.gun = +value; else delete arama.gun;
  if (Object.keys(arama).length) extra.arama = arama; else delete extra.arama;
  const { error } = await supabase.from('prospects').update({ extra }).eq('id', id);
  if (error) throw error;
  state.prospects = state.prospects.map(x => (x.id === id ? { ...x, extra } : x));
}

async function onFreqChange(target) {
  const id = target.dataset.id;
  target.disabled = true;
  try {
    await saveFreq(id, target.value);
    const p = state.prospects.find(x => x.id === id);
    toast(`${p?.full_name || 'Kişi'}: ${target.value ? freqLabel(+target.value).toLocaleLowerCase('tr-TR') : 'varsayılan sıklık'} aranacak.`);
    scheduleCalSync();
  } catch (err) { toast(trError(err)); }
  draw();
}

async function saveCall(form, withNote = true) {
  const id = form.dataset.id;
  const err = form.querySelector('#a-error');
  const days = sheetDays(form);
  if (!days) { err.textContent = 'Sonraki arama için bir tarih seç.'; return; }
  const summary = withNote ? form.elements.namedItem('summary').value.trim() : '';
  const p = state.prospects.find(x => x.id === id);
  const fv = form.querySelector('[name="sfreq"]')?.value || '';
  const btns = form.querySelectorAll('button'); btns.forEach(b => { b.disabled = true; });
  err.textContent = '';
  try {
    if (String(Math.round(+p?.extra?.arama?.gun) || '') !== fv) await saveFreq(id, fv);
    const { data, error } = await supabase.rpc('log_contact', {
      p_prospect: id, p_kind: 'arama', p_channel: 'Telefon', p_summary: summary || null, p_follow_days: days
    });
    if (error) throw error;
    const extra = state.prospects.find(x => x.id === id)?.extra;
    state.prospects = state.prospects.map(x => (x.id === id ? { ...data, extra: extra ?? data.extra } : x));
    state.arama.calls.push({ id, at: new Date().toISOString(), summary: summary || null });
    scheduleCalSync();
    el.querySelector('#i-dialog').close();
    draw();
    toast(`${data.full_name}: arama kaydedildi · Sonraki arama ${relativeDay(data.next_follow_up_at)}.`);
  } catch (e) {
    err.textContent = trError(e);
    btns.forEach(b => { b.disabled = false; });
  }
}

async function noAnswer(btn) {
  const id = btn.dataset.id;
  btn.disabled = true;
  const { data, error } = await supabase.rpc('log_contact', {
    p_prospect: id, p_kind: 'not', p_channel: 'Telefon', p_summary: NO_ANSWER_NOTE, p_follow_days: RETRY_DAYS
  });
  if (error) { btn.disabled = false; toast(trError(error)); return; }
  state.prospects = state.prospects.map(x => (x.id === id ? data : x));
  state.arama.noAnswer.push({ id, at: new Date().toISOString() });
  scheduleCalSync();
  draw();
  toast(`${data.full_name}: ${RETRY_DAYS} gün sonra tekrar listede.`);
}

function saveCallSettings(form) {
  const f = n => form.elements.namedItem(n)?.value;
  const s = normalizeSettings({ gunlukMax: f('gunlukMax'), siklik: Object.fromEntries(TEMP_CFG.map(x => [x.id, f('s_' + x.id)])) });
  const prevCal = callCal();
  const cal = normalizeCal({ on: !!form.elements.namedItem('cal_on')?.checked, at: f('cal_at') });
  try { localStorage.setItem(ARAMA_CFG, JSON.stringify(s)); localStorage.setItem(ARAMA_CAL, JSON.stringify(cal)); } catch { /* depolama kapalı */ }
  draw();
  toast('Arama ayarları kaydedildi.');
  if (cal.on || prevCal.on) syncCalendar();
}

function messageFromCall(id) {
  state.prospectId = id;
  state.tab = 'yaz';
  history.replaceState(null, '', '#/iletisim?tab=yaz');
  draw();
}

// ---------- Google Takvim: önümüzdeki 14 günün aranacakları ----------
// Plan call_plan tablosuna yazılır; mevcut takvim köprüsü (gcal_feed) 1 dakika içinde
// "NM Departmanı" takvimine her güne tek etkinlik olarak koyar ve hatırlatma kurar.
const ARAMA_CAL = 'nmd_arama_takvim';
let calTimer = null;

function callCal() {
  try { return normalizeCal(JSON.parse(localStorage.getItem(ARAMA_CAL) || 'null')); }
  catch { return normalizeCal(null); }
}

function calStatusText() {
  const c = state.arama.cal;
  if (c.status === 'ok') return `<br><i class="ti ti-check" aria-hidden="true"></i> Takvim güncellendi · ${esc(new Date(c.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }))} · ${c.days} gün`;
  if (c.status === 'off') return '<br>Takvim kapalı.';
  if (c.status === 'error') return `<br><span class="error">Takvim güncellenemedi: ${esc(c.error)}</span>`;
  return '';
}

function scheduleCalSync() {
  if (!callCal().on) return;
  clearTimeout(calTimer);
  calTimer = setTimeout(syncCalendar, 3000);
}

async function syncCalendar() {
  clearTimeout(calTimer);
  const a = state.arama;
  if (a.status !== 'ok' || !ctx?.org?.id) return;
  const cal = callCal();
  const doneIds = new Set([...a.calls, ...a.noAnswer].map(x => x.id));
  const plan = cal.on ? projectDays(state.prospects, { settings: callSettings(), doneIds, calledCount: a.calls.length, days: 14 }) : [];
  const { error } = await supabase.rpc('save_call_plan', { p_org: ctx.org.id, p_remind_at: cal.at, p_days: plan });
  a.cal = error ? { status: 'error', error: trError(error), at: Date.now(), days: 0 } : { status: cal.on ? 'ok' : 'off', error: '', at: Date.now(), days: plan.length };
  const box = el?.isConnected && el.querySelector('#a-cal-status');
  if (box) box.innerHTML = calStatusText();
}

// ---------- Etiketler: renkli etiketler, filtre ve düzenleme ----------
const TAG_PREF = 'nmd_etiketler';
function tagPrefs() {
  try { const v = JSON.parse(localStorage.getItem(TAG_PREF) || 'null'); return { colors: v?.colors || {}, extra: Array.isArray(v?.extra) ? v.extra : [], removed: Array.isArray(v?.removed) ? v.removed : [] }; }
  catch { return { colors: {}, extra: [], removed: [] }; }
}
function setTagPrefs(v) { try { localStorage.setItem(TAG_PREF, JSON.stringify(v)); } catch { /* depolama kapalı */ } }
const catalog = () => { const v = tagPrefs(); return tagCatalog(state.prospects, v.extra, v.removed); };

function tagStyle(name) { return `--tag:${tagColor(name, tagPrefs().colors)}`; }

function tagChipsHTML(p) {
  const tags = visibleTags(p);
  if (!tags.length) return '';
  return `<div class="a-tags">${tags.map(t => `<span class="a-tag" style="${tagStyle(t)}">${esc(t)}</span>`).join('')}</div>`;
}

function tagFilterHTML() {
  const cat = catalog().filter(t => t.count);
  if (!cat.length) return '';
  const cur = state.arama.tag;
  return `<div class="a-tagbar" role="group" aria-label="Etikete göre süz">
    <button class="a-tag sel ${cur ? '' : 'on'}" data-act="a-tagf" data-tag="" style="--tag:var(--navy-700)">Tümü</button>
    ${cat.map(t => `<button class="a-tag sel ${cur === t.name ? 'on' : ''}" data-act="a-tagf" data-tag="${esc(t.name)}" style="${tagStyle(t.name)}">${esc(t.name)} (${t.count})</button>`).join('')}
  </div>`;
}

// Filtre açıkken: o etiketli ve sırası gelmiş herkes (günlük sınır yok, en fazla 50)
function taggedDue(tag) {
  const a = state.arama;
  const doneIds = new Set([...a.calls, ...a.noAnswer].map(x => x.id));
  const r = todayList(state.prospects.filter(p => (p.tags || []).includes(tag)), { settings: { ...callSettings(), gunlukMax: 500 }, doneIds });
  return r.list.slice(0, 50);
}

function tagAdminHTML() {
  const cat = catalog();
  if (!cat.length) return '<p class="small muted">Henüz etiket yok.</p>';
  const colors = tagPrefs().colors;
  return cat.map(t => `<div class="a-tag-row">
    <span class="a-tag" style="${tagStyle(t.name)}">${esc(t.name)}</span><span class="small muted">${t.count} kişi</span>
    <select name="tagcolor" data-tag="${esc(t.name)}" aria-label="${esc(t.name)} rengi" class="a-color" style="color:${tagColor(t.name, colors)}">
      ${TAG_COLORS.map(c => `<option value="${c}" style="color:${c}" ${tagColor(t.name, colors) === c ? 'selected' : ''}>●</option>`).join('')}</select>
    ${t.system ? '' : `<button type="button" class="icon-btn" data-act="a-tag-ren" data-tag="${esc(t.name)}" aria-label="${esc(t.name)} adını değiştir"><i class="ti ti-pencil" aria-hidden="true"></i></button>
      <button type="button" class="icon-btn" data-act="a-tag-del" data-tag="${esc(t.name)}" aria-label="${esc(t.name)} etiketini sil"><i class="ti ti-trash" aria-hidden="true"></i></button>`}
  </div>`).join('');
}

function refreshTagAdmin() {
  const box = el?.querySelector('.a-tag-admin');
  if (box) box.innerHTML = tagAdminHTML();
}

function setTagColor(tag, color) {
  const v = tagPrefs();
  if (TAG_COLORS.includes(color)) v.colors[tag] = color;
  setTagPrefs(v);
  draw();
}

function addCatalogTag(btn) {
  const inp = btn.closest('form')?.elements.namedItem('newtag_cfg');
  const t = cleanTag(inp?.value);
  if (!t) return;
  if (HIDDEN_TAGS.includes(t)) { toast('Bu etiket kullanılamaz.'); return; }
  const v = tagPrefs();
  v.removed = v.removed.filter(x => x !== t);
  if (!v.extra.includes(t) && !catalog().some(x => x.name === t)) v.extra.push(t);
  setTagPrefs(v);
  inp.value = '';
  refreshTagAdmin();
  toast(`"${t}" etiketi eklendi. Kişilere kartlarındaki Etiket düğmesinden verebilirsin.`);
}

function tagSheet(id) {
  const p = state.prospects.find(x => x.id === id);
  if (!p) return;
  const mine = new Set(p.tags || []);
  const d = el.querySelector('#i-dialog');
  d.innerHTML = `<form data-form="atags" data-id="${p.id}" class="talk" novalidate>
    <header class="sheet-head">
      <div><h2 id="i-dialog-title">Etiketler</h2>
        <p class="small muted" style="margin:2px 0 0">${esc(p.full_name)}</p></div>
      <button type="button" class="icon-btn" data-act="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button>
    </header>
    <div class="sheet-body">
      <div class="a-tagbar">${catalog().map(t => `<label class="a-tag sel" style="${tagStyle(t.name)}"><input type="checkbox" name="tag" value="${esc(t.name)}" ${mine.has(t.name) ? 'checked' : ''}>${esc(t.name)}</label>`).join('') || '<p class="small muted">Henüz etiket yok, aşağıdan ekle.</p>'}</div>
      <div class="field" style="margin-top:12px"><label for="a-newtag">Yeni etiket</label>
        <input id="a-newtag" name="newtag" maxlength="30" autocomplete="off" placeholder="Ör. Komşular"></div>
      <p class="small muted">En fazla ${MAX_TAGS} etiket. Kazanım'daki aday etiketleriyle aynıdır.</p>
      <p class="error" id="a-tag-error" role="alert"></p>
    </div>
    <footer class="sheet-foot">
      <button type="button" class="btn btn-ghost" data-act="close">Vazgeç</button>
      <button class="btn btn-gold" type="submit"><i class="ti ti-check" aria-hidden="true"></i> Kaydet</button>
    </footer>
  </form>`;
  d.showModal();
}

async function saveTags(form) {
  const id = form.dataset.id;
  const err = form.querySelector('#a-tag-error');
  const chosen = [...form.querySelectorAll('[name="tag"]:checked')].map(x => x.value);
  const extra = cleanTag(form.elements.namedItem('newtag')?.value);
  if (extra && HIDDEN_TAGS.includes(extra)) { err.textContent = 'Bu etiket kullanılamaz.'; return; }
  const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
  try {
    // En güncel etiketleri oku: gizli etiketler ("!") ve listede görünmeyenler korunur
    const { data: row, error: e1 } = await supabase.from('prospects').select('tags').eq('id', id).single();
    if (e1) throw e1;
    const shown = new Set(catalog().map(t => t.name));
    let tags = (row?.tags || []).filter(t => HIDDEN_TAGS.includes(t) || !shown.has(t));
    for (const t of chosen) tags = toggleTag(tags, t);
    if (extra && !tags.includes(extra)) tags = toggleTag(tags, extra);
    if (chosen.length + (extra ? 1 : 0) > MAX_TAGS) toast(`En fazla ${MAX_TAGS} etiket kaydedildi.`);
    const { error } = await supabase.from('prospects').update({ tags }).eq('id', id);
    if (error) throw error;
    state.prospects = state.prospects.map(x => (x.id === id ? { ...x, tags } : x));
    if (extra) { const v = tagPrefs(); v.extra = v.extra.filter(t => t !== extra); setTagPrefs(v); }
    el.querySelector('#i-dialog').close();
    draw();
    scheduleCalSync();
    toast('Etiketler kaydedildi.');
  } catch (e) { err.textContent = trError(e); btn.disabled = false; }
}

// Etiketi tüm kişilerde yeniden adlandır / kaldır (yalnızca kendi adayların; tek tek güncellenir)
async function retagAll(from, to) {
  const { data, error } = await fetchAll(() => supabase.from('prospects').select('id, tags').contains('tags', [from]).is('deleted_at', null));
  if (error) throw error;
  let n = 0;
  for (const r of data) {
    const tags = renameTag(r.tags, from, to);
    const { error: e2 } = await supabase.from('prospects').update({ tags }).eq('id', r.id);
    if (e2) throw e2;
    state.prospects = state.prospects.map(x => (x.id === r.id ? { ...x, tags } : x));
    n++;
  }
  return n;
}

async function renameTagEverywhere(tag) {
  if (SYSTEM_TAGS.includes(tag)) return;
  const to = cleanTag(prompt(`"${tag}" etiketinin yeni adı:`, tag) || '');
  if (!to || to === tag) return;
  if (HIDDEN_TAGS.includes(to) || SYSTEM_TAGS.includes(to)) { toast('Bu ad kullanılamaz.'); return; }
  try {
    const n = await retagAll(tag, to);
    const v = tagPrefs();
    if (v.colors[tag]) { v.colors[to] = v.colors[to] || v.colors[tag]; delete v.colors[tag]; }
    v.extra = v.extra.map(t => (t === tag ? to : t));
    if (!v.removed.includes(tag)) v.removed.push(tag);
    v.removed = v.removed.filter(t => t !== to);
    setTagPrefs(v);
    if (state.arama.tag === tag) state.arama.tag = to;
    refreshTagAdmin(); scheduleCalSync();
    toast(`"${tag}" → "${to}" (${n} kişi).`);
  } catch (e) { toast(trError(e)); refreshTagAdmin(); }
}

async function deleteTagEverywhere(tag) {
  if (SYSTEM_TAGS.includes(tag)) return;
  const n0 = catalog().find(t => t.name === tag)?.count || 0;
  if (!confirm(`"${tag}" etiketi silinsin mi?${n0 ? ` ${n0} kişiden kaldırılacak; kişiler silinmez.` : ''}`)) return;
  try {
    const n = n0 ? await retagAll(tag, '') : 0;
    const v = tagPrefs();
    delete v.colors[tag]; v.extra = v.extra.filter(t => t !== tag);
    if (!v.removed.includes(tag)) v.removed.push(tag);
    setTagPrefs(v);
    if (state.arama.tag === tag) state.arama.tag = '';
    refreshTagAdmin(); scheduleCalSync();
    toast(`"${tag}" etiketi silindi${n ? ` (${n} kişiden kaldırıldı)` : ''}.`);
  } catch (e) { toast(trError(e)); refreshTagAdmin(); }
}
