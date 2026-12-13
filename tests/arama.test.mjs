import assert from 'node:assert/strict';
import * as a from '../js/iletisim/arama.js';

const S = a.DEFAULT_SETTINGS;
const today = '2026-12-20';

// Sıklık: kişiye özel > aşama > sıcaklık
assert.equal(a.freqOf({ temperature: 'sicak' }), 2);
assert.equal(a.freqOf({ temperature: 'ilik' }), 7);
assert.equal(a.freqOf({ temperature: 'soguk' }), 90);
assert.equal(a.freqOf({ temperature: 'soguk', stage: 'is_ortagi' }), 15);
assert.equal(a.freqOf({ temperature: 'sicak', extra: { arama: { gun: 30 } } }), 30);
assert.equal(a.freqOf({ temperature: 'sicak', extra: { arama: { gun: 9999 } } }), 2, 'geçersiz sıklık yok sayılır');

// Etiketler
assert.equal(a.freqLabel(1), 'Her gün');
assert.equal(a.freqLabel(7), 'Haftada bir');
assert.equal(a.freqLabel(30), 'Ayda bir');
assert.equal(a.freqLabel(90), '3 ayda bir');
assert.equal(a.freqLabel(730), '2 yılda bir');
assert.equal(a.freqLabel(3), '3 günde bir');

// Tarih yardımcıları
assert.equal(a.addDayStr('2026-12-31', 1), '2027-01-01');
assert.equal(a.dayDiff('2026-12-20', '2026-12-27'), 7);

// Sıradaki arama
const withNext = { id: 'x', temperature: 'soguk', next_follow_up_at: '2026-12-18T07:00:00Z', last_contact_at: '2026-12-16T09:00:00Z' };
const di = a.dueInfo(withNext);
assert.equal(di.due, '2026-12-18');
assert.equal(di.source, 'takip');
assert.equal(di.followUp, true, '2 günlük takip, 90 günlük sıklıktan kısa → takip günü');
assert.equal(a.dueInfo({ id: 'y', temperature: 'ilik', last_contact_at: '2026-12-10T09:00:00Z' }).due, '2026-12-17');
// Yayma: id'ye göre sabit, başlangıçtan itibaren 0..sıklık-1 gün
const sp = a.dueInfo({ id: 'abc', temperature: 'soguk', created_at: '2026-11-19T10:00:00Z' });
assert.equal(sp.source, 'yayma');
assert.ok(sp.due >= a.SPREAD_START && sp.due <= a.addDayStr(a.SPREAD_START, 89));
assert.equal(sp.due, a.dueInfo({ id: 'abc', temperature: 'soguk', created_at: '2026-11-19T10:00:00Z' }).due, 'her seferinde aynı gün');
// 1000 soğuk kişi 90 güne yayılır: hiçbir gün 40'tan fazla düşmez
const counts = {};
for (let i = 0; i < 1000; i++) { const d = a.dueInfo({ id: 'p' + i, temperature: 'soguk' }).due; counts[d] = (counts[d] || 0) + 1; }
assert.ok(Object.keys(counts).length > 80);
assert.ok(Math.max(...Object.values(counts)) < 40);

// Uygunluk
assert.equal(a.eligible({ phone: '0555 111 22 33', stage: 'liste' }), true);
assert.equal(a.eligible({ phone: '', stage: 'liste' }), false);
assert.equal(a.eligible({ phone: '05551112233', stage: 'pasif' }), false);

// Günlük kota
assert.equal(a.dailyQuota([], S), 20);
assert.equal(a.dailyQuota([{ temperature: 'sicak' }, { temperature: 'sicak' }, { temperature: 'ilik' }], { ...S, gunlukMax: 0 }), 2);

// Bugünün listesi
const ppl = [
  { id: 'hot', full_name: 'Ayşe', phone: '05550000001', temperature: 'sicak', stage: 'temas', last_contact_at: '2026-12-15T09:00:00Z' }, // 3 gün gecikti (2 günlük)
  { id: 'fu', full_name: 'Bora', phone: '05550000002', temperature: 'soguk', stage: 'temas', last_contact_at: '2026-12-17T09:00:00Z', next_follow_up_at: '2026-12-19T07:00:00Z' }, // takip günü
  { id: 'future', full_name: 'Cem', phone: '05550000003', temperature: 'sicak', stage: 'temas', last_contact_at: '2026-12-20T09:00:00Z' },
  { id: 'nophone', full_name: 'Deniz', phone: '', temperature: 'sicak', stage: 'temas', last_contact_at: '2026-12-01T09:00:00Z' },
  { id: 'pasif', full_name: 'Ece', phone: '05550000005', temperature: 'sicak', stage: 'pasif', last_contact_at: '2026-12-01T09:00:00Z' }
];
let r = a.todayList(ppl, { today });
assert.deepEqual(r.list.map(x => x.p.id), ['fu', 'hot'], 'takip günü önce, sonra geciken');
assert.equal(r.people, 3);
assert.equal(r.totalDue, 2);
r = a.todayList(ppl, { today, doneIds: new Set(['fu']), calledCount: 1 });
assert.deepEqual(r.list.map(x => x.p.id), ['hot']);
r = a.todayList(ppl, { today, settings: { ...S, gunlukMax: 1 } });
assert.equal(r.list.length, 1);
assert.equal(r.totalDue, 2);
r = a.todayList(ppl, { today, settings: { ...S, gunlukMax: 1 }, calledCount: 1 });
assert.equal(r.list.length, 0, 'kota dolunca liste boş');

