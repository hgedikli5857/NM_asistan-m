import assert from 'node:assert/strict';
import { tierOf, nextTier, estBonus, rootOf, childOf, legCount, pathTo, legMembers, suggestSide, wouldCycle, unplaced, suggestSlot, aiContext } from '../js/ekip/binary.js';

// Bonus dilimleri
assert.equal(tierOf(null), null);
assert.equal(tierOf(99), null);
assert.equal(tierOf(100).p, 11);
assert.equal(tierOf(499).p, 13);
assert.equal(tierOf(500).p, 15);
assert.equal(tierOf(1000).p, 19);
assert.equal(tierOf(5000).p, 19);
assert.equal(nextTier(300).qv, 500);
assert.equal(nextTier(1000), null);
assert.deepEqual(estBonus({ entry_qv: 1000, left_cv: 8000, right_cv: 12000 }), { weak: 8000, p: 19, usd: 1520 }, 'görseldeki örnek: 8.000 CV × %19 = 1.520$');
assert.equal(estBonus({ entry_qv: 50, left_cv: 100, right_cv: 100 }), null);

// Ağaç: ekran görüntüsündeki yapı
const N = [
  { id: 'h', parent_id: null, side: null, full_name: 'Hakan Gedikli', member_user_id: 'u-h', status: 'aktif' },
  { id: 'i', parent_id: 'h', side: 'L', full_name: 'Ismail Cimen', status: 'aktif' },
  { id: 'z', parent_id: 'h', side: 'R', full_name: 'Zuleyha Sahin', member_user_id: 'u-z', status: 'aktif' },
  { id: 'e', parent_id: 'i', side: 'L', full_name: 'Esma', status: 'aktif' },
  { id: 'n', parent_id: 'z', side: 'R', full_name: 'Nursin Aras', status: 'aktif', phone: '05550000000' },
  { id: 'a', parent_id: 'n', side: 'L', full_name: 'Ayla Kocaer', status: 'aktif' },
  { id: 'y', parent_id: 'n', side: 'R', full_name: 'Nuray Saygınar', status: 'aktif' }
];
assert.equal(rootOf(N).id, 'h');
assert.equal(childOf(N, 'z', 'R').id, 'n');
assert.equal(legCount(N, 'h', 'L'), 2);
assert.equal(legCount(N, 'h', 'R'), 4);
assert.deepEqual(pathTo(N, 'y'), ['h', 'z', 'n', 'y']);
// Bir kolda birden çok kişi
{ const M = [...N, { id: 'n2', parent_id: 'z', side: 'R', full_name: 'İkinci Sağ' }];
  assert.equal(legMembers(M, 'z', 'R').length, 2);
  assert.equal(legCount(M, 'z', 'R'), legCount(N, 'z', 'R') + 1);
  assert.equal(suggestSide(M, 'z'), 'L', 'boş kol önerilir'); }
assert.equal(wouldCycle(N, 'z', 'y'), true, 'kendi alt ekibine taşınamaz');
assert.equal(wouldCycle(N, 'z', 'h'), false);

// Bekleyen üyeler ve yerleştirme önerisi
const team = [{ user_id: 'u-h' }, { user_id: 'u-z' }, { user_id: 'u-new', sponsor_user_id: 'u-z' }, { user_id: 'u-x', sponsor_user_id: 'disari' }];
assert.deepEqual(unplaced(team, N).map(m => m.user_id), ['u-new', 'u-x']);
assert.deepEqual(suggestSlot(N, team[2]), { parentId: 'z', side: 'L' }, 'sponsorunun boş koluna');
assert.deepEqual(suggestSlot(N, team[3]), { parentId: 'h', side: 'L' }, 'sponsoru yoksa köke');
assert.deepEqual(suggestSlot([], team[2]), { parentId: null, side: null });

// AI bağlamı: kişi ve notlar var, telefon yok
const c = aiContext(N[4], N, [{ created_at: '2026-11-28T10:00:00Z', body: 'Hafta sonu sunum yapacak' }], 'Hakan');
assert.ok(c.includes('ODAK KİŞİ: Nursin Aras'));
assert.ok(c.includes('Zuleyha Sahin altında sağ kol'));
assert.ok(c.includes('Hafta sonu sunum yapacak'));
assert.ok(!c.includes('05550000000'), 'telefon AI\'ya gitmez');
console.log('binary ağaç testleri geçti');

// Aktiflik gün sayacı
{
  const { activeDays, activeState, activeLabel, renewedUntil, expiringSoon } = await import('../js/ekip/binary.js');
  const t = new Date('2026-12-09T15:00:00');
  assert.equal(activeDays({ active_until: '2026-12-09' }, t), 0);
  assert.equal(activeDays({ active_until: '2026-12-16' }, t), 7);
  assert.equal(activeDays({ active_until: '2026-12-01' }, t), -8);
  assert.equal(activeDays({}, t), null);
  assert.equal(activeState(8), 'ok'); assert.equal(activeState(7), 'soon'); assert.equal(activeState(-1), 'off');
  assert.equal(activeLabel(0), 'Aktiflik bugün bitiyor'); assert.equal(activeLabel(-2), 'Aktiflik 2 gün önce bitti');
  assert.equal(new Date(renewedUntil(30, t)).getTime(), t.getTime() + 30 * 864e5);
  const { countdown, isActive } = await import('../js/ekip/binary.js');
  const now = new Date('2026-12-09T17:07:00');
  assert.equal(countdown({ active_until: new Date(now.getTime() + ((19 * 24 + 9) * 3600 + 47 * 60 + 6) * 1000).toISOString() }, now).text, '19:09:47:06');
  assert.equal(countdown({ active_until: '2026-12-01' }, now), null, 'biten sayaç yok');
  assert.equal(isActive({ status: 'aktif', active_until: '2026-12-01' }, now), false);
  assert.equal(isActive({ status: 'aktif' }, now), true);
  assert.equal(isActive({ status: 'pasif' }, now), false);
  const soon = expiringSoon([{ id: 'a', active_until: '2026-12-15' }, { id: 'b', active_until: '2026-12-10' }, { id: 'c', active_until: '2026-12-01' }, { id: 'd', active_until: '2027-02-01' }], 7, t);
  assert.deepEqual(soon.map(x => x.id), ['b', 'a']);
  console.log('aktiflik ok');
}

// Üye ↔ elle eklenmiş kart eşleştirme
{
  const { nameScore, matchCandidates } = await import('../js/ekip/binary.js');
  assert.equal(nameScore('HALİL İBRAHİM AKBAŞ', 'Halil İbrahim Akbaş'), 3);
  assert.equal(nameScore('halil ibrahim akbas', 'Halil İbrahim Akbaş'), 3, 'Türkçe harfsiz yazım');
  assert.equal(nameScore('Halil Akbaş', 'Halil İbrahim Akbaş'), 2, 'ikinci ad eksik');
  assert.equal(nameScore('Esma Gedikli', 'Esma Doğan Gedikli'), 2);
  assert.equal(nameScore('Halil Yılmaz', 'Halil İbrahim Akbaş'), 0);
  assert.equal(nameScore('Halil', 'Halil İbrahim Akbaş'), 0, 'tek kelime yetmez');
  const T = [{ id: 'a', full_name: 'Halil İbrahim Akbaş' }, { id: 'b', full_name: 'Halil Akbaş', member_user_id: 'u9' },
             { id: 'c', full_name: 'Ebru Sastım' }];
  assert.deepEqual(matchCandidates({ full_name: 'Halil Akbaş' }, T).map(n => n.id), ['a'], 'bağlı kart önerilmez');
  console.log('eşleştirme testleri geçti');
}
