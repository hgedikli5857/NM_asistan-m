// Binary ağaç (sol/sağ kol; her kolda birden çok kişi olabilir) için saf mantık: bonus dilimi, kol sayıları, yerleştirme, AI bağlamı.
export const TIERS = [
  { qv: 100, p: 11 }, { qv: 300, p: 13 }, { qv: 500, p: 15 }, { qv: 700, p: 17 }, { qv: 1000, p: 19 }
];
export const SIDES = { L: 'Sol', R: 'Sağ' };
export const NODE_STATUS = { aktif: 'Aktif', takipte: 'Takipte', pasif: 'Pasif' };

const n = v => Number(v) || 0;

// Giriş QV'sine göre takım bonusu dilimi (yoksa null)
export function tierOf(qv) {
  let t = null;
  for (const x of TIERS) if (n(qv) >= x.qv) t = x;
  return t;
}
export const nextTier = qv => TIERS.find(x => x.qv > n(qv)) || null;

// Tahmini takım bonusu: zayıf kol CV × dilim yüzdesi (USD, kuruşa yuvarlı)
export function estBonus(node) {
  const t = tierOf(node.entry_qv);
  if (!t || (!n(node.left_cv) && !n(node.right_cv))) return null;
  const weak = Math.min(n(node.left_cv), n(node.right_cv));
  return { weak, p: t.p, usd: Math.round(weak * t.p) / 100 };
}

export const rootOf = nodes => nodes.find(x => !x.parent_id) || null;

// Aktiflik sayacı. Bitiş saatli tutulur (One More sayacı gün:saat:dk:sn işler);
// eski kayıtlarda yalnız tarih varsa o günün sonu (23:59) sayılır.
export function untilDate(v) {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + 'T23:59:00');
  const d = new Date(v); return isNaN(d) ? null : d;
}
// Bitişe kalan tam gün (geçtiyse eksi), yoksa null
export function activeDays(node, now = new Date()) {
  const u = untilDate(node?.active_until);
  return u ? Math.floor((u - now) / 864e5) : null;
}
// Geri sayım: { d, h, m, s, text: "19:09:47:06" }; bittiyse ya da yoksa null
export function countdown(node, now = new Date()) {
  const u = untilDate(node?.active_until);
  if (!u || u <= now) return null;
  let t = Math.floor((u - now) / 1000);
  const d = Math.floor(t / 86400); t %= 86400;
  const h = Math.floor(t / 3600); t %= 3600;
  const m = Math.floor(t / 60), s = t % 60;
  const p = v => String(v).padStart(2, '0');
  return { d, h, m, s, text: `${p(d)}:${p(h)}:${p(m)}:${p(s)}` };
}
// ok: 8+ gün · soon: 0-7 gün · off: bitti
export function activeState(days) {
  if (days == null) return null;
  return days < 0 ? 'off' : days <= 7 ? 'soon' : 'ok';
}
export function activeLabel(days) {
  if (days == null) return 'Aktiflik girilmedi';
  if (days < 0) return `Aktiflik ${-days} gün önce bitti`;
  if (days === 0) return 'Aktiflik bugün bitiyor';
  return `Aktifliğe ${days} gün`;
}
// Halka rengi (One More gibi): yeşil aktif, kırmızı aktif değil
export const isActive = (node, now = new Date()) =>
  node.status === 'aktif' && activeState(activeDays(node, now)) !== 'off';
// Yenileme: şu andan itibaren süre kadar (sipariş anı esas)
export function renewedUntil(period = 30, now = new Date()) {
  return new Date(now.getTime() + Number(period || 30) * 864e5).toISOString();
}
// Önümüzdeki `within` gün içinde aktifliği bitecekler (bitmişler hariç), en yakın önce
export function expiringSoon(nodes, within = 7, now = new Date()) {
  return nodes.map(x => ({ x, d: activeDays(x, now) })).filter(o => o.d != null && o.d >= 0 && o.d <= within)
    .sort((a, b) => a.d - b.d).map(o => o.x);
}
// Bir kolda birden fazla kişi olabilir (One More ofis ağacı gibi)
export const legMembers = (nodes, id, side) => nodes.filter(x => x.parent_id === id && x.side === side);
export const childOf = (nodes, id, side) => nodes.find(x => x.parent_id === id && x.side === side) || null;
export const childrenOf = (nodes, id) => nodes.filter(x => x.parent_id === id);

export function descendants(nodes, id) {
  const out = [], seen = new Set([id]), stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const c of childrenOf(nodes, cur)) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); stack.push(c.id); }
  }
  return out;
}
export function legCount(nodes, id, side) {
  return legMembers(nodes, id, side).reduce((t, c) => t + 1 + descendants(nodes, c.id).length, 0);
}
export function pathTo(nodes, id) {
  const p = [], seen = new Set();
  let cur = nodes.find(x => x.id === id);
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); p.unshift(cur.id); cur = nodes.find(x => x.id === cur.parent_id); }
  return p;
}

// Kişi kendi altına taşınamaz
export const wouldCycle = (nodes, id, parentId) =>
  id === parentId || descendants(nodes, id).some(d => d.id === parentId);

