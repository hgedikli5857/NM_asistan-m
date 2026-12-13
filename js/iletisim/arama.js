// İletişim → Aramalar: "Arama Takip" mantığı (saf fonksiyonlar, tarayıcı dışında test edilebilir).
//
// Veri NM'nin kendi aday listesinden gelir; ek tablo yok:
//   - Kişiye özel sıklık:  prospects.extra.arama.gun  (gün; yoksa sıcaklık/aşamaya göre varsayılan)
//   - Sıradaki arama:      prospects.next_follow_up_at (Konuştum ve "Aradım" bunu yazar)
//   - Son temas:           prospects.last_contact_at
// Hiç aranmamış ve tarihi olmayan kişiler, hepsi aynı gün düşmesin diye
// sıklık süresine yayılır (id'ye göre sabit, her açılışta aynı gün).

const DAY = 864e5;

// Sıklık seçenekleri (gün) — Arama Takip'teki seviyelerle aynı
export const FREQS = [1, 2, 3, 7, 15, 30, 60, 90, 180, 365, 730];

// Varsayılanlar: kişiye sıklık seçilmemişse
export const DEFAULT_SETTINGS = {
  gunlukMax: 20, // 0 = otomatik (herkesin günlük yükü toplamı)
  siklik: { sicak: 2, ilik: 7, soguk: 90, is_ortagi: 15, musteri: 30 }
};

// Yayma başlangıcı: tarihi olmayan kişiler bu günden itibaren dağıtılır
export const SPREAD_START = '2026-12-14';

// Bu aşamalardaki ya da telefonu olmayan kişiler arama listesine girmez
export const SKIP_STAGES = ['pasif'];

// ---------- Tarih (Türkiye günü, "YYYY-MM-DD") ----------
export function dayStr(d = new Date()) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
export function addDayStr(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return dayStr(new Date(y, m - 1, d + n));
}
export function dayDiff(a, b) {
  const p = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / DAY);
}

// "her gün", "3 günde bir", "haftada bir", "ayda bir", "2 yılda bir"
export function freqLabel(g) {
  if (g === 1) return 'Her gün';
  if (g === 7) return 'Haftada bir';
  if (g === 14) return '2 haftada bir';
  if (g % 365 === 0) return g === 365 ? 'Yılda bir' : `${g / 365} yılda bir`;
  if (g % 30 === 0) return g === 30 ? 'Ayda bir' : `${g / 30} ayda bir`;
  return `${g} günde bir`;
}

export function normalizeSettings(s) {
  const src = s && typeof s === 'object' ? s : {};
  const max = Math.round(+src.gunlukMax);
  const siklik = { ...DEFAULT_SETTINGS.siklik };
  for (const k of Object.keys(siklik)) {
    const v = Math.round(+src.siklik?.[k]);
    if (v >= 1 && v <= 730) siklik[k] = v;
  }
  return { gunlukMax: Number.isFinite(max) && max >= 0 ? Math.min(max, 500) : DEFAULT_SETTINGS.gunlukMax, siklik };
}

// Kişinin arama sıklığı (gün)
export function freqOf(p, settings = DEFAULT_SETTINGS) {
  const own = Math.round(+p?.extra?.arama?.gun);
  if (own >= 1 && own <= 730) return own;
  const s = settings.siklik || DEFAULT_SETTINGS.siklik;
  if (p?.stage === 'is_ortagi') return s.is_ortagi;
  if (p?.stage === 'musteri') return s.musteri;
  return s[p?.temperature] || s.soguk;
}

