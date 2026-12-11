// Profil ve hesap ayarları
import { supabase, fetchAll } from '../supabase.js';
import { esc, toast, trError } from '../ui.js';
import { APP_VERSION } from '../config.js';
import { crmStatus, crmSync, resultText } from '../crm/client.js';
import { appsScript as gcalScript } from '../takvim/gcal.js';
import { WA_APPS, getWaApp, setWaApp } from '../wa.js';
import { AI_KEY, getApiKey, serverReady, hasShareConsent, setShareConsent } from '../ai/client.js';

export function renderSettings(el, ctx, { recovery = false } = {}) {
  const p = ctx.profile || {};
  const level = p.career_level || 'Guest';

  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">Hesap</div><h1>Ayarlar</h1></div></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">
      <form class="card" id="profile-form" novalidate>
        <h2>Profil</h2>
        <p class="small muted">Resim, biyografi, hedefler ve hayaller için <a href="#/profil">profil sayfana</a> git.</p>
        <div class="field"><label for="p-name">Ad soyad</label>
          <input id="p-name" name="full_name" value="${esc(p.full_name)}" required></div>
        <div class="field"><label for="p-phone">Telefon</label>
          <input id="p-phone" name="phone" type="tel" value="${esc(p.phone)}" placeholder="05xx xxx xx xx"></div>
        <div class="field"><label for="p-level">Kariyer seviyesi</label>
          <input id="p-level" name="career_level" value="${esc(level)}" placeholder="Örn. Guest"></div>
        <p class="error" id="profile-error" role="alert"></p>
        <button class="btn btn-primary" type="submit">Kaydet</button>
      </form>

      <form class="card" id="pass-form" novalidate>
        <h2>${recovery ? 'Yeni şifre belirle' : 'Şifre değiştir'}</h2>
        <div class="field"><label for="n-pass">Yeni şifre</label>
          <input id="n-pass" name="password" type="password" minlength="6" autocomplete="new-password"></div>
        <p class="error" id="pass-error" role="alert"></p>
        <button class="btn btn-primary" type="submit">Şifreyi güncelle</button>
      </form>

      <form class="card" id="ai-form" novalidate>
        <h2>AI asistan</h2>
        <div id="ai-status" class="ai-status"><span class="muted small">Durum kontrol ediliyor…</span></div>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="ai-share" ${hasShareConsent() ? 'checked' : ''}>
          <span>Cevap önerisi ve liste çalışması için aday bilgilerinin (ad, aşama, etiket, not) AI'ya gönderilmesine izin veriyorum.
          Telefon ve Instagram gönderilmez.</span></label>
        <details class="ai-local"><summary class="small">Bu cihaza kişisel anahtar ekle (yedek)</summary>
        <p class="small muted">Sunucu anahtarı yoksa bu cihazda kendi anahtarın kullanılır. Anahtar yalnızca bu tarayıcıda saklanır.</p>
        <div class="field"><label for="ai-key">Claude API anahtarı</label>
          <input id="ai-key" name="key" type="password" autocomplete="off" placeholder="${getApiKey() ? 'Kayıtlı (değiştirmek için yeni anahtar gir)' : 'sk-ant-…'}"></div>
        <p class="error" id="ai-error" role="alert"></p>
        <div class="quick">
          <button class="btn btn-primary" type="submit">Kaydet</button>
          ${getApiKey() ? '<button class="btn btn-ghost" type="button" id="ai-remove">Anahtarı sil</button>' : ''}
        </div></details>
      </form>

      <section class="card">
        <h2><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp uygulaması</h2>
        <div class="field"><label for="wa-app">Mesaj gönderirken açılacak uygulama</label>
          <select id="wa-app">${Object.entries(WA_APPS).map(([k, v]) => `<option value="${k}" ${getWaApp() === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
        <p class="small muted">Telefonunda hem WhatsApp hem WhatsApp Business varsa, NM işini hangi numaradan yürütüyorsan onu seç.
          Android'de geçerlidir; iPhone'da telefonun varsayılanı açılır.</p>
      </section>

      <section class="card" id="crm-card">
        <h2><i class="ti ti-brand-whatsapp" aria-hidden="true"></i> WhatsApp bot CRM</h2>
        <div id="crm-status"><span class="muted small">Durum kontrol ediliyor…</span></div>
      </section>

      <section class="card" id="gcal-card">
        <h2><i class="ti ti-calendar-event" aria-hidden="true"></i> Google Takvim</h2>
        <div id="gcal-status"><span class="muted small">Durum kontrol ediliyor…</span></div>
      </section>

      <section class="card">
        <h2>Ekip</h2>
        ${ctx.membership?.role === 'owner' ? `<form id="org-form" class="inline-form" novalidate style="margin-bottom:8px">
          <input name="name" value="${esc(ctx.org?.name)}" maxlength="80" aria-label="Ekip adı">
          <button class="btn btn-primary" type="submit">Kaydet</button></form><p class="error" id="org-error" role="alert"></p>`
          : `<p><strong>${esc(ctx.org?.name || '—')}</strong></p>`}
        <p class="muted small">Rolün: ${esc(roleName(ctx.membership?.role))} · Plan: ${esc(planName(ctx.org?.plan))} · ${ctx.memberships?.length || 1} ekipte üyesin</p>
        <p class="muted small">Eski uygulama hâlâ çalışıyor: <a href="eski/">NM Asistanı (eski)</a></p>
        <p class="muted small">Sürüm ${esc(APP_VERSION)}</p>
        <p class="muted small" id="screen-info"></p>
        <button class="btn btn-ghost" id="logout"><i class="ti ti-logout" aria-hidden="true"></i> Çıkış yap</button>
      </section>

      <section class="card">
        <h2>Verilerim (KVKK)</h2>
        <p class="small muted">Adaylarını, temas geçmişini, randevularını ve hedeflerini tek dosya olarak indir.
          Adaylar Excel'de açılabilen CSV olarak da indirilebilir.</p>
        <div class="quick">
          <button class="btn btn-ghost" id="export-json"><i class="ti ti-download" aria-hidden="true"></i> Tüm verilerim (JSON)</button>
          <button class="btn btn-ghost" id="export-csv"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i> Adaylar (CSV)</button>
        </div>
        <p class="small muted" style="margin-top:10px">Hesabının tamamen silinmesini istersen ekip sahibine ya da uygulama yöneticisine yaz.</p>
      </section>
    </div>`;

  el.querySelector('#profile-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = el.querySelector('#profile-error');
    const full_name = f.full_name.value.trim();
    if (!full_name) { err.textContent = 'Ad soyad boş olamaz.'; return; }
    err.textContent = '';
    const { data, error } = await supabase.from('profiles')
      .update({ full_name, phone: f.phone.value.trim() || null, career_level: f.career_level.value.trim() || 'Guest' })
      .eq('id', ctx.user.id).select().single();
    if (error) { err.textContent = trError(error); return; }
    ctx.profile = data;
    toast('Profil kaydedildi.');
    document.dispatchEvent(new CustomEvent('ctx:changed'));
  });

  el.querySelector('#pass-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = el.querySelector('#pass-error');
    const password = e.currentTarget.password.value;
    if (password.length < 6) { err.textContent = 'Şifre en az 6 karakter olmalı.'; return; }
    err.textContent = '';
    const { error } = await supabase.auth.updateUser({ password });
    if (error) { err.textContent = trError(error); return; }
    e.currentTarget.reset();
    toast('Şifren güncellendi.');
  });

  el.querySelector('#ai-form').addEventListener('submit', e => {
    e.preventDefault();
    const key = e.currentTarget.elements.namedItem('key').value.trim();
    const err = el.querySelector('#ai-error');
    if (!/^sk-ant-[\w-]{20,}$/.test(key)) { err.textContent = 'Geçerli bir anahtar gir (sk-ant- ile başlar).'; return; }
    err.textContent = '';
    localStorage.setItem(AI_KEY, key);
    toast('API anahtarı bu cihaza kaydedildi.');
    renderSettings(el, ctx);
  });
  el.querySelector('#ai-share').addEventListener('change', e => {
    setShareConsent(e.target.checked);
    toast(e.target.checked ? 'Aday bilgisi paylaşım izni verildi.' : 'İzin geri alındı; AI aday bilgisi istemeden önce tekrar soracak.');
  });
  aiStatus(el.querySelector('#ai-status'));
  crmBox(el.querySelector('#crm-status'));
  gcalBox(el.querySelector('#gcal-status'));
  el.querySelector('#wa-app').addEventListener('change', e => {
    setWaApp(e.target.value);
    toast(`WhatsApp bağlantıları artık: ${WA_APPS[e.target.value].label}`);
  });
  const si = el.querySelector('#screen-info');
  const showScreen = () => {
    if (!si?.isConnected) { window.removeEventListener('resize', showScreen); return; }
    const w = window.innerWidth, h = window.innerHeight;
    const mode = w <= 560 ? 'Telefon' : w <= 1100 ? 'Tablet' : 'Masaüstü';
    const app = matchMedia('(display-mode: standalone)').matches ? 'yüklü uygulama' : 'tarayıcı';
    if (si) si.textContent = `Ekran: ${w}×${h} · Görünüm: ${mode} · ${app}`;
  };
  showScreen(); window.addEventListener('resize', showScreen);
  el.querySelector('#ai-remove')?.addEventListener('click', () => {
    localStorage.removeItem(AI_KEY);
    localStorage.removeItem('nma_api_key');
    toast('API anahtarı silindi.');
    renderSettings(el, ctx);
  });

  el.querySelector('#logout').addEventListener('click', () => supabase.auth.signOut());

  el.querySelector('#org-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const name = e.currentTarget.elements.namedItem('name').value.trim();
    const err = el.querySelector('#org-error');
    if (name.length < 2) { err.textContent = 'Ekip adı en az 2 karakter olmalı.'; return; }
    err.textContent = '';
    const { error } = await supabase.from('organizations').update({ name }).eq('id', ctx.org.id);
    if (error) { err.textContent = trError(error); return; }
    toast('Ekip adı güncellendi.');
    document.dispatchEvent(new CustomEvent('ctx:reload'));
  });
  el.querySelector('#export-json').addEventListener('click', e => exportData(e.currentTarget, 'json'));
  el.querySelector('#export-csv').addEventListener('click', e => exportData(e.currentTarget, 'csv'));
  if (recovery) el.querySelector('#n-pass').focus();
}

