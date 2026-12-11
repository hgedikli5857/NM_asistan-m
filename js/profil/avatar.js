// Profil resmi: herkese açık depodan adres, yoksa baş harfler
import { supabase } from '../supabase.js';
import { esc } from '../ui.js';

export const avatarUrl = path => path ? supabase.storage.from('avatar').getPublicUrl(path).data.publicUrl : '';
export const initialsOf = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toLocaleUpperCase('tr-TR') || '?';

export function avatarHtml(name, path, cls = 'avatar') {
  const url = avatarUrl(path);
  return url
    ? `<span class="${cls} has-img"><img src="${esc(url)}" alt="" loading="lazy" decoding="async"></span>`
    : `<span class="${cls}" aria-hidden="true">${esc(initialsOf(name))}</span>`;
}

// Seçilen resmi kare kırp, 512 px JPEG'e küçült (yükleme hızlı, depo küçük)
export async function squareJpeg(file, size = 512) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  bmp.close?.();
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Resim işlenemedi')), 'image/jpeg', .86));
}
