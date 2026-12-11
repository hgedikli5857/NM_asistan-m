// Profil sayfası: #/profil (kendi profilim, düzenlenebilir) ve #/profil/<kullanıcı id> (ekip arkadaşının profili)
import { supabase } from '../supabase.js';
import { esc, toast, trError } from '../ui.js';
import { waAttrs } from '../wa.js';
import { aiChat, aiAvailable } from '../ai/client.js';
import { checkMessage, mergeFindings } from '../iletisim/uyum.js';
import { avatarHtml, avatarUrl, squareJpeg } from '../profil/avatar.js';
import { completeness, normalizeGoals, sortGoals, goalDue, normalizeStrengths, badges, igHandle,
  STRENGTH_IDEAS, MAX_GOALS, MAX_STRENGTHS } from '../profil/profil.js';

let el, ctx, s;

export async function renderProfil(target, context, userId) {
  el = target; ctx = context;
  const id = userId || ctx.user.id;
  el.innerHTML = '<div class="card"><p class="muted">Profil yükleniyor…</p></div>';
  const [{ data: p, error }, { data: st }] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
    supabase.rpc('profile_stats', { p_user: id })
  ]);
  if (error) throw error;
  if (!p) {
    el.innerHTML = `<div class="card empty"><i class="ti ti-user-off" aria-hidden="true"></i><h2>Profil bulunamadı</h2>
      <p class="muted">Bu kişi ekibinde değil ya da hesabı kapanmış olabilir.</p><a class="btn btn-ghost" href="#/ekip">Ekibe dön</a></div>`;
    return;
  }
  s = { p, st: st?.[0] || {}, me: id === ctx.user.id, edit: false, warned: false };
  draw();
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', onInput);
  el.addEventListener('submit', onSubmit);
}

const fmtDate = v => v ? new Date(v).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }) : '';
const para = t => esc(t).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>');

function draw() { el.innerHTML = s.edit ? editHtml() : viewHtml(); }

