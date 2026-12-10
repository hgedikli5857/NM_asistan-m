import assert from 'node:assert/strict';
import { relatedOf } from '../js/akademi/library.js';
const I = [
  { id: 'g', title: 'Davet rehberi', published: true, related_ids: ['v2', 'v1'] },
  { id: 'v1', title: 'Video 1', published: true },
  { id: 'v2', title: 'Video 2', published: true },
  { id: 'v3', title: 'Video 3', published: true, related_ids: ['g'] },
  { id: 'v4', title: 'Taslak', published: false, related_ids: ['g'] }
];
assert.deepEqual(relatedOf(I, I[0]).map(x => x.id), ['v2', 'v1', 'v3'], 'sıra korunur, ters bağ eklenir, taslak gizli');
assert.deepEqual(relatedOf(I, I[1]).map(x => x.id), ['g'], 'video rehberi gösterir');
assert.deepEqual(relatedOf(I, I[0], () => true).map(x => x.id), ['v2', 'v1', 'v3', 'v4']);
assert.deepEqual(relatedOf(I, null), []);
console.log('ilgili materyal testleri geçti');