// id'den sabit bir sayı (aynı kişi her açılışta aynı güne düşsün)
export function hashId(id) {
  let h = 2166136261;
  for (const c of String(id || '')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// Sıradaki arama günü ("YYYY-MM-DD") ve kaynağı
//   takip  → next_follow_up_at (elle ya da son aramadan sonra konan tarih)
//   siklik → son temas + sıklık
//   yayma  → hiç temas yok: SPREAD_START (ya da eklenme günü) + id'ye göre 0..sıklık-1 gün
export function dueInfo(p, settings = DEFAULT_SETTINGS) {
  const g = freqOf(p, settings);
  if (p?.next_follow_up_at) {
    const due = dayStr(p.next_follow_up_at);
    // Son temastan bu tarihe kadar olan aralık (Konuştum'da seçilen 2/4 gün gibi): öncelikte bu kullanılır
    const period = p.last_contact_at ? Math.max(1, dayDiff(dayStr(p.last_contact_at), due)) : g;
    return { due, source: 'takip', freq: g, period: Math.min(period, g), followUp: period < g };
  }
  if (p?.last_contact_at) return { due: addDayStr(dayStr(p.last_contact_at), g), source: 'siklik', freq: g, period: g, followUp: false };
  const created = p?.created_at ? dayStr(p.created_at) : SPREAD_START;
  const base = created > SPREAD_START ? created : SPREAD_START;
  return { due: addDayStr(base, hashId(p?.id) % g), source: 'yayma', freq: g, period: g, followUp: false };
}

export function eligible(p) {
  if (!p || p.deleted_at) return false;
  if (SKIP_STAGES.includes(p.stage)) return false;
  return String(p.phone || '').replace(/\D/g, '').length >= 7;
}

// Günlük kota: ayardaki sayı, 0 ise herkesin günlük yükü (1/sıklık) toplamı
export function dailyQuota(people, settings = DEFAULT_SETTINGS) {
  if (settings.gunlukMax > 0) return settings.gunlukMax;
  const load = people.reduce((t, p) => t + 1 / freqOf(p, settings), 0);
  return Math.max(1, Math.ceil(load));
}

const TEMP_RANK = { sicak: 0, ilik: 1, soguk: 2 };
// Sıralama: önce takip günü gelenler, sonra süresine oranla en çok geciken, sonra sıcaklık, sonra isim
function rank(a, b) {
  return (Number(b.followUp) - Number(a.followUp))
    || ((b.late + 1) / b.period - (a.late + 1) / a.period)
    || ((TEMP_RANK[a.p.temperature] ?? 3) - (TEMP_RANK[b.p.temperature] ?? 3))
    || String(a.p.full_name).localeCompare(String(b.p.full_name), 'tr');
}

// Bugünün listesi
//   doneIds: bugün "Aradım" ya da "Ulaşamadım" denen kişiler (listeden çıkar)
//   calledCount: bugün yapılan arama sayısı (kotadan düşer)
// Öncelik: süresine oranla en çok geciken (kısa takip aralığı verilmişse o aralığa göre);
// eşitlikte sıcak > ılık > soğuk.
// Kota dolunca kalanlar sonraki günlere kayar (toplamBekleyen'de görünür).
export function todayList(prospects, { settings = DEFAULT_SETTINGS, today = dayStr(), doneIds = new Set(), calledCount = 0 } = {}) {
  const people = prospects.filter(eligible);
  const due = [];
  for (const p of people) {
    if (doneIds.has(p.id)) continue;
    const info = dueInfo(p, settings);
    if (info.due > today) continue;
    due.push({ p, ...info, late: dayDiff(info.due, today) });
  }
  due.sort(rank);
  const quota = dailyQuota(people, settings);
  const left = Math.max(0, quota - calledCount);
  return { list: due.slice(0, left), quota, totalDue: due.length, people: people.length };
}

// "Aradım" sonrası sonraki arama: kaç gün sonra?
//   choice: 'normal' (sıklık) | 7 | 14 | 30 | 'YYYY-MM-DD'
export function nextDays(choice, freq, today = dayStr()) {
  if (choice === 'normal' || choice == null || choice === '') return freq;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(choice))) return Math.max(1, Math.min(365, dayDiff(today, choice)));
  const n = Math.round(+choice);
  return n >= 1 && n <= 365 ? n : freq;
}

export const NEXT_OPTIONS = [
  { id: 'normal', label: 'Sıklığa göre' },
  { id: '7', label: '1 hafta' },
  { id: '14', label: '2 hafta' },
  { id: '30', label: '1 ay' },
  { id: 'tarih', label: 'Tarih seç' }
];

// Ulaşamadım: 2 gün sonra yeniden dene
export const RETRY_DAYS = 2;
export const NO_ANSWER_NOTE = 'Aradım, ulaşamadım';

// "3 gün gecikti" gibi
export function lateLabel(late) {
  if (late <= 0) return '';
  return `${late} gün gecikti`;
}

// tel: bağlantısı için numara
export const telHref = phone => 'tel:' + String(phone || '').replace(/[^\d+]/g, '');

// ---------- Takvim: önümüzdeki günlerin tahmini listesi ----------
// Bugünün listesindekiler bugün aranmış sayılır ve sıklıklarına göre ileri kayar;
// sonraki her gün aynı kurallarla (kota, öncelik) seçilir. Arama Takip'teki gibi.
// Dönen: [{ day: 'YYYY-MM-DD', people: [{ n: ad, t: telefon, f: takip günü mü }] }]
export function projectDays(prospects, { settings = DEFAULT_SETTINGS, today = dayStr(), doneIds = new Set(), calledCount = 0, days = 14 } = {}) {
  const first = todayList(prospects, { settings, today, doneIds, calledCount });
  const quota = first.quota;
  const inFirst = new Set(first.list.map(x => x.p.id));
  const sim = prospects.filter(eligible).map(p => {
    const info = dueInfo(p, settings);
    if (inFirst.has(p.id)) return { p, freq: info.freq, period: info.freq, followUp: false, due: addDayStr(today, info.freq) };
    return { p, freq: info.freq, period: info.period, followUp: info.followUp, due: info.due };
  });
  const pick = x => {
    const tags = visibleTags(x.p);
    const name = String(x.p.full_name || '').slice(0, 80) + (tags.length ? ' 🏷️ ' + tags.join(', ').slice(0, 80) : '');
    return { n: name, t: String(x.p.phone || '').slice(0, 30), f: !!x.followUp };
  };
  const out = [{ day: today, people: first.list.map(pick) }];
  for (let i = 1; i < days; i++) {
    const g = addDayStr(today, i);
    const due = sim.filter(x => x.due <= g).map(x => Object.assign(x, { late: dayDiff(x.due, g) }));
    due.sort(rank);
    const chosen = due.slice(0, quota);
    out.push({ day: g, people: chosen.map(pick) });
    for (const x of chosen) { x.due = addDayStr(g, x.freq); x.period = x.freq; x.followUp = false; }
  }
  return out.filter(d => d.people.length);
}