// Sonraki arama
assert.equal(a.nextDays('normal', 7, today), 7);
assert.equal(a.nextDays('14', 7, today), 14);
assert.equal(a.nextDays('2026-12-25', 7, today), 5);
assert.equal(a.nextDays('2026-12-10', 7, today), 1, 'geçmiş tarih en az 1 gün');

// Ayarlar
assert.deepEqual(a.normalizeSettings(null), S);
assert.equal(a.normalizeSettings({ gunlukMax: '0' }).gunlukMax, 0);
assert.equal(a.normalizeSettings({ gunlukMax: -5 }).gunlukMax, 20);
assert.equal(a.normalizeSettings({ siklik: { soguk: '30' } }).siklik.soguk, 30);

assert.equal(a.telHref('0 (555) 111-22-33'), 'tel:05551112233');
console.log('arama testleri geçti');

// Takvim projeksiyonu
const proj = a.projectDays(ppl, { today, days: 5 });
assert.equal(proj[0].day, today);
assert.deepEqual(proj[0].people.map(x => x.n), ['Bora', 'Ayşe']);
assert.equal(proj[0].people[0].f, true);
// Ayşe (2 günde bir) bugün aranmış sayılır → 2 gün sonra; Cem (son temas bugün) → 2 gün sonra
const d2 = proj.find(d => d.day === '2026-12-22');
assert.ok(d2 && d2.people.some(x => x.n === 'Ayşe') && d2.people.some(x => x.n === 'Cem'));
assert.ok(!proj.some(d => d.people.some(x => x.n === 'Deniz' || x.n === 'Ece')), 'telefonsuz ve pasif yok');
// Kota her günü sınırlar
const many = Array.from({ length: 50 }, (_, i) => ({ id: 'm' + i, full_name: 'K' + i, phone: '0555000' + String(i).padStart(4, '0'), temperature: 'sicak', stage: 'temas', last_contact_at: '2026-12-10T09:00:00Z' }));
const pm = a.projectDays(many, { today, days: 3, settings: { ...S, gunlukMax: 10 } });
assert.ok(pm.every(d => d.people.length <= 10));
assert.equal(pm.length, 3);
assert.deepEqual(a.normalizeCal(null), { on: true, at: '10:00' });
assert.deepEqual(a.normalizeCal({ on: false, at: '08:30' }), { on: false, at: '08:30' });
assert.equal(a.normalizeCal({ at: '25:00' }).at, '10:00');
console.log('takvim projeksiyonu testleri geçti');

// Etiketler
assert.equal(a.tagColor('Önemli'), a.tagColor('Önemli'), 'aynı ad aynı renk');
assert.equal(a.tagColor('Önemli', { 'Önemli': '#dc2626' }), '#dc2626');
assert.ok(a.TAG_COLORS.includes(a.tagColor('x', { x: 'javascript:alert(1)' })), 'geçersiz renk kullanılmaz');
const cat = a.tagCatalog([{ tags: ['!', 'Önemli'] }, { tags: ['Önemli', 'WhatsApp bot'] }], ['Müşteri', 'Önemli', '!']);
assert.deepEqual(cat.slice(0, 3).map(x => [x.name, x.count, x.system]), [['Önemli', 2, false], ['WhatsApp bot', 1, true], ['Yeni aday', 0, false]]);
assert.equal(cat.length, 2 + a.DEFAULT_TAGS.length - 1, 'hazır etiketler listede, tekrar yok');
assert.ok(!a.tagCatalog([], [], ['Cemaat']).some(x => x.name === 'Cemaat'), 'silinen hazır etiket görünmez');
assert.ok(a.tagCatalog([{ tags: ['Cemaat'] }], [], ['Cemaat']).some(x => x.name === 'Cemaat'), 'kullanılıyorsa görünür');
assert.equal(a.tagColor('Liderler'), '#f59e0b');
assert.equal(a.tagColor('Liderler', { Liderler: '#16a34a' }), '#16a34a');
assert.ok(!a.DEFAULT_TAGS.some(t => t.name === 'Ödeme bekleniyor'));
assert.deepEqual(a.visibleTags({ tags: ['!', 'A'] }), ['A']);
assert.deepEqual(a.toggleTag(['!', 'A'], 'B'), ['!', 'A', 'B']);
assert.deepEqual(a.toggleTag(['!', 'A'], 'A'), ['!']);
assert.equal(a.toggleTag(Array.from({ length: 10 }, (_, i) => 't' + i), 'yeni').length, 10, 'en fazla 10');
assert.deepEqual(a.renameTag(['A', 'B'], 'A', 'B'), ['B'], 'birleşir');
assert.deepEqual(a.renameTag(['A', 'B'], 'A', ''), ['B'], 'boş ad = kaldır');
assert.equal(a.cleanTag('  çok   boşluk  '), 'çok boşluk');
// Takvim satırında etiketler görünür, "!" görünmez
const pt = a.projectDays([{ id: 't1', full_name: 'Tuna', phone: '05550000009', temperature: 'sicak', stage: 'temas', tags: ['!', 'Önemli'], last_contact_at: '2026-12-01T09:00:00Z' }], { today, days: 1 });
assert.equal(pt[0].people[0].n, 'Tuna 🏷️ Önemli');
console.log('etiket testleri geçti');
