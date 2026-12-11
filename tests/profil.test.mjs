import assert from 'node:assert/strict';
import { completeness, normalizeGoals, sortGoals, goalDue, normalizeStrengths, badges, igHandle } from '../js/profil/profil.js';

assert.equal(completeness({}).pct, 0);
assert.equal(completeness({}).missing[0], 'Profil resmi');
const full = { avatar_path: 'a.jpg', bio: 'x', why: 'y', goals: [{ t: 'g' }], dreams: 'd', strengths: ['İletişim'], motto: 'm', city: 'İzmir' };
assert.equal(completeness(full).pct, 100);
assert.equal(completeness({ ...full, strengths: [] }).missing.join(), 'Güçlü yönlerim');

const g = normalizeGoals([{ t: '  10 kişilik ekip ', by: '2027-03-01' }, { t: '' }, { t: 'Kitap', by: 'yanlış', done: 1 }, null]);
assert.deepEqual(g, [{ t: '10 kişilik ekip', by: '2027-03-01', done: false }, { t: 'Kitap', by: null, done: true }]);
assert.equal(normalizeGoals(Array.from({ length: 12 }, (_, i) => ({ t: 'h' + i }))).length, 8);
assert.deepEqual(sortGoals([{ t: 'a', by: null, done: false }, { t: 'b', by: '2027-01-01', done: true }, { t: 'c', by: '2026-12-20', done: false }]).map(x => x.t), ['c', 'a', 'b']);

const now = new Date('2026-12-11T12:00:00');
assert.equal(goalDue({ by: '2026-12-11' }, now).text, 'Bugün');
assert.equal(goalDue({ by: '2026-12-15' }, now).cls, 'soon');
assert.equal(goalDue({ by: '2026-12-01' }, now).cls, 'late');
assert.equal(goalDue({ by: '2026-12-15', done: true }, now), null);

assert.deepEqual(normalizeStrengths(['İletişim', 'iletişim', '  Sabır ', '']), ['İletişim', 'Sabır']);

const b = badges(full, { academy_done: 12, team_size: 1, joined_at: '2026-01-01' }).map(x => x.label);
assert.deepEqual(b, ['Profili tam', 'Akademi öğrencisi', 'Hedefi var', 'Sponsor', '90 gün+']);
assert.deepEqual(badges({}, {}), []);

assert.equal(igHandle('@h.gedikli.official'), 'h.gedikli.official');
assert.equal(igHandle('https://www.instagram.com/h.gedikli.official/?hl=tr'), 'h.gedikli.official');
assert.equal(igHandle('boşluk var'), '');
console.log('profil testleri geçti');
