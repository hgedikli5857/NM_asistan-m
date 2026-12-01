import assert from 'node:assert/strict';
import { checkMessage, mergeFindings } from '../js/iletisim/uyum.js';

const cats = s => checkMessage(s).map(f => f.cat);
// "geçir" yalnızca sağlık bağlamında yakalanır
for (const ok of ['Ailemle vakit geçiriyorum', 'Hafta sonunu dışarıda geçirdik', 'Güzel bir gün geçirdim']) assert.ok(!cats(ok).includes('Sağlık iddiası'), ok);
for (const bad of ['Bu ürün ağrımı geçirdi', 'Şikayetlerimi tamamen geçiriyor', 'Sırt ağrısı geçirdi']) assert.ok(cats(bad).includes('Sağlık iddiası'), bad);
assert.ok(cats('Ek gelir için').includes('Gelir ifadesi'));

// Aynı tür tek satırda birleşir, nerede geçtiği yazılır
const m = mergeFindings([['açıklama', checkMessage('ağrımı geçirdi')], ['karusel', checkMessage('Ağrımı geçirdi')]]);
assert.equal(m.length, 1);
assert.deepEqual(m[0].where, ['açıklama', 'karusel']);
assert.equal(m[0].hits.length, 1);
console.log('uyum ok');
