import assert from 'node:assert/strict';
import * as m from '../js/kazanim/model.js';
import { dailyMetrics } from '../js/olcum/metrics.js';

// Türe göre varsayılan takip günü: mesaj 4, diğerleri 2
assert.equal(m.defaultFollowDays('mesaj'), 4);
assert.equal(m.defaultFollowDays('cevap'), 2);
assert.equal(m.defaultFollowDays('arama'), 2);
assert.equal(m.defaultFollowDays('yuz_yuze'), 2);
assert.equal(m.defaultFollowDays('bilinmeyen'), 2);
assert.deepEqual(m.FOLLOW_DAYS, [2, 4, 10, 30]);
assert.deepEqual(m.QUICK_KINDS.map(k => k.id), ['mesaj', 'cevap', 'arama', 'yuz_yuze']);
// Her hızlı tür, veritabanının kabul ettiği türlerden biri (KINDS = interactions_kind_check)
for (const k of m.QUICK_KINDS) assert.ok(k.id in m.KINDS, k.id);
assert.equal(m.KINDS.cevap, 'Cevap geldi');

// Kanal varsayılanı adayın kanalından
assert.equal(m.quickChannel('WhatsApp').selected, 'WhatsApp');
assert.equal(m.quickChannel('Instagram DM').selected, 'Instagram');
assert.equal(m.quickChannel('yüz yüze').selected, 'Yüz yüze');
assert.equal(m.quickChannel('Bilinmiyor', true).selected, 'WhatsApp');
assert.equal(m.quickChannel(null, false).selected, '');
const gf = m.quickChannel('Google Form');
assert.equal(gf.selected, 'Google Form');
assert.equal(gf.options[0], 'Google Form');
assert.ok(gf.options.includes('WhatsApp'));
assert.equal(m.quickChannel('Instagramcı').selected, 'Instagramcı', 'yalnızca kelime sınırında eşleşir');

// "Cevap geldi" ölçümde temas olarak sayılır
const days = dailyMetrics({ interactions: [
  { prospect_id: 'a', kind: 'mesaj', occurred_at: '2026-12-10T10:00:00' },
  { prospect_id: 'a', kind: 'cevap', occurred_at: '2026-12-10T12:00:00' }
] });
const d = Object.values(days)[0];
assert.equal(d.yeniTemas, 1);
assert.equal(d.takip, 1);
console.log('konuştum testleri geçti');
