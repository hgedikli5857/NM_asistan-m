// NM Departmanı — Medya sunucusu: stok video/fotoğraf (Pixabay ya da Pexels) ve AI görsel (Gemini)
// Anahtarlar sunucuda gizli: PIXABAY_API_KEY (öncelikli) ya da PEXELS_API_KEY, GEMINI_API_KEY. Yalnızca giriş yapmış kullanıcılar.
//   { action: 'status' }                                  → hangi servisler hazır
//   { action: 'stok', q, kind: 'video'|'foto', page? }    → stok sonuçları (dikey öncelikli)
//   { action: 'indir', url }                              → stok dosyasını aktar (CORS için)
//   { action: 'gorsel', prompt, oran: '9:16'|'4:5'|'1:1' } → Gemini görseli (base64)
import { createClient } from 'npm:@supabase/supabase-js@2';

const IMAGE_MODEL = 'gemini-3.1-flash-image';
const DAILY_LIMIT = 60;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type PexFile = { link: string; width: number; height: number; file_type: string; quality?: string };

// Dikey ve 1080 genişliği geçmeyen en iyi MP4
function bestFile(files: PexFile[]): PexFile | null {
  const mp4 = files.filter(f => f.file_type === 'video/mp4' && f.width && f.height);
  const portrait = mp4.filter(f => f.height >= f.width);
  const pool = (portrait.length ? portrait : mp4).filter(f => f.width <= 1080);
  const list = pool.length ? pool : mp4;
  return list.sort((a, b) => b.width - a.width)[0] || null;
}

type PixVid = { url: string; width: number; height: number; size: number; thumbnail: string };
// Pixabay: dikey kırpma için 1920 genişliği geçmeyen, 40 MB altı en büyük boyut
function pixFile(v: Record<string, PixVid>): PixVid | null {
  const list = ['medium', 'small', 'tiny'].map(k => v[k]).filter(f => f && f.url && f.width && (!f.size || f.size < 40 * 1048576));
  return list[0] || null;
}
// Türkçe arama sonuç vermezse kısa İngilizce anahtar kelimelere çevir (stok etiketleri çoğunlukla İngilizce)
async function toEnglish(q: string): Promise<string | null> {
  const key = Deno.env.get('ANTHROPIC_API_KEY');
  if (!key) return null;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 30, thinking: { type: 'disabled' },
        messages: [{ role: 'user', content: `Translate this stock-video search into 1-3 simple English keywords. Reply with the keywords only, lowercase, no punctuation.\n\n${q}` }] })
    });
    const d = await r.json();
    const t = (d.content || []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join(' ').trim();
    return t && /^[a-z0-9 \-]{2,60}$/i.test(t) ? t.toLowerCase() : null;
  } catch { return null; }
}

async function pixabay(key: string, q: string, video: boolean, page: number, lang = 'tr') {
  const qs = new URLSearchParams({ key, q, lang, per_page: '18', page: String(page), safesearch: 'true' });
  if (!video) { qs.set('orientation', 'vertical'); qs.set('image_type', 'photo'); }
  const r = await fetch(`https://pixabay.com/api/${video ? 'videos/' : ''}?${qs}`);
  if (!r.ok) {
    const msg = (await r.text().catch(() => '')).slice(0, 200);
    if (r.status === 429) throw new Error('Çok fazla arama yapıldı; bir dakika sonra tekrar dene.');
    if (/api key/i.test(msg)) throw new Error('Pixabay anahtarı geçersiz. Supabase Secrets\'taki PIXABAY_API_KEY değerini kontrol et: yalnızca anahtarın kendisi olmalı (boşluk, tırnak ya da "key=" olmadan).');
    throw new Error(`Pixabay HTTP ${r.status}: ${msg}`);
  }
  const data = await r.json();
  const hits = data.hits || [];
  const items = video
    ? hits.map((h: { id: number; duration: number; pageURL: string; user: string; tags: string; videos: Record<string, PixVid> }) => {
        const f = pixFile(h.videos || {});
        return f && { id: h.id, thumb: f.thumbnail || h.videos?.tiny?.thumbnail, dur: h.duration, file: f.url, w: f.width, h: f.height, by: h.user, page: h.pageURL, alt: h.tags };
      }).filter(Boolean)
    : hits.map((h: { id: number; pageURL: string; user: string; tags: string; webformatURL: string; largeImageURL: string; imageWidth: number; imageHeight: number }) =>
        ({ id: h.id, thumb: h.webformatURL, file: h.largeImageURL, w: h.imageWidth, h: h.imageHeight, by: h.user, page: h.pageURL, alt: h.tags }));
  return { items, more: page * 18 < (data.totalHits || 0), source: 'Pixabay' };
}

