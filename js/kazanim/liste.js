// Liste çalışması: hafıza tetikleyici kategoriler, toplu metni kişilere ayırma, tekrar ayıklama, İlk 20 dağıtımı.
// Saf fonksiyonlar (tarayıcıya ve veritabanına dokunmaz) — tests/liste.test.mjs ile test edilir.
import { waNumber } from './model.js';

// Hafıza turu: her kategori kişiye "kimleri unuttum?" diye sordurur. Yargılamadan yazılır.
export const LIST_CATEGORIES = [
  { id: 'aile', label: 'Aile ve akrabalar', icon: 'ti-home-heart', prompts: ['Anne, baba, kardeşler', 'Kuzenler, teyze, hala, amca, dayı ve çocukları', 'Eşinin ya da partnerinin ailesi'] },
  { id: 'arkadas', label: 'Yakın arkadaşlar', icon: 'ti-friends', prompts: ['Sık görüştüğün arkadaşların', 'Çocukluk arkadaşların', 'Arkadaşlarının eşleri'] },
  { id: 'is', label: 'İş ve meslek', icon: 'ti-briefcase', prompts: ['Şimdiki ve eski iş arkadaşların', 'Müşterilerin, tedarikçilerin', 'Eski yöneticilerin, stajyerler'] },
  { id: 'okul', label: 'Okul', icon: 'ti-school', prompts: ['Lise ve üniversite arkadaşların', 'Öğretmenlerin, hocaların', 'Çocuklarının okulundaki veliler'] },
  { id: 'komsu', label: 'Komşular ve çevre', icon: 'ti-building-community', prompts: ['Apartman ve site komşuların', 'Eski evlerinden komşuların', 'Mahalle esnafı'] },
  { id: 'hobi', label: 'Hobi ve gruplar', icon: 'ti-run', prompts: ['Spor salonu, takım, yürüyüş grubu', 'Kurs, dernek, gönüllü çalışma', 'Oyun, müzik, kitap grupları'] },
  { id: 'hizmet', label: 'Hizmet aldıkların', icon: 'ti-scissors', prompts: ['Kuaför, berber, terzi', 'Emlakçı, sigortacı, muhasebeci', 'Sık gittiğin kafe ve dükkânlar'] },
  { id: 'sosyal', label: 'Sosyal medya', icon: 'ti-brand-instagram', prompts: ['Instagram\'da mesajlaştıkların', 'WhatsApp gruplarındaki tanıdıkların', 'LinkedIn ve Facebook bağlantıların'] },
  { id: 'diger', label: 'Diğer', icon: 'ti-dots', prompts: ['Askerlik ya da yurt arkadaşların', 'Tatilde, düğünde tanıştıkların', 'Eskiden yaşadığın şehirdeki tanıdıkların'] }
];
export const categoryLabel = id => LIST_CATEGORIES.find(c => c.id === id)?.label || 'Kategorisiz';

// Hedef basamakları: önce 20, sonra 50, sonra 100
export const LIST_GOALS = [20, 50, 100];
export const nextGoal = n => LIST_GOALS.find(g => n < g) || null;

export const normName = s => String(s || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();

const PHONE_RE = /(\+?\d[\d\s().-]{8,}\d)/;
// Her satır bir kişi: "Ayşe Yılmaz", "Ayşe Yılmaz, 0532 123 45 67", "Ayşe Yılmaz - 05321234567", "05321234567 Ayşe"
export function parseBulk(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.replace(/^\s*(\d+[.)]|[-*•])\s+/, '').trim(); // "1. ", "- " gibi liste işaretleri
    if (!line) continue;
    let phone = null;
    const m = line.match(PHONE_RE);
    if (m) { phone = m[1].replace(/[^\d+]/g, ''); line = line.replace(m[1], ' '); }
    const name = line.replace(/[,;|\t]+/g, ' ').replace(/\s[-–]\s?|\s?[-–]\s/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name || !/\p{L}/u.test(name)) continue;
    out.push({ full_name: name, phone: phone && phone.replace(/\D/g, '').length >= 10 ? phone : null });
  }
  return out;
}

// Mevcut listede olanları ve metnin kendi içindeki tekrarları ayır
export function splitNew(rows, existing) {
  const names = new Set(existing.map(p => normName(p.full_name)));
  const phones = new Set(existing.map(p => waNumber(p.phone)).filter(Boolean));
  const fresh = [], dupes = [];
  for (const r of rows) {
    const n = normName(r.full_name), ph = waNumber(r.phone);
    if (names.has(n) || (ph && phones.has(ph))) { dupes.push(r); continue; }
    names.add(n); if (ph) phones.add(ph);
    fresh.push(r);
  }
  return { fresh, dupes };
}

// Rehberden seçilen kişileri (Contact Picker) metin satırına çevir; kullanıcı eklemeden önce görür
export function contactsToText(contacts) {
  return (contacts || []).map(c => {
    const name = (c.name || [])[0] || '';
    const tel = (c.tel || [])[0] || '';
    return [name, tel].filter(Boolean).join(', ');
  }).filter(Boolean).join('\n');
}

// İlk 20 için takip günleri: günde `perDay` kişi, bugünden başlayarak (zaten tarihi olanlara dokunma)
export function spreadFollowUps(ids, { start = new Date(), perDay = 5, hour = 10 } = {}) {
  const out = {};
  ids.forEach((id, i) => {
    const d = new Date(start);
    d.setHours(hour, 0, 0, 0);
    d.setDate(d.getDate() + Math.floor(i / perDay));
    out[id] = d.toISOString();
  });
  return out;
}