// ------------------------------------------------------------------ Görüntüleme
function viewHtml() {
  const { p, st, me } = s;
  const comp = completeness(p), bdg = badges(p, st), goals = sortGoals(normalizeGoals(p.goals));
  const ig = igHandle(p.instagram);
  const facts = [
    p.career_level && ['ti-award', p.career_level],
    p.city && ['ti-map-pin', p.city],
    p.one_more_id && ['ti-id', 'One More ID ' + p.one_more_id],
    p.nm_since && ['ti-calendar-star', fmtDate(p.nm_since) + "'den beri bu işte"],
    st.sponsor_name && ['ti-user-up', 'Sponsor: ' + st.sponsor_name],
    st.team_size ? ['ti-users', `Uygulamada ${st.team_size} kişiye sponsor`] : null
  ].filter(Boolean);
  const section = (icon, title, body, empty) => (body || me) ? `<section class="card pf-sec"><h2><i class="ti ${icon}" aria-hidden="true"></i> ${title}</h2>
      ${body || `<p class="muted small">${empty}</p>`}</section>` : '';
  return `
    ${me ? '' : '<a class="btn btn-ghost sm pf-back" href="#/ekip"><i class="ti ti-arrow-left" aria-hidden="true"></i> Ekip</a>'}
    <section class="card pf-hero">
      ${avatarHtml(p.full_name, p.avatar_path, 'pf-av')}
      <div class="pf-id"><h1>${esc(p.full_name || 'İsimsiz')}</h1>
        ${p.motto ? `<p class="pf-motto">“${esc(p.motto)}”</p>` : me ? '<p class="muted small">Kendini bir cümleyle anlatan bir motto ekle.</p>' : ''}
        <ul class="pf-facts">${facts.map(([i, t]) => `<li><i class="ti ${i}" aria-hidden="true"></i>${esc(t)}</li>`).join('')}</ul>
        ${bdg.length ? `<div class="pf-badges" aria-label="Rozetler">${bdg.map(x => `<span class="pf-badge" title="${esc(x.tip)}"><i class="ti ${x.icon}" aria-hidden="true"></i>${esc(x.label)}</span>`).join('')}</div>` : ''}
      </div>
      ${me ? '<button class="btn btn-primary pf-edit" data-pf="edit"><i class="ti ti-edit" aria-hidden="true"></i> Profilimi düzenle</button>' : ''}
    </section>
    ${me && comp.pct < 100 ? `<section class="card pf-comp"><div><strong>Profilin %${comp.pct} dolu</strong>
        <span class="small muted">Eksik: ${esc(comp.missing.slice(0, 4).join(', '))}${comp.missing.length > 4 ? '…' : ''}</span></div>
      <div class="meter"><span style="width:${comp.pct}%"></span></div></section>` : ''}
    <div class="pf-grid">
      ${section('ti-user-circle', 'Hakkımda', p.bio ? `<p>${para(p.bio)}</p>` : '', 'Kendini birkaç cümleyle anlat: kimsin, ne yaparsın, neyi seversin.')}
      ${section('ti-heart', 'Neden bu işteyim', p.why ? `<p>${para(p.why)}</p>` : '', 'Bu işe neden başladın? Zor günlerde sana bu cevap güç verecek.')}
      ${section('ti-target-arrow', 'Hedeflerim', goals.length ? `<ul class="pf-goals">${goals.map((g, i) => goalLi(g, i)).join('')}</ul>` : '',
        'Tarihli, ölçülebilir hedefler ekle. Ör. "Mart sonuna kadar Akademi öğrenme yolunu bitirmek".')}
      ${section('ti-sparkles', 'Hayallerim', p.dreams ? `<p>${para(p.dreams)}</p>` : '', 'Hayallerini yaz; ekibin seni daha iyi tanısın.')}
      ${section('ti-bolt', 'Güçlü yönlerim', p.strengths?.length ? `<div class="pf-tags">${p.strengths.map(t => `<span class="pf-tag">${esc(t)}</span>`).join('')}</div>` : '',
        'İyi olduğun 3-5 şeyi seç; ekip arkadaşların hangi konuda sana danışacağını bilsin.')}
      ${(me || p.show_contact) && (p.phone || ig) ? `<section class="card pf-sec"><h2><i class="ti ti-address-book" aria-hidden="true"></i> İletişim</h2>
        <div class="quick">${p.phone ? `<a class="btn btn-ghost" ${waAttrs(p.phone, '')}><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp</a>
          <a class="btn btn-ghost" href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}"><i class="ti ti-phone" aria-hidden="true"></i> Ara</a>` : ''}
          ${ig ? `<a class="btn btn-ghost" href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener"><i class="ti ti-brand-instagram" aria-hidden="true"></i> @${esc(ig)}</a>` : ''}</div>
        ${me && !p.show_contact ? '<p class="small muted">İletişim bilgilerin ekibine gizli.</p>' : ''}</section>` : ''}
      ${section('ti-school', 'Gelişim', `<p><strong>${st.academy_done || 0}</strong> Akademi adımı tamamlandı${st.joined_at ? ` · ${esc(fmtDate(st.joined_at))}'den beri ekipte` : ''}.</p>
        ${me ? '<a class="btn btn-ghost sm" href="#/akademi"><i class="ti ti-player-play" aria-hidden="true"></i> Öğrenmeye devam et</a>' : ''}`, '')}
    </div>
    ${me ? '<p class="small muted pf-note"><i class="ti ti-lock" aria-hidden="true"></i> Profilini yalnızca aynı ekipteki kişiler görür. Aday listen, notların ve sayıların profilde yer almaz.</p>' : ''}`;
}

function goalLi(g, i) {
  const due = goalDue(g);
  const body = `<span class="pf-gt">${esc(g.t)}</span>${g.by ? `<span class="pf-due ${due?.cls || 'done'}">${due ? esc(due.text) : esc(new Date(g.by).toLocaleDateString('tr-TR'))}</span>` : ''}`;
  return s.me
    ? `<li class="${g.done ? 'done' : ''}"><label class="inline-check"><input type="checkbox" data-pf="goal-done" data-i="${i}" ${g.done ? 'checked' : ''}> ${body}</label></li>`
    : `<li class="${g.done ? 'done' : ''}"><i class="ti ${g.done ? 'ti-circle-check' : 'ti-circle-dashed'}" aria-hidden="true"></i> ${body}</li>`;
}