const STYLE = 'Dikey sosyal medya görseli. Fotoğraf gerçekçiliğinde, doğal ışık, sıcak ve samimi atmosfer. ' +
  'Görselde hiçbir yazı, harf, logo, marka, filigran ya da ürün etiketi olmasın. Tanınmış kişi olmasın. ' +
  'Sağlıkla ilgili tedavi, önce/sonra ya da abartılı vaat çağrıştıran sahne olmasın. Konunun üst ve alt kısmında yazı için sade boşluk bırak.';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const authHeader = req.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);
    const url = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const pexKey = Deno.env.get('PEXELS_API_KEY');
    const pixKey = (Deno.env.get('PIXABAY_API_KEY') || '').trim().replace(/^key=/i, '').replace(/^["']|["']$/g, '');
    const gemKey = Deno.env.get('GEMINI_API_KEY');
    const body = await req.json().catch(() => ({}));

    if (body.action === 'status') return json({ stok: !!(pixKey || pexKey), kaynak: pixKey ? 'Pixabay' : pexKey ? 'Pexels' : null, gorsel: !!gemKey });

    if (body.action === 'stok') {
      if (!pixKey && !pexKey) return json({ error: 'no_key', message: 'Sunucuda PIXABAY_API_KEY tanımlı değil.' }, 503);
      const q = String(body.q || '').trim().slice(0, 100);
      if (q.length < 2) return json({ error: 'bad_request', message: 'Arama kelimesi yaz.' }, 400);
      const page = Math.min(Math.max(Number(body.page) || 1, 1), 20);
      const video = body.kind !== 'foto';
      if (pixKey) {
        try {
          const lang = body.lang === 'en' ? 'en' : 'tr';
          let res = await pixabay(pixKey, q, video, page, lang);
          let used = q;
          // Arşiv küçük ve tüm kelimeler birlikte aranıyor: sonuç azsa son kelimeyi atarak genişlet, sonuçları birleştir
          if (page === 1 && res.items.length < 8) {
            const words = q.split(/\s+/).filter(Boolean);
            for (let n = words.length - 1; n >= 1 && res.items.length < 12; n--) {
              const more = await pixabay(pixKey, words.slice(0, n).join(' '), video, 1, lang).catch(() => null);
              if (!more) break;
              const seen = new Set(res.items.map((x: { id: number }) => x.id));
              res = { ...res, items: [...res.items, ...more.items.filter((x: { id: number }) => !seen.has(x.id))], more: false };
            }
          }
          if (!res.items.length && page === 1 && lang === 'tr') {
            const en = await toEnglish(q);
            if (en && en !== q.toLowerCase()) { res = await pixabay(pixKey, en, video, page, 'en'); used = en; }
          }
          return json({ ...res, page, q: used });
        }
        catch (e) { return json({ error: 'upstream', message: String((e as Error).message) }, 502); }
      }
      const qs = new URLSearchParams({ query: q, orientation: 'portrait', per_page: '15', page: String(page), locale: 'tr-TR' });
      const r = await fetch(`https://api.pexels.com/${video ? 'videos/search' : 'v1/search'}?${qs}`, { headers: { Authorization: pexKey } });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: 'upstream', message: data?.error || `Pexels HTTP ${r.status}` }, 502);
      const items = video
        ? (data.videos || []).map((v: { id: number; image: string; duration: number; url: string; user?: { name: string }; video_files: PexFile[] }) => {
            const f = bestFile(v.video_files || []);
            return f && { id: v.id, thumb: v.image, dur: v.duration, file: f.link, w: f.width, h: f.height, by: v.user?.name || '', page: v.url };
          }).filter(Boolean)
        : (data.photos || []).map((p: { id: number; url: string; photographer: string; width: number; height: number; alt?: string; src: Record<string, string> }) =>
            ({ id: p.id, thumb: p.src.medium, file: p.src.large2x || p.src.original, w: p.width, h: p.height, by: p.photographer, page: p.url, alt: p.alt || '' }));
      return json({ items, page, more: !!data.next_page, source: 'Pexels' });
    }

    if (body.action === 'indir') {
      const u = String(body.url || '');
      let host = '';
      try { host = new URL(u).hostname; } catch { /* geçersiz */ }
      if (!/(^|\.)pexels\.com$/.test(host) && !/(^|\.)pixabay\.com$/.test(host)) return json({ error: 'bad_url' }, 400);
      const r = await fetch(u);
      if (!r.ok || !r.body) return json({ error: 'upstream', message: `İndirilemedi (HTTP ${r.status})` }, 502);
      const len = Number(r.headers.get('content-length') || 0);
      if (len > 80 * 1048576) return json({ error: 'too_big', message: 'Dosya çok büyük; başka bir klip seç.' }, 413);
      return new Response(r.body, { headers: { ...cors, 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', ...(len ? { 'Content-Length': String(len) } : {}) } });
    }

    if (body.action === 'gorsel') {
      if (!gemKey) return json({ error: 'no_key', message: 'Sunucuda GEMINI_API_KEY tanımlı değil.' }, 503);
      const prompt = String(body.prompt || '').trim().slice(0, 1500);
      if (prompt.length < 3) return json({ error: 'bad_request', message: 'Görseli birkaç kelimeyle anlat.' }, 400);
      const oran = ['9:16', '4:5', '1:1'].includes(body.oran) ? body.oran : '9:16';
      const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: remaining, error } = await admin.rpc('ai_consume', { p_user: user.id, p_limit: DAILY_LIMIT });
      if (error) return json({ error: 'usage_error' }, 500);
      if (remaining < 0) return json({ error: 'limit', message: `Bugünkü AI kullanım hakkın doldu (${DAILY_LIMIT}). Yarın yenilenir.` }, 429);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': gemKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${STYLE}\n\nKonu: ${prompt}` }] }],
          generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: oran } }
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return json({ error: 'upstream', message: data?.error?.message || `Gemini HTTP ${r.status}` }, 502);
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const img = parts.find((p: { inlineData?: { data: string; mimeType: string } }) => p.inlineData?.data)?.inlineData;
      if (!img) {
        const why = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'bilinmiyor';
        return json({ error: 'empty', message: `Görsel üretilemedi (${why}). Anlatımı değiştirip tekrar dene.` }, 502);
      }
      return json({ b64: img.data, mime: img.mimeType || 'image/png', remaining });
    }

    return json({ error: 'bad_request' }, 400);
  } catch (e) {
    return json({ error: 'server', message: String((e as Error)?.message || e).slice(0, 400) }, 500);
  }
});
