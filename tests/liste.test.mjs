import assert from 'node:assert/strict';
import { parseBulk, splitNew, contactsToText, spreadFollowUps, nextGoal, LIST_CATEGORIES } from '../js/kazanim/liste.js';

const rows = parseBulk(`Ayşe Yılmaz
Mehmet Demir, 0532 123 45 67
1. Ali Kaya - 05551234567
- Zeynep
05441112233 Can Ak


123`);
assert.deepEqual(rows.map(r => r.full_name), ['Ayşe Yılmaz', 'Mehmet Demir', 'Ali Kaya', 'Zeynep', 'Can Ak']);
assert.equal(rows[1].phone, '05321234567');
assert.equal(rows[2].phone, '05551234567');
assert.equal(rows[4].phone, '05441112233');
assert.equal(rows[0].phone, null);

// Tekrarlar: mevcut listede isimle ya da telefonla olanlar, metin içi tekrarlar
const { fresh, dupes } = splitNew(
  [...rows, { full_name: 'ayşe  yılmaz', phone: null }, { full_name: 'Başka İsim', phone: '+90 532 123 45 67' }],
  [{ full_name: 'Zeynep', phone: null }]);
assert.deepEqual(fresh.map(r => r.full_name), ['Ayşe Yılmaz', 'Mehmet Demir', 'Ali Kaya', 'Can Ak']);
assert.equal(dupes.length, 3);

assert.equal(contactsToText([{ name: ['Ece'], tel: ['0533 000 00 00'] }, { name: [], tel: [] }, { name: ['Kerem'] }]), 'Ece, 0533 000 00 00\nKerem');

const ids = Array.from({ length: 12 }, (_, i) => 'p' + i);
const sp = spreadFollowUps(ids, { start: new Date('2026-12-09T08:00:00'), perDay: 5 });
assert.equal(new Date(sp.p0).getDate(), 9); assert.equal(new Date(sp.p4).getDate(), 9);
assert.equal(new Date(sp.p5).getDate(), 10); assert.equal(new Date(sp.p11).getDate(), 11);

assert.equal(nextGoal(0), 20); assert.equal(nextGoal(20), 50); assert.equal(nextGoal(120), null);
assert.equal(LIST_CATEGORIES.length, 9);
console.log('liste ok');
