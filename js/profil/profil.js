// Profil sayfası: doluluk, rozetler, hedef listesi (saf fonksiyonlar, test edilebilir)

export const MAX_GOALS = 8;
export const MAX_STRENGTHS = 8;
export const STRENGTH_IDEAS = ['İletişim', 'Dinleme', 'Sabır', 'Disiplin', 'Organizasyon', 'Sosyal medya', 'Takip', 'Sunum',
  'Ürün bilgisi', 'Motivasyon', 'Öğrenmeye açıklık', 'Liderlik', 'Empati', 'Zaman yönetimi'];

// Doluluk: hangi alanlar dolu, yüzde ve eksikler (önce en önemli)
const FIELDS = [
  ['avatar_path', 'Profil resmi'], ['bio', 'Hakkımda'], ['why', 'Neden bu işteyim'], ['goals', 'En az bir hedef'],
  ['dreams', 'Hayallerim'], ['strengths', 'Güçlü yönlerim'], ['motto', 'Mottom'], ['city', 'Şehir']
];
const filled = (p, k) => Array.isArray(p?.[k]) ? p[k].length > 0 : !!String(p?.[k] ?? '').trim();
export function completeness(p) {
  const missing = FIELDS.filter(([k]) => !filled(p, k)).map(([, l]) => l);
  return { pct: Math.round((FIELDS.length - missing.length) / FIELDS.length * 100), missing };
}

// Hedefler: [{ t: metin, by: 'YYYY-MM-DD' | null, done: bool }]
export function normalizeGoals(raw) {
  return (Array.isArray(raw) ? raw : []).map(g => ({
    t: String(g?.t || '').trim().slice(0, 160),
    by: /^\d{4}-\d{2}-\d{2}$/.test(g?.by || '') ? g.by : null,
    done: !!g?.done
  })).filter(g => g.t).slice(0, MAX_GOALS);
}
// Sıralama: bitmemişler önce (tarihi yakın olan önce), bitenler sonda
export function sortGoals(goals) {
  return [...goals].sort((a, b) => (a.done - b.done) || ((a.by || '9999') < (b.by || '9999') ? -1 : (a.by || '9999') > (b.by || '9999') ? 1 : 0));
}
export function goalDue(g, now = new Date()) {
  if (!g.by || g.done) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const d = Math.round((new Date(g.by + 'T00:00:00') - today) / 864e5);
  return d < 0 ? { cls: 'late', text: `${-d} gün geçti` } : d === 0 ? { cls: 'soon', text: 'Bugün' } : { cls: d <= 7 ? 'soon' : 'ok', text: `${d} gün kaldı` };
}

export function normalizeStrengths(list) {
  const seen = new Set(), out = [];
  for (const s of list || []) {
    const v = String(s || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    const k = v.toLocaleLowerCase('tr-TR');
    if (v && !seen.has(k)) { seen.add(k); out.push(v); }
  }
  return out.slice(0, MAX_STRENGTHS);
}

// Rozetler: emeğe ve öğrenmeye dayalı (kazanç ya da sıralama yok)
export function badges(p, st = {}) {
  const out = [];
  const ac = st.academy_done || 0, team = st.team_size || 0;
  const goals = normalizeGoals(p?.goals);
  if (completeness(p).pct === 100) out.push({ icon: 'ti-id-badge-2', label: 'Profili tam', tip: 'Profilindeki her alanı doldurdu' });
  if (ac >= 1) out.push({ icon: 'ti-school', label: ac >= 25 ? 'Akademi ustası' : ac >= 10 ? 'Akademi öğrencisi' : 'İlk ders', tip: `Akademi'de ${ac} adım tamamladı` });
  if (goals.length) out.push({ icon: 'ti-target-arrow', label: 'Hedefi var', tip: `${goals.length} hedef yazdı` });
  if (goals.some(g => g.done)) out.push({ icon: 'ti-trophy', label: 'Hedef tamamladı', tip: `${goals.filter(g => g.done).length} hedefini tamamladı` });
  if (team >= 1) out.push({ icon: 'ti-users-group', label: team >= 5 ? 'Ekip kurucusu' : 'Sponsor', tip: `Uygulamada ${team} kişiye sponsor` });
  if (st.joined_at && (Date.now() - new Date(st.joined_at)) / 864e5 >= 90) out.push({ icon: 'ti-calendar-heart', label: '90 gün+', tip: 'Üç aydır ekipte' });
  return out;
}

// Instagram kullanıcı adını temizle (@, link)
export function igHandle(v) {
  const s = String(v || '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0];
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s : '';
}