async function aiStatus(box) {
  const server = await serverReady();
  let used = 0;
  if (server) {
    const { data } = await supabase.from('ai_usage').select('count').eq('day', new Date().toISOString().slice(0, 10)).maybeSingle();
    used = data?.count || 0;
  }
  box.innerHTML = server
    ? `<p><span class="badge ok">Sunucu AI aktif</span> Tüm cihazlarında ve ekibinde anahtarsız çalışır.</p>
       <p class="small muted">Bugünkü kullanımın: ${used}/60 istek. Kullanım ücreti uygulama sahibinin API hesabına yansır.</p>`
    : getApiKey()
      ? `<p><span class="badge gold">Bu cihazda kişisel anahtar</span> AI yalnızca bu cihazda çalışıyor.</p>
         <p class="small muted">Tüm cihazlarda çalışması için anahtarı Supabase'e (Edge Function gizli değeri <code>ANTHROPIC_API_KEY</code>) eklemelisin.</p>`
      : `<p><span class="badge warn">AI kurulmadı</span></p>
         <p class="small muted">Supabase panelinde nm-departmani → Edge Functions → Secrets bölümüne <code>ANTHROPIC_API_KEY</code> adıyla Claude API anahtarını ekle.
         Ya da aşağıdan yalnızca bu cihaz için kişisel anahtar gir.</p>`;
}

