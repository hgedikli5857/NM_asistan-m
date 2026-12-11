import assert from 'node:assert/strict';
import * as d from '../js/kazanim/mukerrer.js';

const rows = [
  { org_id: 'o', dup_key: 'ali|5321', prospect_id: 'p1', n_interactions: 0, n_appointments: 0, n_tasks: 0, n_consents: 0 },
  { org_id: 'o', dup_key: 'ali|5321', prospect_id: 'p2', n_interactions: 2, n_appointments: 1, n_tasks: 0, n_consents: 0 },
  { org_id: 'o', dup_key: 'veli|5}', prospect_id: 'p3', n_interactions: 0, n_appointments: 0, n_tasks: 0, n_consents: 0 },
  { org_id: 'o', dup_key: 'veli|5}', prospect_id: 'p4', n_interactions: 0, n_appointments: 0, n_tasks: 0, n_consents: 0 },
  { org_id: 'x', dup_key: 'ali|5321', prospect_id: 'p5', n_interactions: 0, n_appointments: 0, n_tasks: 0, n_consents: 0 }
];
const groups = d.groupDuplicates(rows);
assert.equal(groups.length, 2, 'farklı ekipteki tek kayıt grup oluşturmaz');
assert.deepEqual(groups[0].items.map(r => r.prospect_id), ['p1', 'p2']);

const byId = new Map([
  ['p1', { id: 'p1', created_at: '2026-01-01' }],
  ['p2', { id: 'p2', created_at: '2026-02-01' }],
  ['p3', { id: 'p3', created_at: '2026-03-01', extra: { crm: { id: 'c9' } } }],
  ['p4', { id: 'p4', created_at: '2026-01-01' }]
]);
assert.equal(d.pickKeeper(groups[0].items, byId), 'p2', 'bağlı kaydı çok olan önce');
assert.equal(d.pickKeeper(groups[1].items, byId), 'p3', 'bot bağlantılı kayıt önce');
const same = [{ prospect_id: 'b' }, { prospect_id: 'a' }];
assert.equal(d.pickKeeper(same, new Map([['a', { created_at: '2026-01-02' }], ['b', { created_at: '2026-01-01' }]])), 'b', 'eşitse en eski');
assert.equal(d.isCrmLinked({ extra: { crm: { id: 'c', protected: true } } }), false);
assert.equal(d.crmConflict(groups[1].items, byId), false);
assert.equal(d.crmConflict(groups[1].items, new Map([['p3', { extra: { crm: { id: 1 } } }], ['p4', { extra: { crm: { id: 2 } } }]])), true);

const keep = { [groups[0].key]: 'p2', [groups[1].key]: 'p3' };
assert.deepEqual(d.bulkPayload(groups, keep, new Set([groups[0].key])), [{ keep: 'p2', others: ['p1'] }]);
assert.equal(d.bulkPayload(groups, keep, new Set()).length, 0);
assert.equal(d.bulkPayload(groups, keep, new Set(groups.map(g => g.key))).length, 2);

const t = d.previewTotals([
  { others: ['p1'], moved: { interactions: 2, appointments: 1, tasks: 0, consents: 1 }, crm_moved: true },
  { others: ['p4', 'p9'], moved: { interactions: 0, appointments: 0, tasks: 1, consents: 0 } }
]);
assert.deepEqual(t, { groups: 2, records: 3, interactions: 2, appointments: 1, tasks: 1, consents: 1, crmMoved: 1 });

const ids = d.mergedLegacyIds([{ extra: { merged_from: [{ id: 'x', legacy_id: '17' }, { id: 'y' }] } }, {}]);
assert.deepEqual([...ids], ['17']);
console.log('mükerrer testleri geçti');