// Uygulamaya katılmış ama ağaca yerleştirilmemiş ekip üyeleri
export function unplaced(team, nodes) {
  const placed = new Set(nodes.map(x => x.member_user_id).filter(Boolean));
  return team.filter(m => !placed.has(m.user_id));
}

// Kol önerisi: boş kol, ikisi de doluysa daha az kişili kol
export const suggestSide = (nodes, parentId) =>
  legCount(nodes, parentId, 'R') < legCount(nodes, parentId, 'L') ? 'R' : 'L';

// Yeni üye için öneri: sponsorunun düğümü (yoksa kök) ve önerilen kol
export function suggestSlot(nodes, member) {
  const root = rootOf(nodes);
  const parent = nodes.find(x => x.member_user_id && x.member_user_id === member.sponsor_user_id) || root;
  if (!parent) return { parentId: null, side: null };
  return { parentId: parent.id, side: suggestSide(nodes, parent.id) };
}

// AI'ya gönderilecek bağlam: ad, kariyer, QV/CV, notlar. Telefon gönderilmez.
export function aiContext(node, nodes, notes = [], leaderName = '') {
  const byId = id => nodes.find(x => x.id === id);
  const sp = byId(node.parent_id);
  const t = tierOf(node.entry_qv), nx = nextTier(node.entry_qv);
  const line = x => `- ${x.full_name} | sponsor: ${byId(x.parent_id)?.full_name || '—'}${x.side ? ' / ' + SIDES[x.side].toLowerCase() : ''} | kariyer: ${x.career || 'Guest'} | giriş QV: ${x.entry_qv ?? '?'} | takım QV sol/sağ: ${n(x.left_qv)}/${n(x.right_qv)} | durum: ${NODE_STATUS[x.status] || x.status} | ${activeLabel(activeDays(x))}`;
  const sub = descendants(nodes, node.id);
  return [
    `Sen One More International'da binary (iki kollu) sistemde çalışan ${leaderName || 'bir lider'} için ekip stratejisi danışmanısın.`,
    'Yanıtların Türkçe, kısa, uygulanabilir olsun; önemli yerleri **kalın** yaz, adımları madde madde ver. Gerçekçi ol, kazanç vaat etme.',
    'Takım bonusu dilimleri (giriş QV): 100 QV %11, 300 QV %13, 500 QV %15, 700 QV %17, 1000 QV %19. Bonus zayıf kol CV üzerinden hesaplanır.',
    'Ekip üyesine ya da adaya gidecek bir mesaj yazarsan: "network marketing/MLM" deme, kazanç ve sağlık iddiası yok, baskı yok, kısa ve samimi.',
    '',
    `ODAK KİŞİ: ${node.full_name}${node.one_more_id ? ' (ID ' + node.one_more_id + ')' : ''}`,
    `- Yer: ${sp ? `${sp.full_name} altında ${SIDES[node.side].toLowerCase()} kol` : 'ağacın tepesi'}`,
    `- Kariyer: ${node.career || 'Guest'} | Durum: ${NODE_STATUS[node.status] || node.status} | Katılım: ${node.joined_on || '?'} | ${activeLabel(activeDays(node))}`,
    `- Giriş QV: ${node.entry_qv ?? '?'} → dilim: ${t ? '%' + t.p : 'henüz yok'}${nx ? ` (sonraki %${nx.p} için +${nx.qv - n(node.entry_qv)} QV)` : ''}`,
    `- Takım QV sol/sağ: ${n(node.left_qv)}/${n(node.right_qv)} | CV sol/sağ: ${n(node.left_cv)}/${n(node.right_cv)}`,
    `- Sol kolda ${legCount(nodes, node.id, 'L')}, sağ kolda ${legCount(nodes, node.id, 'R')} kişi`,
    `- Notlar: ${notes.map(x => `[${String(x.created_at).slice(0, 10)}] ${String(x.body).slice(0, 400)}`).join(' | ') || 'yok'}`,
    '',
    `ALT EKİBİ (${sub.length} kişi):`, ...sub.slice(0, 60).map(line),
    '', `TÜM AĞAÇ (${nodes.length} kişi):`, ...nodes.slice(0, 80).map(line)
  ].join('\n');
}

// Uygulamaya katılan üyeyi ağaçtaki elle eklenmiş kartla eşleştirme (isme göre).
// Türkçe harf ve büyük/küçük farkı yok sayılır; ikinci ad farkı tolere edilir.
export function nameKey(s) {
  return String(s || '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
export function nameScore(a, b) {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return 0;
  if (x === y) return 3;
  const p = x.split(' '), q = y.split(' ');
  if (p.length > 1 && q.length > 1 && p[0] === q[0] && p.at(-1) === q.at(-1)) return 2;  // ilk + soyad aynı
  const [s, l] = p.length <= q.length ? [p, q] : [q, p];
  if (s.length > 1 && s.every(t => l.includes(t))) return 1;                             // biri diğerinin içinde
  return 0;
}
// Üye için aday kartlar: henüz bir üyeye bağlanmamış, en iyi eşleşme önce
export function matchCandidates(member, nodes) {
  return nodes.filter(n => !n.member_user_id)
    .map(n => ({ n, s: nameScore(member?.full_name, n.full_name) })).filter(o => o.s > 0)
    .sort((a, b) => b.s - a.s).map(o => o.n);
}