// Takvim ayarı: açık mı, hatırlatma saati ("HH:MM")
export const DEFAULT_CAL = { on: true, at: '10:00' };
export function normalizeCal(c) {
  const src = c && typeof c === 'object' ? c : {};
  const at = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(src.at || '')) ? src.at : DEFAULT_CAL.at;
  return { on: src.on === undefined ? DEFAULT_CAL.on : !!src.on, at };
}

// ---------- Etiketler (Arama Takip'teki gibi renkli) ----------
// Etiketler adayın kendi tags alanında (Kazanım'dakiyle aynı). Renkler bu cihazda tutulur.
// Sistem etiketleri: "!" (çalışma dışı grup) hiç gösterilmez; bot ve form etiketlerini
// uygulamanın kendisi koyar, adı değiştirilemez ve silinemez.
export const HIDDEN_TAGS = ['!'];
export const SYSTEM_TAGS = ['!', 'WhatsApp bot', 'Google formu'];
export const TAG_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#9333ea', '#0891b2', '#db2777', '#64748b'];
export const MAX_TAGS = 10;

// Hazır etiketler (Hakan'ın Arama Takip'teki etiketleri) ve renkleri; her cihazda görünür
export const DEFAULT_TAGS = [
  { name: 'Yeni aday', color: '#2563eb' },
  { name: 'Müşteri', color: '#16a34a' },
  { name: 'Ekip üyesi', color: '#9333ea' },
  { name: 'Önemli', color: '#dc2626' },
  { name: 'Misafir', color: '#2563eb' },
  { name: 'Bayiler', color: '#9333ea' },
  { name: 'Liderler', color: '#f59e0b' },
  { name: 'Akrabalar', color: '#0891b2' },
  { name: 'İş çevresi', color: '#db2777' },
  { name: 'Cemaat', color: '#64748b' },
  { name: 'Samimi Arkadaşlar', color: '#2563eb' }
];
export const MAX_TAG_LEN = 30;

export function tagColor(name, colors = {}) {
  const c = colors[name];
  if (TAG_COLORS.includes(c)) return c;
  const d = DEFAULT_TAGS.find(t => t.name === name);
  if (d) return d.color;
  return TAG_COLORS[hashId(name) % TAG_COLORS.length];
}

export const cleanTag = t => String(t || '').trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LEN);

// Görünen etiket listesi: kullanılanlar (kaç kişide) + hazır etiketler + bu cihazda eklenenler.
// removed: bu cihazda silinen hazır etiketler (kimsede yoksa listede görünmez)
export function tagCatalog(prospects, extra = [], removed = []) {
  const m = new Map();
  for (const p of prospects) for (const t of p.tags || []) if (!HIDDEN_TAGS.includes(t)) m.set(t, (m.get(t) || 0) + 1);
  for (const d of DEFAULT_TAGS) if (!m.has(d.name) && !removed.includes(d.name)) m.set(d.name, 0);
  for (const t of extra) { const c = cleanTag(t); if (c && !HIDDEN_TAGS.includes(c) && !m.has(c)) m.set(c, 0); }
  return [...m.entries()]
    .map(([name, count]) => ({ name, count, system: SYSTEM_TAGS.includes(name) }))
    .sort((a, b) => b.count - a.count || defIdx(a.name) - defIdx(b.name) || a.name.localeCompare(b.name, 'tr'));
}

function defIdx(name) { const i = DEFAULT_TAGS.findIndex(t => t.name === name); return i < 0 ? 99 : i; }

export const visibleTags = p => (p?.tags || []).filter(t => !HIDDEN_TAGS.includes(t));

// Etiketi aç/kapat; gizli etiketler ("!") korunur, en fazla 10 etiket
export function toggleTag(tags, name) {
  const t = cleanTag(name);
  const list = [...new Set(tags || [])];
  if (!t) return list;
  if (list.includes(t)) return list.filter(x => x !== t);
  return list.length >= MAX_TAGS ? list : [...list, t];
}

// Bir etiketi yeniden adlandır (yeni ad boşsa kaldırır); tekrar eden ad birleşir
export function renameTag(tags, from, to) {
  const t = cleanTag(to);
  const out = [];
  for (const x of tags || []) {
    const v = x === from ? t : x;
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}
