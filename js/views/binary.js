// Ekip → Binary ağaç: sol/sağ kollu ekip haritası, kişi kartı (bonus dilimi, QV/CV), notlar ve AI strateji sohbeti.
// Veriler yalnızca bu kullanıcıya görünür (binary_nodes / binary_notes, RLS).
import { supabase } from '../supabase.js';
import { esc, toast, trError } from '../ui.js';
import { waAttrs } from '../wa.js';
import { aiChat, aiAvailable } from '../ai/client.js';
import { TIERS, SIDES, NODE_STATUS, tierOf, nextTier, estBonus, rootOf, childrenOf, descendants,
  legCount, legMembers, suggestSide, pathTo, wouldCycle, unplaced, suggestSlot, aiContext,
  activeDays, activeState, activeLabel, renewedUntil, expiringSoon, countdown, isActive, untilDate, matchCandidates } from '../ekip/binary.js';

const CAREERS = ['Guest', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'];
const QUICK = [
  'Bu kişi için 30 günlük gelişim planı çıkar',
  'Bir sonraki bonus dilimine nasıl taşırım?',
  'Yeni gelen kişiyi hangi kola yerleştirmeliyim?',
  'Ona göndereceğim kısa, motive edici bir WhatsApp mesajı yaz'
];
const CHAT_KEY = id => `nmd_bn_chat_${id}`;
const fmt = v => (Number(v) || 0).toLocaleString('tr-TR');
const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toLocaleUpperCase('tr-TR');
const int = v => (v === '' || v == null ? null : Math.max(0, Math.round(Number(v)) || 0));
// AI yanıtı: önce kaçış, sonra yalnızca **kalın**
const rich = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

// Saatli bitiş ↔ datetime-local alanı
const toLocalInput = v => { const d = untilDate(v); if (!d) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const fmtUntil = v => { const d = untilDate(v); return d ? d.toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : ''; };

let el, ctx, team, b, tick;

export async function mountBinary(target, context, teamList) {
  el = target; ctx = context; team = teamList || [];
  b = { nodes: [], notes: new Map(), open: new Set(), zoom: 1, cur: null, tab: 'info', busy: false, ai: null, invites: new Map() };
  el.innerHTML = '<div class="card empty"><p class="muted">Ağaç yükleniyor…</p></div>';
  const error = await fetchNodes();
  if (error) { el.innerHTML = `<div class="card empty"><p>${esc(trError(error))}</p></div>`; return; }
  b.open = new Set(b.nodes.filter(x => childrenOf(b.nodes, x.id).length && pathTo(b.nodes, x.id).length < 4).map(x => x.id));
  el.onclick = onClick; el.onsubmit = onSubmit; el.oninput = onInput;
  draw(true);
}

async function fetchNodes() {
  const [{ data, error }, inv] = await Promise.all([
    supabase.from('binary_nodes').select('*').eq('org_id', ctx.org.id).eq('owner_id', ctx.user.id).order('created_at'),
    isLead() ? supabase.from('invitations').select('id, code, uses, max_uses, expires_at, revoked, binary_node_id')
      .eq('org_id', ctx.org.id).eq('created_by', ctx.user.id).not('binary_node_id', 'is', null).order('created_at', { ascending: false })
      : Promise.resolve({ data: [] })
  ]);
  if (!error) b.nodes = data;
  b.invites = new Map();
  for (const i of inv.data || []) if (!b.invites.has(i.binary_node_id) && inviteOpen(i)) b.invites.set(i.binary_node_id, i);
  return error;
}
const isLead = () => ['owner', 'leader'].includes(ctx.membership?.role);
const inviteOpen = i => !i.revoked && i.uses < i.max_uses && new Date(i.expires_at) > new Date();
const inviteUrl = code => `${location.origin}${location.pathname}#/davet/${code}`;
const inviteText = (x, code) => `Merhaba ${String(x.full_name || '').split(' ')[0]}, ekibimizin çalışma uygulaması NM Departmanı'na seni davet ediyorum. `
  + `Eğitimler, takip araçları ve ekip programı burada. Bu linkten katılabilirsin: ${inviteUrl(code)}`;
const period = () => rootOf(b.nodes)?.active_period || 30;

// ====================================================================
// Çizim
function draw(centerTree = false) {
  const root = rootOf(b.nodes);
  const waiting = unplaced(team, b.nodes).filter(m => !(root && m.user_id === ctx.user.id && !root.member_user_id));
  if (!root) {
    el.innerHTML = `<div class="card empty"><i class="ti ti-binary-tree-2" aria-hidden="true"></i><h2>Binary ağacını kur</h2>
      <p class="muted">En tepeye seni koyalım. Sonra davet ettiğin herkesi sol ya da sağ kola yerleştir; her kişinin bonus dilimi, notları ve AI strateji sohbeti olur.</p>
      <button class="btn btn-gold" data-bn="start">Ağacı başlat</button></div>${dialogShell()}`;
    return;
  }
  el.innerHTML = `
    <div class="grid grid-stats" style="margin-bottom:14px">
      ${mini('Ağaçta', b.nodes.length, 'kişi')}${mini('Sol kol', legCount(b.nodes, root.id, 'L'), 'kişi')}
      ${mini('Sağ kol', legCount(b.nodes, root.id, 'R'), 'kişi')}${mini('Bekleyen', waiting.length, 'yerleştirilecek üye')}
      ${mini('Aktiflik', expiringSoon(b.nodes).length, '7 gün içinde bitecek')}${mini('Aktif değil', b.nodes.filter(x => activeState(activeDays(x)) === 'off').length, 'aktifliği bitmiş')}
    </div>
    ${(() => {
      const soon = expiringSoon(b.nodes), off = b.nodes.filter(x => activeState(activeDays(x)) === 'off');
      if (!soon.length && !off.length) return '';
      return `<section class="card bt-wait"><h2><i class="ti ti-hourglass" aria-hidden="true"></i> Aktiflik takibi</h2>
        <p class="small muted">Aktifliği yaklaşan ya da biten kişiler. Karta dokun, durumu konuş; sipariş verdiyse "Aktiflik yenilendi" de.</p>
        <div class="chips">${[...soon, ...off].map(x => { const d = activeDays(x);
          return `<button class="chip bt-ac-${activeState(d)}" data-bn="open" data-id="${esc(x.id)}">${esc(x.full_name)} · ${d < 0 ? 'bitti' : d === 0 ? 'bugün' : d + ' gün'}</button>`; }).join('')}</div></section>`;
    })()}
    ${waiting.length ? `<section class="card bt-wait"><h2><i class="ti ti-user-question" aria-hidden="true"></i> Yerleştirilmeyi bekleyenler</h2>
      <p class="small muted">Davetinle uygulamaya katılan bu kişiler henüz ağaçta değil.</p>
      <div class="chips">${waiting.map(m => { const hit = matchCandidates(m, b.nodes).length;
        return `<button class="chip${hit ? ' bt-hit' : ''}" data-bn="place" data-user="${esc(m.user_id)}">
        <i class="ti ${hit ? 'ti-link' : 'ti-plus'}" aria-hidden="true"></i>${esc(m.full_name || 'İsimsiz')}${hit ? ' · ağaçta olabilir' : ''}</button>`; }).join('')}</div></section>` : ''}
    ${(() => { const c = countdown(root), d = activeDays(root);
      return `<div class="bt-timer ${c ? 'bt-ac-' + activeState(d) : root.active_until ? 'bt-ac-off' : ''}" role="timer">
        <i class="ti ti-clock-hour-4" aria-hidden="true"></i><span>Aktifliğin</span>
        <b id="bt-count">${c ? c.text : root.active_until ? 'Bitti' : '—'}</b>
        <small>${c ? 'gün : saat : dk : sn' : root.active_until ? 'Sipariş verdiysen yenile' : 'Kendi kartından bitişi gir'}</small>
        <button class="btn btn-ghost sm" data-bn="open" data-id="${esc(root.id)}">${root.active_until ? 'Güncelle' : 'Gir'}</button></div>`; })()}
    <div class="toolbar bt-bar">
      <form class="bt-search" data-form="bn-search" role="search"><i class="ti ti-search" aria-hidden="true"></i>
        <input name="q" placeholder="İsim veya User ID ara" aria-label="Ağaçta ara" list="bt-names" autocomplete="off"></form>
      <datalist id="bt-names">${b.nodes.map(x => `<option value="${esc(x.full_name)}">`).join('')}</datalist>
      <button class="btn btn-gold" data-bn="add"><i class="ti ti-user-plus" aria-hidden="true"></i> Kişi ekle</button>
      <button class="icon-btn" data-bn="zoom" data-d="-1" aria-label="Uzaklaştır"><i class="ti ti-zoom-out" aria-hidden="true"></i></button>
      <button class="icon-btn" data-bn="zoom" data-d="1" aria-label="Yakınlaştır"><i class="ti ti-zoom-in" aria-hidden="true"></i></button>
      <button class="btn btn-ghost" data-bn="all">${allOpen() ? 'Tümünü kapa' : 'Tümünü aç'}</button>
      <button class="btn btn-ghost" data-bn="period" title="Aktiflik yenilendiğinde eklenecek gün"><i class="ti ti-hourglass" aria-hidden="true"></i> Aktiflik: ${period()} gün</button>
    </div>
    <div class="bt-wrap" id="bt-wrap"><div class="bt-tree" style="zoom:${b.zoom}"><ul>${nodeHTML(root)}</ul></div></div>
    <p class="small muted" style="margin-top:10px"><i class="ti ti-lock" aria-hidden="true"></i>
      Bu ağaç, notlar ve rakamlar yalnızca sana görünür. Karta dokun: bilgi, notlar ve AI strateji. ▾ düğmesi alt ekibi açar.</p>
    ${dialogShell()}`;
  clearInterval(tick);
  if (root.active_until) tick = setInterval(() => {
    const out = el.querySelector('#bt-count'); if (!out) { clearInterval(tick); return; }
    const c = countdown(rootOf(b.nodes)); out.textContent = c ? c.text : 'Bitti';
  }, 1000);
  if (centerTree) requestAnimationFrame(() => { const w = el.querySelector('#bt-wrap'); if (w) w.scrollLeft = (w.scrollWidth - w.clientWidth) / 2; });
}
const mini = (label, value, hint) => `<div class="card stat"><div class="label">${esc(label)}</div>
  <div class="value">${esc(value)}</div><div class="hint">${esc(hint)}</div></div>`;
const dialogShell = () => '<dialog id="bt-dialog" class="sheet bt-sheet" aria-labelledby="bt-title"></dialog>';
const allOpen = () => b.nodes.filter(x => childrenOf(b.nodes, x.id).length).every(x => b.open.has(x.id));

function nodeHTML(x) {
  const t = tierOf(x.entry_qv), kids = childrenOf(b.nodes, x.id), open = b.open.has(x.id);
  const up = !/^guest$/i.test(x.career || 'Guest'), on = isActive(x), d = activeDays(x);
  let h = `<li><button class="bt-card${up ? ' up' : ''}${x.member_user_id === ctx.user.id ? ' me' : ''}" data-bn="open" data-id="${esc(x.id)}" id="bt-${esc(x.id)}">
      ${t ? `<span class="bt-pc">%${t.p}</span>` : ''}
      <span class="bt-av ${on ? 'on' : 'off'}" title="${on ? 'Aktif' : 'Aktif değil'}">${esc(initials(x.full_name))}</span>
      <span class="bt-nm">${esc(x.full_name)}${x.one_more_id ? ` - ${esc(x.one_more_id)}` : ''}</span>
      <span class="bt-kv"><small>TEAM QV</small>${fmt(x.left_qv)} / ${fmt(x.right_qv)}</span>
      <span class="bt-kv"><small>CAREER</small>${esc(x.career || 'Guest')}</span>
      ${d == null ? '' : `<span class="bt-act bt-ac-${activeState(d)}" title="${esc(activeLabel(d))}"><i class="ti ti-hourglass" aria-hidden="true"></i>${d < 0 ? 'Bitti' : d === 0 ? 'Bugün' : d + ' gün'}</span>`}</button>
    <button class="bt-tg" data-bn="toggle" data-id="${esc(x.id)}" aria-expanded="${open}"
      aria-label="${esc(x.full_name)} alt ekibini ${open ? 'kapat' : 'aç'}">${open ? '▴' : '▾'} ${kids.length ? descendants(b.nodes, x.id).length : '+'}</button>`;
  // One More ofisindeki gibi: kişinin altında Sol / Sağ kol işareti, her kolun altında o koldaki kişiler
  if (open) h += '<ul>' + ['L', 'R'].map(s => {
    const m = legMembers(b.nodes, x.id, s);
    return `<li><span class="bt-leg ${s === 'L' ? 'l' : 'r'}" title="${SIDES[s]} kol: ${legCount(b.nodes, x.id, s)} kişi">
        <i class="ti ${s === 'L' ? 'ti-arrow-down-left' : 'ti-arrow-down-right'}" aria-hidden="true"></i><small>${s === 'L' ? 'SOL' : 'SAĞ'}</small></span>
      <ul>${m.map(nodeHTML).join('')}<li><button class="bt-slot" data-bn="add" data-parent="${esc(x.id)}" data-side="${s}" aria-label="${esc(x.full_name)} ${SIDES[s].toLowerCase()} koluna ekle">
        <i class="ti ti-plus" aria-hidden="true"></i>${m.length ? '' : SIDES[s] + ' boş'}</button></li></ul></li>`;
  }).join('') + '</ul>';
  return h + '</li>';
}

// ====================================================================
// Kişi penceresi
const dlg = () => el.querySelector('#bt-dialog');
function showNode(id, tab = 'info') {
  b.cur = id; b.tab = tab;
  const d = dlg(); paintSheet(); if (!d.open) d.showModal();
}

function sheetHead(title, sub, tabs = true) {
  return `<header class="sheet-head bt-head"><div><h2 id="bt-title">${esc(title)}</h2><p class="small">${esc(sub)}</p></div>
    <button type="button" class="icon-btn" data-bn="close" aria-label="Kapat"><i class="ti ti-x" aria-hidden="true"></i></button></header>
    ${tabs ? `<div class="seg bt-tabs" role="tablist">${[['info', 'Bilgi', 'ti-id'], ['notes', 'Notlar', 'ti-notes'], ['ai', 'Strateji AI', 'ti-sparkles']]
      .map(([k, l, i]) => `<button role="tab" data-bn="tab" data-t="${k}" aria-selected="${b.tab === k}"><i class="ti ${i}" aria-hidden="true"></i>${l}</button>`).join('')}</div>` : ''}`;
}

async function paintSheet() {
  const x = b.nodes.find(n => n.id === b.cur); if (!x) return;
  const sp = b.nodes.find(n => n.id === x.parent_id);
  const sub = [x.one_more_id && 'ID ' + x.one_more_id, x.career || 'Guest', sp ? `${sp.full_name} › ${SIDES[x.side]} kol` : 'Ağacın tepesi'].filter(Boolean).join(' · ');
  const d = dlg();
  if (b.tab === 'info') d.innerHTML = sheetHead(x.full_name, sub) + `<div class="sheet-body">${infoHTML(x)}</div>`;
  if (b.tab === 'notes') { d.innerHTML = sheetHead(x.full_name, sub) + '<div class="sheet-body"><p class="muted small">Yükleniyor…</p></div>';
    const notes = await loadNotes(x.id); if (b.cur !== x.id || b.tab !== 'notes') return;
    d.querySelector('.sheet-body').innerHTML = notesHTML(x, notes); }
  if (b.tab === 'ai') { d.innerHTML = sheetHead(x.full_name, sub) + `<div class="sheet-body bt-chat-body">${chatHTML(x)}</div>
    <form class="sheet-foot bt-cin" data-form="bn-chat"><textarea name="q" rows="1" maxlength="1500" placeholder="Bu kişi için stratejini sor…" aria-label="Soru"></textarea>
      <button class="btn btn-primary" type="submit" ${b.busy ? 'disabled' : ''}><i class="ti ti-send" aria-hidden="true"></i></button></form>`;
    scrollChat();
    if (b.ai === null) aiAvailable().then(ok => { b.ai = ok; if (!ok && b.tab === 'ai') paintSheet(); }); }
}

function infoHTML(x) {
  const t = tierOf(x.entry_qv), nx = nextTier(x.entry_qv), est = estBonus(x);
  const kids = childrenOf(b.nodes, x.id), sp = b.nodes.find(n => n.id === x.parent_id);
  return `<div class="bt-hero"><b>${t ? '%' + t.p : '—'}</b><div>${t
      ? `<strong>${t.qv} QV dilimi</strong><br>Takım bonusu oranı`
      : `Henüz bonus dilimine girmedi<br>Giriş QV: ${x.entry_qv == null ? 'girilmedi' : fmt(x.entry_qv)}`}</div></div>
    <div class="bt-lad">${TIERS.map(y => `<div class="${t && y.qv === t.qv ? 'on' : t && y.qv < t.qv ? 'done' : ''}"><b>%${y.p}</b>${y.qv} QV</div>`).join('')}</div>
    <p class="small muted">${nx ? `Sonraki dilim <strong>%${nx.p}</strong> için <strong>+${fmt(nx.qv - (Number(x.entry_qv) || 0))} QV</strong> gerekli.` : 'En üst dilimde (%19).'}</p>
    <div class="bt-grid">
      <div class="bt-box l"><small>Sol takım QV</small><b>${fmt(x.left_qv)}</b></div><div class="bt-box r"><small>Sağ takım QV</small><b>${fmt(x.right_qv)}</b></div>
      <div class="bt-box"><small>Sol kol</small><b>${legCount(b.nodes, x.id, 'L')} kişi</b></div><div class="bt-box"><small>Sağ kol</small><b>${legCount(b.nodes, x.id, 'R')} kişi</b></div>
    </div>
    <p class="bt-est">${est ? `Tahmini takım bonusu: zayıf kol ${fmt(est.weak)} CV × %${est.p} = <strong>$${est.usd.toLocaleString('tr-TR')}</strong>`
      : 'Sol/sağ CV ve giriş QV girersen tahmini takım bonusu burada hesaplanır.'}</p>
    ${(() => { const d = activeDays(x), st = activeState(d);
      return `<div class="bt-active ${st ? 'bt-ac-' + st : ''}"><div><i class="ti ti-hourglass" aria-hidden="true"></i> <strong>${esc(activeLabel(d))}</strong>
        ${x.active_until ? `<span class="small">Bitiş: ${esc(fmtUntil(x.active_until))}${countdown(x) ? ' · kalan ' + countdown(x).text : ''}</span>` : '<span class="small">Bitişi Düzenle\'den gir (One More\'daki sayaca bak) ya da yenile.</span>'}</div>
        <button class="btn btn-ghost sm" data-bn="renew" data-id="${esc(x.id)}">Aktiflik yenilendi (+${period()} gün)</button></div>`; })()}
    <dl class="bt-dl"><dt>User ID</dt><dd>${esc(x.one_more_id || '—')}</dd>
      <dt>Sponsor</dt><dd>${sp ? esc(sp.full_name) + ' (' + SIDES[x.side] + ')' : '—'}</dd>
      <dt>Durum</dt><dd>${esc(NODE_STATUS[x.status] || x.status)}</dd>
      <dt>Telefon</dt><dd>${esc(x.phone || '—')}</dd>
      <dt>Katılım</dt><dd>${x.joined_on ? esc(new Date(x.joined_on).toLocaleDateString('tr-TR')) : '—'}</dd>
      <dt>Uygulamada</dt><dd>${x.member_user_id ? `Evet, ekip üyesi · <a href="#/profil/${esc(x.member_user_id)}">Profili aç</a>${x.member_user_id !== ctx.user.id ? ` <button class="btn btn-ghost sm" data-bn="unlink" data-id="${esc(x.id)}">Eşleşmeyi kaldır</button>` : ''}` : 'Hayır (elle eklendi)'}</dd>
      <dt>Doğrudan alt</dt><dd>${kids.length ? kids.map(k => `<button class="chip" data-bn="open" data-id="${esc(k.id)}">${esc(k.full_name)}</button>`).join(' ') : '—'}</dd></dl>
    ${memberStats(x)}${inviteBox(x)}${linkBox(x)}
    <div class="bt-acts"><button class="btn btn-primary" data-bn="edit" data-id="${esc(x.id)}"><i class="ti ti-edit" aria-hidden="true"></i> Düzenle</button>
      <button class="btn btn-ghost" data-bn="ins" data-mode="ust" data-id="${esc(x.id)}"><i class="ti ti-arrow-bar-to-up" aria-hidden="true"></i> Üstüne ekle</button>
      ${['L', 'R'].map(s => `<button class="btn btn-ghost" data-bn="add" data-parent="${esc(x.id)}" data-side="${s}">+ ${s === 'L' ? 'Sol' : 'Sağ'} kola ekle</button>`
        + (legMembers(b.nodes, x.id, s).length ? `<button class="btn btn-ghost" data-bn="ins" data-mode="alt" data-side="${s}" data-id="${esc(x.id)}"><i class="ti ti-arrow-bar-to-down" aria-hidden="true"></i> ${s === 'L' ? 'Sol' : 'Sağ'} kola araya ekle</button>` : '')).join('')}
      ${kids.length ? '' : `<button class="btn btn-ghost" data-bn="del" data-id="${esc(x.id)}"><i class="ti ti-trash" aria-hidden="true"></i> Sil</button>`}</div>`;
}

// Eşleşmiş üyenin uygulamadaki çalışması (Ekip ekranındaki sayılar)
function memberStats(x) {
  const m = x.member_user_id && x.member_user_id !== ctx.user.id && team.find(y => y.user_id === x.member_user_id);
  if (!m || m.contacts_7d == null) return '';
  const last = m.last_activity_at ? new Date(m.last_activity_at).toLocaleDateString('tr-TR') : '—';
  return `<div class="bt-mstats"><span class="small muted">Uygulamada son 7 gün</span><dl>
    <div><dt>Temas</dt><dd>${m.contacts_7d}</dd></div><div><dt>Davet</dt><dd>${m.invites_7d}</dd></div>
    <div><dt>Sunum</dt><dd>${m.presentations_7d}</dd></div><div><dt>Akademi</dt><dd>${m.academy_done}</dd></div>
    <div><dt>Son temas</dt><dd>${esc(last)}</dd></div></dl></div>`;
}

// Elle eklenmiş kartı uygulamaya katılmış bir üyeyle eşleştir (en olası isim önce)
const waitingMembers = () => unplaced(team, b.nodes).filter(m => m.user_id !== ctx.user.id);
// Karttan davet: link bu karta bağlı; kişi katılınca kart otomatik ona bağlanır
function inviteBox(x) {
  if (x.member_user_id || !isLead()) return '';
  const i = b.invites?.get(x.id);
  if (!i) return `<div class="bt-invite"><div><i class="ti ti-send" aria-hidden="true"></i> <b>Uygulamaya davet et</b>
      <span class="small muted">Link bu karta bağlı: ${esc(x.full_name)} katıldığı an ağaçtaki yeri otomatik belli olur.</span></div>
      <button class="btn btn-gold sm" data-bn="invite" data-id="${esc(x.id)}"><i class="ti ti-link-plus" aria-hidden="true"></i> Davet linki oluştur</button></div>`;
  return `<div class="bt-invite sent"><div><i class="ti ti-clock" aria-hidden="true"></i> <b>Davet gönderildi, katılım bekleniyor</b>
      <span class="small muted">Link ${esc(new Date(i.expires_at).toLocaleDateString('tr-TR'))} tarihine kadar geçerli, tek kişilik.</span></div>
    <div class="bt-invite-acts"><a class="btn btn-ghost sm" ${waAttrs(x.phone || '', inviteText(x, i.code))}><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp${x.phone ? '' : ' (numara seç)'}</a>
      <button class="btn btn-ghost sm" data-bn="invite-copy" data-id="${esc(x.id)}"><i class="ti ti-copy" aria-hidden="true"></i> Linki kopyala</button>
      <button class="btn btn-ghost sm" data-bn="invite-cancel" data-id="${esc(x.id)}">İptal et</button></div></div>`;
}

async function createInvite(id) {
  const { data, error } = await supabase.from('invitations')
    .insert({ org_id: ctx.org.id, role: 'member', max_uses: 1, binary_node_id: id }).select().single();
  if (error) { toast(trError(error)); return; }
  b.invites.set(id, data); showNode(id, 'info');
  const x = b.nodes.find(n => n.id === id);
  try { await navigator.clipboard.writeText(inviteText(x, data.code)); toast('Davet linki hazır ve mesajıyla birlikte kopyalandı. WhatsApp ile gönderebilirsin.'); }
  catch { toast('Davet linki hazır. WhatsApp düğmesiyle gönderebilirsin.'); }
}

function linkBox(x) {
  if (x.member_user_id) return '';
  const w = waitingMembers();
  if (!w.length) return '';
  const ranked = [...w].sort((a, b2) => matchCandidates(b2, [x]).length - matchCandidates(a, [x]).length);
  return `<div class="bt-link"><label for="bt-lk"><i class="ti ti-link" aria-hidden="true"></i> Uygulamadaki üyeyle eşleştir</label>
    <div class="bt-link-row"><select id="bt-lk">${ranked.map(m => `<option value="${esc(m.user_id)}">${esc(m.full_name || 'İsimsiz')}${matchCandidates(m, [x]).length ? ' (isim eşleşiyor)' : ''}</option>`).join('')}</select>
    <button class="btn btn-gold sm" data-bn="link-sel" data-id="${esc(x.id)}">Eşleştir</button></div></div>`;
}

// Bekleyen üyeye dokununca: ağaçta aynı isimde kart varsa önce onu sor, yoksa yeni kart formu
function placeMember(m) {
  const hits = matchCandidates(m, b.nodes);
  if (!hits.length) { const s = suggestSlot(b.nodes, m);
    formView(null, { parentId: s.parentId, side: s.side, name: m.full_name || '', career: m.career_level || 'Guest', userId: m.user_id }); return; }
  const d = dlg();
  d.innerHTML = `${sheetHead(m.full_name || 'Yeni üye', 'Bu kişi ağaçta zaten olabilir', false)}
    <div class="sheet-body"><p>Uygulamaya katılan <b>${esc(m.full_name || 'üye')}</b>, ağaçtaki şu kart mı? Eşleştirirsen yeni kart açılmaz; mevcut kart onun hesabına bağlanır.</p>
      <div class="bt-cands">${hits.map(n => { const sp = b.nodes.find(y => y.id === n.parent_id);
        return `<button class="bt-cand" data-bn="link" data-id="${esc(n.id)}" data-user="${esc(m.user_id)}">
          <span class="bt-av ${isActive(n) ? 'on' : 'off'}">${esc(initials(n.full_name))}</span>
          <span><b>${esc(n.full_name)}</b><small>${n.one_more_id ? 'ID ' + esc(n.one_more_id) + ' · ' : ''}${sp ? esc(sp.full_name) + ' › ' + SIDES[n.side] + ' kol' : 'Ağacın tepesi'}</small></span>
          <span class="btn btn-gold sm">Evet, bu</span></button>`; }).join('')}</div></div>
    <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-bn="place-new" data-user="${esc(m.user_id)}">Hayır, yeni kart aç</button></footer>`;
  if (!d.open) d.showModal();
}

async function linkNode(nodeId, userId) {
  const { error } = await supabase.from('binary_nodes').update({ member_user_id: userId }).eq('id', nodeId);
  if (error) { toast(trError(error)); return; }
  const n = b.nodes.find(y => y.id === nodeId); if (n) n.member_user_id = userId;
  draw(); showNode(nodeId, 'info'); toast('Eşleştirildi. Kart artık uygulamadaki üyeye bağlı.');
}

function notesHTML(x, notes) {
  return `<form data-form="bn-note" data-id="${esc(x.id)}">
      <div class="field"><label for="bt-nt">Yeni not</label><textarea id="bt-nt" name="body" rows="3" maxlength="2000"
        placeholder="Görüşme, hedef, ihtiyaç, takip tarihi…"></textarea></div>
      <button class="btn btn-primary" type="submit">Notu ekle</button></form>
    <div class="bt-notes">${notes.map(nt => `<div class="bt-note"><small><span>${esc(new Date(nt.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }))}</span>
      <button class="icon-btn sm" data-bn="del-note" data-id="${esc(nt.id)}" aria-label="Notu sil"><i class="ti ti-trash" aria-hidden="true"></i></button></small>${esc(nt.body)}</div>`).join('')
      || '<p class="small muted">Henüz not yok. Notlar AI stratejisine de bağlam olarak gider.</p>'}</div>`;
}

function chatHTML(x) {
  const msgs = getChat(x.id);
  return `${b.ai === false ? '<p class="bt-note">AI henüz kurulmadı. Ayarlar → AI asistan bölümünden anahtar ekleyebilirsin.</p>' : ''}
    <p class="small muted">Bu sohbet ${esc(x.full_name)} kartındaki bilgileri, notları ve tüm ağacı bilir. Telefon numarası gönderilmez; sohbet yalnızca bu cihazda saklanır.</p>
    <div class="bt-qp">${QUICK.map((q, i) => `<button class="chip" data-bn="quick" data-i="${i}" ${b.busy ? 'disabled' : ''}>${esc(q)}</button>`).join('')}</div>
    <div class="bt-chat">${msgs.map(m => `<div class="bt-msg ${m.role === 'user' ? 'u' : 'a'}">${m.role === 'user' ? esc(m.content) : rich(m.content)}</div>`).join('')}
      ${b.busy && b.busy === x.id ? '<div class="bt-msg a muted">Düşünüyor…</div>' : ''}</div>
    ${msgs.length ? '<button class="btn btn-ghost sm" data-bn="clear-chat">Sohbeti temizle</button>' : ''}`;
}
const scrollChat = () => { const s = dlg()?.querySelector('.bt-chat-body'); if (s) s.scrollTop = s.scrollHeight; };

function getChat(id) { try { return JSON.parse(localStorage.getItem(CHAT_KEY(id)) || '[]'); } catch { return []; } }
function setChat(id, msgs) { try { localStorage.setItem(CHAT_KEY(id), JSON.stringify(msgs.slice(-40))); } catch { /* depolama dolu */ } }

async function loadNotes(id) {
  if (b.notes.has(id)) return b.notes.get(id);
  const { data, error } = await supabase.from('binary_notes').select('*').eq('node_id', id).order('created_at', { ascending: false }).limit(200);
  if (error) { toast(trError(error)); return []; }
  b.notes.set(id, data); return data;
}

async function ask(text) {
  const x = b.nodes.find(n => n.id === b.cur);
  text = String(text || '').trim();
  if (!x || !text || b.busy) return;
  b.busy = x.id;
  const msgs = [...getChat(x.id), { role: 'user', content: text }];
  setChat(x.id, msgs); paintSheet();
  try {
    const notes = await loadNotes(x.id);
    const reply = await aiChat({ system: aiContext(x, b.nodes, notes, ctx.profile?.full_name || ''),
      messages: msgs.slice(-12).map(m => ({ role: m.role, content: m.content })), maxTokens: 900 });
    setChat(x.id, [...msgs, { role: 'assistant', content: reply }]);
  } catch (e) {
    setChat(x.id, msgs.slice(0, -1)); toast(e.message || 'Yanıt alınamadı.');
  } finally { b.busy = false; if (b.cur === x.id && b.tab === 'ai' && dlg().open) paintSheet(); }
}

// ====================================================================
// Ekle / düzenle formu
function formView(x, pre = {}) {
  const root = rootOf(b.nodes);
  const v = x || { side: pre.side || 'L', parent_id: pre.parentId ?? root?.id ?? null, career: pre.career || 'Guest', status: 'aktif',
    full_name: pre.name || '', member_user_id: pre.userId || null, joined_on: new Date().toISOString().slice(0, 10) };
  const ins = !x && pre.insert ? pre.insert : null;
  const isRoot = x ? !x.parent_id : !root;
  const parents = b.nodes.filter(n => !x || !wouldCycle(b.nodes, x.id, n.id));
  const num = (name, label) => `<div class="field"><label for="bt-${name}">${label}</label><input id="bt-${name}" name="${name}" type="number" min="0" inputmode="numeric" value="${esc(v[name] ?? '')}"></div>`;
  const d = dlg();
  const ref = ins && b.nodes.find(n => n.id === ins.ref);
  const moving = ins ? (ins.mode === 'ust' ? [ref] : legMembers(b.nodes, ref.id, ins.side)) : [];
  const movingSub = moving.reduce((t, m) => t + descendants(b.nodes, m.id).length, 0);
  const movingNames = moving.map(m => m.full_name).join(', ');
  const insTitle = ins && (ins.mode === 'ust' ? `${ref.full_name} kişisinin üstüne ekle` : `${ref.full_name} › ${SIDES[ins.side]} kola araya ekle`);
  d.innerHTML = `<form data-form="bn-node" data-id="${esc(x?.id || '')}" data-user="${esc(v.member_user_id || '')}"
      ${ins ? `data-mode="${ins.mode}" data-ref="${esc(ins.ref)}" data-side="${esc(ins.side || '')}"` : ''} novalidate>
    ${sheetHead(x ? 'Kişiyi düzenle' : ins ? insTitle : 'Ağaca kişi ekle', x ? x.full_name : ins ? 'Yeni kişi araya girer, mevcut kişi alt ekibiyle birlikte aşağı iner' : 'Sponsor, kol ve rakamlar', false)}
    <div class="sheet-body">
      <div class="field"><label for="bt-name">Ad Soyad *</label><input id="bt-name" name="full_name" maxlength="120" required value="${esc(v.full_name)}"></div>
      <div class="form-2"><div class="field"><label for="bt-oid">One More User ID</label><input id="bt-oid" name="one_more_id" maxlength="30" inputmode="numeric" value="${esc(v.one_more_id || '')}"></div>
        <div class="field"><label for="bt-car">Kariyer</label><input id="bt-car" name="career" maxlength="40" list="bt-careers" value="${esc(v.career || 'Guest')}">
          <datalist id="bt-careers">${CAREERS.map(c => `<option value="${c}">`).join('')}</datalist></div></div>
      ${ins ? `<div class="check-box"><p>Yeni kişi ${ins.mode === 'ust' ? `<b>${esc(ref.full_name)}</b> kişisinin yerine${ref.parent_id ? '' : ' (ağacın tepesine)'}` : `<b>${esc(ref.full_name)}</b> kişisinin ${SIDES[ins.side].toLowerCase()} koluna`} geçer.
          <b>${esc(movingNames)}</b> ve alt ekibi (${movingSub} kişi) yeni kişinin altına iner.</p></div>
        <div class="field"><label for="bt-keep">${esc(moving.length > 1 ? 'Bu kişiler' : movingNames)} yeni kişinin hangi kolunda olsun?</label><select id="bt-keep" name="keep_side">
          ${['L', 'R'].map(s => `<option value="${s}">${SIDES[s]} kol</option>`).join('')}</select></div>` : ''}
      ${isRoot || ins ? '' : `<div class="form-2"><div class="field"><label for="bt-par">Kimin altına</label><select id="bt-par" name="parent_id">
          ${parents.map(p => `<option value="${esc(p.id)}" ${p.id === v.parent_id ? 'selected' : ''}>${esc(p.full_name)}</option>`).join('')}</select></div>
        <div class="field"><label for="bt-side">Kol</label><select id="bt-side" name="side">
          ${['L', 'R'].map(s => `<option value="${s}" ${s === v.side ? 'selected' : ''}>${SIDES[s]}</option>`).join('')}</select></div></div>`}
      ${num('entry_qv', 'Giriş QV (bonus dilimini belirler)')}
      <div class="form-2">${num('left_qv', 'Sol takım QV')}${num('right_qv', 'Sağ takım QV')}</div>
      <div class="form-2">${num('left_cv', 'Sol CV')}${num('right_cv', 'Sağ CV')}</div>
      <div class="form-2"><div class="field"><label for="bt-ph">Telefon</label><input id="bt-ph" name="phone" type="tel" maxlength="30" value="${esc(v.phone || '')}"></div>
        <div class="field"><label for="bt-jd">Katılım</label><input id="bt-jd" name="joined_on" type="date" value="${esc(v.joined_on || '')}"></div></div>
      <div class="field"><label for="bt-au">Aktiflik bitişi (tarih ve saat)</label><input id="bt-au" name="active_until" type="datetime-local" value="${esc(toLocalInput(v.active_until))}">
        <span class="small muted">One More ofisindeki sayaca bak: kalan süreyi bugüne ekle. Boş bırakabilirsin.</span></div>
      <div class="field"><label for="bt-st">Durum</label><select id="bt-st" name="status">
        ${Object.entries(NODE_STATUS).map(([k, l]) => `<option value="${k}" ${k === v.status ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <p class="error" id="bt-err" role="alert"></p>
    </div>
    <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-bn="${x ? 'back' : 'close'}">Vazgeç</button>
      <button class="btn btn-primary" type="submit">${x ? 'Kaydet' : 'Ağaca ekle'}</button></footer></form>`;
  if (!d.open) d.showModal();
}

async function saveNode(form) {
  const f = n => form.elements.namedItem(n);
  const err = form.querySelector('#bt-err');
  const id = form.dataset.id || null;
  const x = id ? b.nodes.find(n => n.id === id) : null;
  const root = rootOf(b.nodes);
  const row = {
    full_name: f('full_name').value.trim(), one_more_id: f('one_more_id').value.trim() || null,
    career: f('career').value.trim() || 'Guest', status: f('status').value,
    entry_qv: int(f('entry_qv').value), left_qv: int(f('left_qv').value), right_qv: int(f('right_qv').value),
    left_cv: int(f('left_cv').value), right_cv: int(f('right_cv').value),
    phone: f('phone').value.trim() || null, joined_on: f('joined_on').value || null,
    active_until: f('active_until').value ? new Date(f('active_until').value).toISOString() : null
  };
  if (!row.full_name) { err.textContent = 'Ad soyad zorunlu.'; return; }
  if (form.dataset.mode) return insertNode(form, row, err);
  if (f('parent_id')) {
    row.parent_id = f('parent_id').value; row.side = f('side').value;
    if (x && wouldCycle(b.nodes, x.id, row.parent_id)) { err.textContent = 'Bir kişi kendi alt ekibinin altına taşınamaz.'; return; }
  } else if (!x && root) { err.textContent = 'Sponsor seç.'; return; }
  err.textContent = '';
  let res;
  if (x) res = await supabase.from('binary_nodes').update(row).eq('id', x.id).select().single();
  else {
    row.org_id = ctx.org.id;
    if (form.dataset.user) row.member_user_id = form.dataset.user;
    res = await supabase.from('binary_nodes').insert(row).select().single();
  }
  if (res.error) { err.textContent = res.error.code === '23505' ? 'Bu kişi ağaçta zaten var. Sayfayı yenileyip tekrar dene.' : trError(res.error); return; }
  b.nodes = x ? b.nodes.map(n => (n.id === x.id ? res.data : n)) : [...b.nodes, res.data];
  if (res.data.parent_id) pathTo(b.nodes, res.data.parent_id).forEach(i => b.open.add(i));
  draw(); toast(x ? 'Güncellendi.' : 'Ağaca eklendi.');
  showNode(res.data.id, 'info');
}

// Üstüne / araya ekle: yeni kişi yerleşir, mevcut kişi alt ekibiyle yeni kişinin altına iner (tek işlemde)
async function insertNode(form, row, err) {
  const { mode, ref, side } = form.dataset;
  const keep = form.elements.namedItem('keep_side').value;
  const { data, error } = await supabase.rpc('binary_insert', { p_mode: mode, p_ref: ref, p_side: side || null, p_keep_side: keep, p_row: row });
  if (error) { err.textContent = trError(error); return; }
  const e2 = await fetchNodes();
  if (e2) { err.textContent = trError(e2); return; }
  pathTo(b.nodes, data.id).forEach(i => b.open.add(i)); b.open.add(data.id);
  draw(); toast(`${data.full_name} eklendi; alt ekip bir basamak aşağı indi.`);
  showNode(data.id, 'info');
}

async function renew(id) {
  const until = renewedUntil(period());
  const { data, error } = await supabase.from('binary_nodes').update({ active_until: until, status: 'aktif' }).eq('id', id).select().single();
  if (error) { toast(trError(error)); return; }
  b.nodes = b.nodes.map(n => (n.id === id ? data : n));
  draw(); paintSheet(); toast(`Aktiflik ${fmtUntil(until)} tarihine uzatıldı.`);
}

function periodForm() {
  const d = dlg();
  d.innerHTML = `<form data-form="bn-period">${sheetHead('Aktiflik süresi', 'Yenilendiğinde kaç gün eklensin?', false)}
    <div class="sheet-body"><div class="field"><label for="bt-per">Gün</label>
      <input id="bt-per" name="days" type="number" min="1" max="365" inputmode="numeric" value="${period()}"></div>
      <p class="small muted">One More'da sipariş verilince sayaç bu kadar gün uzar (ör. 30). "Aktiflik yenilendi" düğmesi o andan itibaren bu süreyi ekler.</p>
      <p class="error" id="bt-err" role="alert"></p></div>
    <footer class="sheet-foot"><button type="button" class="btn btn-ghost" data-bn="close">Vazgeç</button><button class="btn btn-primary" type="submit">Kaydet</button></footer></form>`;
  if (!d.open) d.showModal();
}

async function startTree() {
  const { data, error } = await supabase.from('binary_nodes').insert({
    org_id: ctx.org.id, member_user_id: ctx.user.id, full_name: ctx.profile?.full_name || ctx.user.email?.split('@')[0] || 'Ben',
    career: ctx.profile?.career_level || 'Guest' }).select().single();
  if (error) { toast(trError(error)); return; }
  b.nodes = [data]; b.open = new Set([data.id]); draw(true); showNode(data.id, 'info');
  toast('Ağaç başladı. Giriş QV\'ni ve kollarını düzenle.');
}

// ====================================================================
// Olaylar
function onClick(e) {
  const t = e.target.closest('[data-bn]');
  if (!t) { if (e.target === dlg()) dlg().close(); return; }
  const id = t.dataset.id;
  switch (t.dataset.bn) {
    case 'start': startTree(); break;
    case 'open': showNode(id, 'info'); break;
    case 'toggle': b.open.has(id) ? b.open.delete(id) : b.open.add(id); draw(); break;
    case 'all': { const withKids = b.nodes.filter(x => childrenOf(b.nodes, x.id).length);
      b.open = allOpen() ? new Set([rootOf(b.nodes).id]) : new Set(withKids.map(x => x.id)); draw(true); break; }
    case 'zoom': b.zoom = Math.min(1.6, Math.max(.4, b.zoom + Number(t.dataset.d) * .15)); draw(); break;
    case 'add': { const pid = t.dataset.parent || rootOf(b.nodes)?.id;
      formView(null, { parentId: pid, side: t.dataset.side || suggestSide(b.nodes, pid) }); break; }
    case 'place': { const m = team.find(y => y.user_id === t.dataset.user); if (m) placeMember(m); break; }
    case 'place-new': { const m = team.find(y => y.user_id === t.dataset.user); if (!m) return;
      const s = suggestSlot(b.nodes, m);
      formView(null, { parentId: s.parentId, side: s.side, name: m.full_name || '', career: m.career_level || 'Guest', userId: m.user_id }); break; }
    case 'link': linkNode(id, t.dataset.user); break;
    case 'invite': createInvite(id); break;
    case 'invite-copy': { const i = b.invites.get(id), x = b.nodes.find(n => n.id === id); if (!i) return;
      navigator.clipboard.writeText(inviteText(x, i.code)).then(() => toast('Davet mesajı ve linki kopyalandı.'), () => toast(inviteUrl(i.code))); break; }
    case 'invite-cancel': confirmThen(t, async () => {
      const i = b.invites.get(id); if (!i) return;
      const { error } = await supabase.from('invitations').update({ revoked: true }).eq('id', i.id);
      if (error) { toast(trError(error)); return; }
      b.invites.delete(id); showNode(id, 'info'); toast('Davet iptal edildi; link artık çalışmaz.');
    }); break;
    case 'link-sel': { const u = el.querySelector('#bt-lk')?.value; if (u) linkNode(id, u); break; }
    case 'unlink': confirmThen(t, async () => {
      const { error } = await supabase.from('binary_nodes').update({ member_user_id: null }).eq('id', id);
      if (error) { toast(trError(error)); return; }
      const n = b.nodes.find(y => y.id === id); if (n) n.member_user_id = null;
      draw(); showNode(id, 'info'); toast('Eşleşme kaldırıldı; kart ağaçta kalıyor.');
    }); break;
    case 'edit': formView(b.nodes.find(n => n.id === id)); break;
    case 'ins': formView(null, { insert: { mode: t.dataset.mode, ref: id, side: t.dataset.side || null } }); break;
    case 'renew': renew(id); break;
    case 'period': periodForm(); break;
    case 'back': paintSheet(); break;
    case 'close': dlg().close(); break;
    case 'tab': b.tab = t.dataset.t; paintSheet(); break;
    case 'del': confirmThen(t, async () => {
      const { error } = await supabase.from('binary_nodes').delete().eq('id', id);
      if (error) { toast(trError(error)); return; }
      b.nodes = b.nodes.filter(n => n.id !== id); b.notes.delete(id); localStorage.removeItem(CHAT_KEY(id));
      dlg().close(); draw(); toast('Ağaçtan çıkarıldı.');
    }); break;
    case 'del-note': confirmThen(t, async () => {
      const { error } = await supabase.from('binary_notes').delete().eq('id', id);
      if (error) { toast(trError(error)); return; }
      b.notes.set(b.cur, (b.notes.get(b.cur) || []).filter(n => n.id !== id)); paintSheet();
    }); break;
    case 'quick': ask(QUICK[Number(t.dataset.i)]); break;
    case 'clear-chat': setChat(b.cur, []); paintSheet(); break;
  }
}

function confirmThen(btn, run) {
  if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.classList.add('btn-danger'); toast('Onaylamak için tekrar dokun.'); return; }
  run();
}

function onInput(e) {
  if (e.target.name === 'q' && e.target.form?.dataset.form === 'bn-chat') {
    e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px';
  }
}

async function onSubmit(e) {
  const form = e.target, kind = form.dataset.form;
  if (!kind?.startsWith('bn-')) return;
  e.preventDefault();
  if (kind === 'bn-search') return search(form.elements.namedItem('q').value);
  if (kind === 'bn-chat') { const q = form.elements.namedItem('q'); const v = q.value; q.value = ''; return ask(v); }
  const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
  try {
    if (kind === 'bn-node') await saveNode(form);
    if (kind === 'bn-period') {
      const days = Math.round(Number(form.elements.namedItem('days').value));
      if (!(days >= 1 && days <= 365)) { form.querySelector('#bt-err').textContent = '1 ile 365 arasında bir sayı gir.'; return; }
      const root = rootOf(b.nodes);
      const { data, error } = await supabase.from('binary_nodes').update({ active_period: days }).eq('id', root.id).select().single();
      if (error) { form.querySelector('#bt-err').textContent = trError(error); return; }
      b.nodes = b.nodes.map(n => (n.id === root.id ? data : n)); dlg().close(); draw(); toast(`Aktiflik süresi ${days} gün.`);
    }
    if (kind === 'bn-note') {
      const body = form.elements.namedItem('body').value.trim(); if (!body) return;
      const { data, error } = await supabase.from('binary_notes').insert({ node_id: form.dataset.id, body }).select().single();
      if (error) { toast(trError(error)); return; }
      b.notes.set(form.dataset.id, [data, ...(b.notes.get(form.dataset.id) || [])]); paintSheet(); toast('Not eklendi.');
    }
  } finally { if (btn.isConnected) btn.disabled = false; }
}

function search(q) {
  q = String(q || '').trim().toLocaleLowerCase('tr-TR'); if (!q) return;
  const x = b.nodes.find(n => n.full_name.toLocaleLowerCase('tr-TR').includes(q) || String(n.one_more_id || '').includes(q));
  if (!x) { toast('Ağaçta bulunamadı.'); return; }
  pathTo(b.nodes, x.id).slice(0, -1).forEach(i => b.open.add(i));
  draw();
  const c = el.querySelector('#bt-' + CSS.escape(x.id));
  if (c) { c.classList.add('hit'); c.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); }
  showNode(x.id, 'info');
}