async function gcalBox(box, token = null) {
  const { data: st, error } = await supabase.rpc('gcal_status');
  if (error) { box.innerHTML = `<p class="small muted">Durum alınamadı: ${esc(trError(error))}</p>`; return; }
  const dt = d => d ? new Date(d).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'henüz yok';
  const info = `<p class="small muted">Randevular (30 dk önce hatırlatma), günlük takip özeti, görevler ve içerik planı
      Google hesabında <b>"NM Departmanı"</b> adlı ayrı bir takvime yazılır; kendi takvimine dokunulmaz. Uygulamadaki değişiklikler 1 dakika içinde takvime, Google Takvim'indeki değişiklikler anında Ajanda'ya yansır. <b>Kodu daha önce kurduysan yeni kod üretip tekrar yapıştır ve "kur"u çalıştır.</b>
      Takvimde yaptığın düzeltmeler uygulamaya geri gelmez; değişikliği uygulamada yap.</p>`;
  if (token) {
    const code = gcalScript(token);
    box.innerHTML = `${info}
      <ol class="small">
        <li><a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com</a>'da yeni proje aç (takvimin bağlı olduğu Google hesabıyla).</li>
        <li>İçindeki her şeyi sil, aşağıdaki kodu yapıştır, <b>Kaydet</b>.</li>
        <li>Üstteki listeden <b>kur</b> fonksiyonunu seç → <b>Çalıştır</b> → Google izinlerini onayla.</li>
        <li>Google Takvim'de solda "NM Departmanı" takvimi belirir. Durdurmak için <b>durdur</b> fonksiyonunu çalıştır.</li></ol>
      <div class="field"><label for="gcal-code">Apps Script kodu (anahtar yalnızca şimdi görünür)</label><textarea id="gcal-code" readonly rows="8">${esc(code)}</textarea></div>
      <button class="btn btn-gold" type="button" id="gcal-copy"><i class="ti ti-copy" aria-hidden="true"></i> Kodu kopyala</button>`;
    box.querySelector('#gcal-copy').addEventListener('click', () =>
      navigator.clipboard.writeText(code).then(() => toast('Kod kopyalandı.'), () => toast('Kopyalanamadı; metni elle seç.')));
    return;
  }
  box.innerHTML = `<p>${st?.linked
      ? `<span class="badge ok">Bağlı</span> Son eşitleme: ${esc(dt(st.last_at))}${st.last_at ? ` · ${st.last_count} öğe` : ' (kurulum bekleniyor)'}`
      : '<span class="badge">Bağlı değil</span>'}</p>${info}
    <button class="btn ${st?.linked ? 'btn-ghost' : 'btn-gold'}" type="button" id="gcal-new"><i class="ti ti-key" aria-hidden="true"></i>
      ${st?.linked ? 'Yeni anahtar ve kod üret (eskisi çalışmaz olur)' : 'Bağlantı kodunu oluştur'}</button>`;
  box.querySelector('#gcal-new').addEventListener('click', async e => {
    if (st?.linked && !confirm('Yeni anahtar üretilince Apps Script\'teki eski kod çalışmaz; yenisini yapıştırman gerekir. Devam?')) return;
    e.currentTarget.disabled = true;
    const { data, error: err } = await supabase.rpc('gcal_new_token');
    if (err) { toast(trError(err)); e.currentTarget.disabled = false; return; }
    gcalBox(box, data);
  });
}

