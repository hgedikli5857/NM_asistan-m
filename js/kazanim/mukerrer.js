// Mükerrer aday birleştirme: saf yardımcılar (veritabanına dokunmaz, tarayıcı dışında test edilir).
// Gruplama veritabanında yapılır (duplicate_groups: isim küçük harf + boşluksuz, telefon yalnızca rakam);
// birleştirme kuralları da veritabanındadır (merge_prospects) ve önizleme aynı fonksiyonun
// "dry run" sonucudur. Burada yalnızca grupları kurmak, ana kaydı önermek ve özetlemek var.

// Kayıt bot CRM'e bağlı mı (korunan kişiler hariç)
export const isCrmLinked = p => !!(p?.extra?.crm?.id && !p.extra.crm.protected);

const linkCount = r => (r.n_interactions || 0) + (r.n_appointments || 0) + (r.n_tasks || 0) + (r.n_consents || 0);

// duplicate_groups satırları → [{ key, org_id, items: [satır…] }] (sıra korunur)
export function groupDuplicates(rows = []) {
  const map = new Map();
  for (const r of rows) {
    const k = `${r.org_id}|${r.dup_key}`;
    if (!map.has(k)) map.set(k, { key: k, org_id: r.org_id, items: [] });
    map.get(k).items.push(r);
  }
  return [...map.values()].filter(g => g.items.length > 1);
}

// Tutulacak kayıt önerisi: bot CRM'e bağlı → en çok bağlı kaydı (etkileşim, randevu…) olan → en eski → id
export function pickKeeper(items, byId = new Map()) {
  const score = r => {
    const p = byId.get(r.prospect_id) || {};
    return [isCrmLinked(p) ? 0 : 1, -linkCount(r), new Date(p.created_at || 0).getTime(), String(r.prospect_id)];
  };
  return [...items].sort((a, b) => {
    const x = score(a), y = score(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  })[0]?.prospect_id ?? null;
}

// Bir grupta birden çok bot bağlantısı varsa yalnızca ana kaydınki kalır: kullanıcı uyarılmalı
export const crmConflict = (items, byId = new Map()) => items.filter(r => isCrmLinked(byId.get(r.prospect_id))).length > 1;

// Seçili gruplardan merge_prospects_bulk girdisi
export function bulkPayload(groups, keep = {}, selected = new Set()) {
  return groups
    .filter(g => selected.has(g.key))
    .map(g => {
      const k = keep[g.key] || g.items[0].prospect_id;
      return { keep: k, others: g.items.map(r => r.prospect_id).filter(id => id !== k) };
    });
}

// merge_prospects_bulk sonucu → toplamlar
export function previewTotals(results = []) {
  const t = { groups: results.length, records: 0, interactions: 0, appointments: 0, tasks: 0, consents: 0, crmMoved: 0 };
  for (const r of results) {
    t.records += (r.others || []).length;
    for (const k of ['interactions', 'appointments', 'tasks', 'consents']) t[k] += r.moved?.[k] || 0;
    if (r.crm_moved) t.crmMoved++;
  }
  return t;
}

// Birleştirilmiş (pasif) kayıtların eski uygulama kimlikleri: içe aktarma bunları yeniden eklemesin
export function mergedLegacyIds(prospects = []) {
  const out = new Set();
  for (const p of prospects) for (const m of p.extra?.merged_from || []) if (m?.legacy_id) out.add(m.legacy_id);
  return out;
}
