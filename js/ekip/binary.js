// Binary ağaç (sol/sağ kol) için saf mantık: bonus dilimi, kol sayıları, yerleştirme, AI bağlamı.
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

// Aktiflik gün sayacı: bitişe kaç gün kaldı (geçtiyse eksi), tarih yoksa null
const dayStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export function activeDays(node, today = new Date()) {
  if (!node?.active_until) return null;
  return Math.round((dayStart(node.active_until + 'T00:00:00') - dayStart(today)) / 864e5);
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
// Yenileme: bugünden itibaren süre kadar (bitiş ileri bir tarihteyse onun üstüne eklenmez; sipariş günü esas alınır)
export function renewedUntil(period = 30, today = new Date()) {
  const d = dayStart(today); d.setDate(d.getDate() + Number(period || 30));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Önümüzdeki `within` gün içinde aktifliği bitecekler (bitmişler hariç), en yakın önce
export function expiringSoon(nodes, within = 7, today = new Date()) {
  return nodes.map(x => ({ x, d: activeDays(x, today) })).filter(o => o.d != null && o.d >= 0 && o.d <= within)
    .sort((a, b) => a.d - b.d).map(o => o.x);
}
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
  const c = childOf(nodes, id, side);
  return c ? 1 + descendants(nodes, c.id).length : 0;
}
export function pathTo(nodes, id) {
  const p = [], seen = new Set();
  let cur = nodes.find(x => x.id === id);
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); p.unshift(cur.id); cur = nodes.find(x => x.id === cur.parent_id); }
  return p;
}

// Kol boş mu? (düzenlenen kişinin kendi yeri sayılmaz)
export const slotFree = (nodes, parentId, side, exceptId = null) =>
  !nodes.some(x => x.parent_id === parentId && x.side === side && x.id !== exceptId);

// Kişi kendi altına taşınamaz
export const wouldCycle = (nodes, id, parentId) =>
  id === parentId || descendants(nodes, id).some(d => d.id === parentId);

// Uygulamaya katılmış ama ağaca yerleştirilmemiş ekip üyeleri
export function unplaced(team, nodes) {
  const placed = new Set(nodes.map(x => x.member_user_id).filter(Boolean));
  return team.filter(m => !placed.has(m.user_id));
}

// Yeni üye için öneri: sponsorunun düğümü (yoksa kök), ilk boş kol
export function suggestSlot(nodes, member) {
  const root = rootOf(nodes);
  const parent = nodes.find(x => x.member_user_id && x.member_user_id === member.sponsor_user_id) || root;
  if (!parent) return { parentId: null, side: null };
  const side = ['L', 'R'].find(s => slotFree(nodes, parent.id, s)) || 'L';
  return { parentId: parent.id, side };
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