async function crmBox(box) {
  const st = await crmStatus();
  if (!st.linked) {
    box.innerHTML = `<p><span class="badge">Bağlı değil</span></p>
      <p class="small muted">WhatsApp bot CRM'in bu hesaba bağlı değil.</p>`;
    return;
  }
  const last = st.last_sync_at ? new Date(st.last_sync_at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'henüz yok';
  box.innerHTML = `<p><span class="badge ok">Bağlı</span> ${st.linked_count || 0} aday WhatsApp konuşmasıyla eşleşti.</p>
    <p class="small muted">Son senkron: ${esc(last)}${st.last_result ? ' — ' + esc(resultText(st.last_result)) : ''}</p>
    <p class="small muted">Bot'a yazan yeni kişiler "WhatsApp bot" etiketiyle aday olur; telefonu listende olanlar mevcut adayla eşleşir.
      Korunan (kişisel) rehber kişilerin yeni aday yapılmaz. Sağlık ve gelir notları hiç aktarılmaz.
      Uygulama her 30 dakikada bir kendiliğinden senkronlar.</p>
    <button class="btn btn-primary" type="button" id="crm-sync"><i class="ti ti-refresh" aria-hidden="true"></i> Şimdi senkronla</button>`;
  box.querySelector('#crm-sync').addEventListener('click', async e => {
    const b = e.currentTarget;
    b.disabled = true; b.textContent = 'Senkronlanıyor…';
    try {
      const r = await crmSync();
      toast(`Senkron tamam: ${resultText(r)}`);
      await crmBox(box);
    } catch (err) {
      toast(`Senkron başarısız: ${err.message}`);
      b.disabled = false; b.textContent = 'Tekrar dene';
    }
  });
}

function planName(plan) {
  return { free: 'Ücretsiz', pro: 'Pro' }[plan] || plan || 'Ücretsiz';
}

async function exportData(btn, kind) {
  btn.disabled = true;
  try {
    const tables = kind === 'csv' ? ['prospects'] : ['prospects', 'interactions', 'tasks', 'consents', 'appointments', 'stage_events',
      'weekly_reviews', 'income_entries', 'kpi_targets', 'scripts', 'content_posts', 'academy_progress'];
    const out = {};
    for (const t of tables) {
      const { data, error } = ['kpi_targets', 'academy_progress'].includes(t)
        ? await supabase.from(t).select('*').limit(1000)
        : await fetchAll(() => supabase.from(t).select('*'));
      if (error) throw error;
      out[t] = data;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'csv') {
      const cols = ['full_name', 'phone', 'instagram', 'stage', 'temperature', 'channel', 'source', 'occupation', 'interests', 'notes', 'next_follow_up_at', 'last_contact_at', 'created_at'];
      const cell = v => { const x = v === null || v === undefined ? '' : String(v); return /[";\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
      const rows = out.prospects.filter(p => !p.deleted_at).map(p => cols.map(c => cell(p[c])).join(';'));
      download(`nm-adaylar-${stamp}.csv`, '\ufeff' + [cols.join(';'), ...rows].join('\n'), 'text/csv;charset=utf-8');
    } else {
      download(`nm-verilerim-${stamp}.json`, JSON.stringify({ exported_at: new Date().toISOString(), ...out }, null, 2), 'application/json');
    }
    toast('Dosya indirildi.');
  } catch (err) { toast(trError(err)); }
  btn.disabled = false;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function roleName(role) {
  return { owner: 'Ekip sahibi', leader: 'Lider', member: 'Üye' }[role] || '—';
}