// ------------------------------------------------------------------ Düzenleme
function editHtml() {
  const p = s.p, goals = normalizeGoals(p.goals), str = new Set(p.strengths || []);
  const ideas = [...new Set([...STRENGTH_IDEAS, ...(p.strengths || [])])];
  const area = (name, label, max, rows, hint, ai = false) => `<div class="field"><label for="pf-${name}">${label}</label>
      <textarea id="pf-${name}" name="${name}" rows="${rows}" maxlength="${max}">${esc(p[name] || '')}</textarea>
      <span class="small muted pf-hint">${hint} <span class="pf-count" data-for="${name}">${(p[name] || '').length}/${max}</span></span>
      ${ai ? '<button type="button" class="btn btn-ghost sm" data-pf="ai-bio" style="margin-top:6px"><i class="ti ti-sparkles" aria-hidden="true"></i> Yapay zekayla düzenle</button>' : ''}</div>`;
  const input = (name, label, max, type = 'text', extra = '') => `<div class="field"><label for="pf-${name}">${label}</label>
      <input id="pf-${name}" name="${name}" type="${type}" maxlength="${max}" value="${esc(p[name] || '')}" ${extra}></div>`;
  return `<form data-pf-form class="pf-form" novalidate>
    <section class="card"><div class="section-head"><h1>Profilimi düzenle</h1>
      <div class="quick"><button type="button" class="btn btn-ghost" data-pf="cancel">Vazgeç</button><button class="btn btn-primary" type="submit">Kaydet</button></div></div>
      <div class="pf-avedit">${avatarHtml(p.full_name, p.avatar_path, 'pf-av')}
        <div><label class="btn btn-ghost"><i class="ti ti-camera" aria-hidden="true"></i> Resim seç<input type="file" accept="image/*" data-pf="avatar" hidden></label>
          ${p.avatar_path ? '<button type="button" class="btn btn-ghost" data-pf="avatar-del">Resmi kaldır</button>' : ''}
          <p class="small muted">Yüzünün net göründüğü bir fotoğraf seç; kare kırpılır.</p></div></div>
      <div class="form-2">${input('full_name', 'Ad soyad', 80, 'text', 'required')}${input('career_level', 'Kariyer basamağı', 40)}</div>
      <div class="form-2">${input('city', 'Şehir', 60)}${input('one_more_id', 'One More User ID', 20, 'text', 'inputmode="numeric"')}</div>
      <div class="form-2">${input('nm_since', 'Bu işe başlama tarihi', 10, 'date')}${input('motto', 'Mottom (tek cümle)', 160)}</div>
    </section>
    <section class="card">
      ${area('bio', 'Hakkımda', 1200, 4, 'Kimsin, ne yaparsın, neyi seversin? Birkaç not yazıp yapay zekaya düzenletebilirsin.', true)}
      ${area('why', 'Neden bu işteyim', 600, 3, 'Seni bu işe başlatan sebep. Rakam ya da kazanç vaadi yazma.')}
      ${area('dreams', 'Hayallerim', 1200, 3, 'Ailen, seyahat, öğrenmek istediğin şeyler…')}
      <div id="pf-warn"></div>
    </section>
    <section class="card"><h2><i class="ti ti-target-arrow" aria-hidden="true"></i> Hedeflerim <span class="small muted">en fazla ${MAX_GOALS}</span></h2>
      <div class="pf-goal-ed">${(goals.length ? goals : [{ t: '', by: null, done: false }]).map(goalRow).join('')}</div>
      <button type="button" class="btn btn-ghost sm" data-pf="goal-add"><i class="ti ti-plus" aria-hidden="true"></i> Hedef ekle</button>
      <p class="small muted">İyi hedef ölçülebilir ve tarihlidir: "15 Ocak'a kadar 20 kişilik listemi tamamlamak". Sonuç yerine yapacağın aktiviteyi yaz.</p></section>
    <section class="card"><h2><i class="ti ti-bolt" aria-hidden="true"></i> Güçlü yönlerim <span class="small muted">en fazla ${MAX_STRENGTHS}</span></h2>
      <div class="pf-tags pick">${ideas.map(t => `<label class="pf-tag-pick"><input type="checkbox" name="strength" value="${esc(t)}" ${str.has(t) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
      <div class="inline-form" style="margin-top:8px"><input data-pf="str-new" maxlength="30" placeholder="Başka bir güçlü yön yaz" aria-label="Yeni güçlü yön">
        <button type="button" class="btn btn-ghost" data-pf="str-add">Ekle</button></div></section>
    <section class="card"><h2><i class="ti ti-address-book" aria-hidden="true"></i> İletişim</h2>
      <div class="form-2">${input('phone', 'Telefon', 30, 'tel')}${input('instagram', 'Instagram kullanıcı adı', 60, 'text', 'placeholder="@kullaniciadi"')}</div>
      <label class="inline-check"><input type="checkbox" name="show_contact" ${p.show_contact ? 'checked' : ''}> Telefonum ve Instagram'ım ekibime görünsün</label>
      <p class="error" id="pf-err" role="alert"></p>
      <div class="quick" style="margin-top:10px"><button type="button" class="btn btn-ghost" data-pf="cancel">Vazgeç</button><button class="btn btn-primary" type="submit">Kaydet</button></div></section>
  </form>`;
}

const goalRow = g => `<div class="pf-goal-row"><input name="g_t" maxlength="160" value="${esc(g.t)}" placeholder="Hedefin" aria-label="Hedef">
  <input name="g_by" type="date" value="${esc(g.by || '')}" aria-label="Hedef tarihi">
  <label class="inline-check"><input type="checkbox" name="g_done" ${g.done ? 'checked' : ''}> Bitti</label>
  <button type="button" class="icon-btn sm" data-pf="goal-del" aria-label="Hedefi sil"><i class="ti ti-x" aria-hidden="true"></i></button></div>`;

function readForm(f) {
  const v = n => (f.elements.namedItem(n)?.value || '').trim();
  const rows = [...f.querySelectorAll('.pf-goal-row')].map(r => ({
    t: r.querySelector('[name="g_t"]').value, by: r.querySelector('[name="g_by"]').value || null, done: r.querySelector('[name="g_done"]').checked }));
  return {
    full_name: v('full_name'), career_level: v('career_level') || 'Guest', city: v('city') || null,
    one_more_id: v('one_more_id').replace(/\D/g, '') || null, nm_since: v('nm_since') || null, motto: v('motto') || null,
    bio: v('bio') || null, why: v('why') || null, dreams: v('dreams') || null,
    goals: normalizeGoals(rows), strengths: normalizeStrengths([...f.querySelectorAll('input[name="strength"]:checked')].map(c => c.value)),
    phone: v('phone') || null, instagram: igHandle(v('instagram')) || null, show_contact: f.elements.namedItem('show_contact').checked
  };
}

// Kazanç / sağlık iddiası uyarısı (profil ekibe görünür)
function profileFindings(row) {
  return mergeFindings([['Hakkımda', checkMessage(row.bio)], ['Neden bu işteyim', checkMessage(row.why)],
    ['Hayallerim', checkMessage(row.dreams)], ['Motto', checkMessage(row.motto)]]);
}

async function onSubmit(e) {
  if (!e.target.matches('[data-pf-form]')) return;
  e.preventDefault();
  const f = e.target, err = el.querySelector('#pf-err'), row = readForm(f);
  if (!row.full_name) { err.textContent = 'Ad soyad boş olamaz.'; f.elements.namedItem('full_name').focus(); return; }
  const fx = profileFindings(row);
  if (fx.length && !s.warned) {
    s.warned = true;
    el.querySelector('#pf-warn').innerHTML = `<div class="check-box warn">${fx.map(x => `<p><strong>${esc(x.cat)}</strong>${x.where?.length ? ` <span class="small">(${esc(x.where.join(', '))})</span>` : ''}: "${x.hits.map(esc).join('", "')}" — ${esc(x.tip)}</p>`).join('')}
      <p>Profilin ekibine görünür. Bu ifadeleri değiştirmeni öneririm; yine de kaydetmek için Kaydet'e tekrar bas.</p></div>`;
    el.querySelector('#pf-warn').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  f.querySelectorAll('button[type="submit"]').forEach(b => { b.disabled = true; });
  const { data, error } = await supabase.from('profiles').update(row).eq('id', ctx.user.id).select().single();
  f.querySelectorAll('button[type="submit"]').forEach(b => { b.disabled = false; });
  if (error) { err.textContent = trError(error); return; }
  s.p = data; ctx.profile = data; s.edit = false; s.warned = false;
  draw(); window.scrollTo(0, 0); toast('Profilin kaydedildi.');
  document.dispatchEvent(new CustomEvent('ctx:changed'));
}

async function onClick(e) {
  const t = e.target.closest('[data-pf]');
  if (!t) return;
  switch (t.dataset.pf) {
    case 'edit': s.edit = true; s.warned = false; draw(); window.scrollTo(0, 0); break;
    case 'cancel': s.edit = false; draw(); window.scrollTo(0, 0); break;
    case 'goal-add': {
      const box = el.querySelector('.pf-goal-ed');
      if (box.children.length >= MAX_GOALS) { toast(`En fazla ${MAX_GOALS} hedef.`); return; }
      box.insertAdjacentHTML('beforeend', goalRow({ t: '', by: null, done: false }));
      box.lastElementChild.querySelector('input').focus(); break;
    }
    case 'goal-del': { const r = t.closest('.pf-goal-row'), box = r.parentElement;
      if (box.children.length > 1) r.remove(); else r.querySelectorAll('input').forEach(i => { i.type === 'checkbox' ? (i.checked = false) : (i.value = ''); }); break; }
    case 'str-add': {
      const inp = el.querySelector('[data-pf="str-new"]'), v = normalizeStrengths([inp.value])[0];
      if (!v) return;
      const box = el.querySelector('.pf-tags.pick');
      const ex = [...box.querySelectorAll('input')].find(i => i.value.toLocaleLowerCase('tr-TR') === v.toLocaleLowerCase('tr-TR'));
      if (ex) ex.checked = true;
      else box.insertAdjacentHTML('beforeend', `<label class="pf-tag-pick"><input type="checkbox" name="strength" value="${esc(v)}" checked><span>${esc(v)}</span></label>`);
      inp.value = ''; break;
    }
    case 'avatar-del': {
      const old = s.p.avatar_path;
      const { data, error } = await supabase.from('profiles').update({ avatar_path: null }).eq('id', ctx.user.id).select().single();
      if (error) { toast(trError(error)); return; }
      if (old) supabase.storage.from('avatar').remove([old]);
      keepForm(() => { s.p.avatar_path = null; ctx.profile = data; });
      sidebarAvatar(); toast('Profil resmi kaldırıldı.'); break;
    }
    case 'ai-bio': aiBio(t); break;
  }
}

// Menüdeki küçük resmi sayfayı yeniden çizmeden güncelle (düzenleme formu açık kalsın)
function sidebarAvatar() {
  document.querySelectorAll('.user-av').forEach(n => { n.outerHTML = avatarHtml(ctx.profile?.full_name, ctx.profile?.avatar_path, 'user-av'); });
}

// Formdaki yazılanları kaybetmeden yeniden çiz (resim değişince)
function keepForm(mutate) {
  const f = el.querySelector('[data-pf-form]');
  const row = f ? readForm(f) : null;
  mutate();
  if (row) Object.assign(s.p, row, { avatar_path: s.p.avatar_path });
  draw();
}

async function onChange(e) {
  const t = e.target;
  if (t.matches('[data-pf="avatar"]') && t.files?.[0]) {
    const file = t.files[0];
    if (!file.type.startsWith('image/')) { toast('Bir resim dosyası seç.'); return; }
    toast('Resim yükleniyor…');
    try {
      const blob = await squareJpeg(file);
      const path = `${ctx.user.id}/${Date.now()}.jpg`;
      const up = await supabase.storage.from('avatar').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (up.error) throw up.error;
      const old = s.p.avatar_path;
      const { data, error } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', ctx.user.id).select().single();
      if (error) { supabase.storage.from('avatar').remove([path]); throw error; }
      if (old) supabase.storage.from('avatar').remove([old]);
      keepForm(() => { s.p.avatar_path = path; ctx.profile = data; });
      sidebarAvatar();
      toast('Profil resmin güncellendi.');
    } catch (err) { toast(trError(err)); }
    return;
  }
  if (t.matches('[data-pf="goal-done"]')) {   // görüntüleme modunda hedefi bitti işaretle
    const goals = sortGoals(normalizeGoals(s.p.goals));
    const g = goals[Number(t.dataset.i)]; if (!g) return;
    g.done = t.checked;
    const { data, error } = await supabase.from('profiles').update({ goals }).eq('id', ctx.user.id).select().single();
    if (error) { toast(trError(error)); t.checked = !t.checked; return; }
    s.p = data; ctx.profile = data; draw();
    toast(g.done ? 'Tebrikler, hedefini tamamladın!' : 'Hedef yeniden açıldı.');
  }
  if (t.name === 'strength') {
    const n = el.querySelectorAll('input[name="strength"]:checked').length;
    if (n > MAX_STRENGTHS) { t.checked = false; toast(`En fazla ${MAX_STRENGTHS} güçlü yön seçebilirsin.`); }
  }
}

function onInput(e) {
  const c = el.querySelector(`.pf-count[data-for="${e.target.name}"]`);
  if (c) c.textContent = `${e.target.value.length}/${e.target.maxLength}`;
  if (['bio', 'why', 'dreams', 'motto'].includes(e.target.name)) s.warned = false;
}

// Biyografiyi yapay zekayla düzenle: kullanıcının notlarından, uydurmadan
async function aiBio(btn) {
  const f = el.querySelector('[data-pf-form]'), row = readForm(f);
  if (!(await aiAvailable())) { toast('Yapay zeka şu an kullanılamıyor.'); return; }
  const notes = [row.bio && 'Notlarım: ' + row.bio, row.why && 'Neden bu işteyim: ' + row.why, row.city && 'Şehir: ' + row.city,
    row.strengths.length && 'Güçlü yönlerim: ' + row.strengths.join(', '), row.nm_since && 'Başlama: ' + row.nm_since].filter(Boolean).join('\n');
  if (!row.bio || row.bio.length < 15) { toast('Önce "Hakkımda" kutusuna kendinle ilgili birkaç not yaz.'); return; }
  btn.disabled = true; const label = btn.innerHTML; btn.innerHTML = '<i class="ti ti-loader-2 spin" aria-hidden="true"></i> Yazılıyor…';
  try {
    const text = await aiChat({
      system: `Kullanıcının ekip içi profil sayfası için "Hakkımda" metni yazıyorsun. Kurallar: birinci tekil şahıs ("ben"), sıcak ve samimi, akıcı Türkçe, 3-5 cümle, en fazla 600 karakter.
Yalnızca kullanıcının verdiği bilgileri kullan; yeni olay, unvan, rakam, şehir ya da başarı uydurma. Kazanç, gelir, para, "finansal özgürlük" vaadi yok; ürünlerle ilgili sağlık iddiası yok. Emoji ve başlık yok. Yalnızca metni yaz.`,
      messages: [{ role: 'user', content: `Adım: ${row.full_name}\n${notes}` }], maxTokens: 400
    });
    const ta = f.elements.namedItem('bio');
    ta.value = String(text || '').trim().slice(0, 1200);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    toast('Metin hazır. Kontrol et, istersen düzelt, sonra Kaydet.');
  } catch (err) { toast(trError(err)); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}

