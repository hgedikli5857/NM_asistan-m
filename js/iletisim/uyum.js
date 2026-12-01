// Uyum (compliance) kontrolü: mesajda yasal/etik risk taşıyan ifadeleri bulur.
// Dayanak: Doğrudan Satışlar Hakkında Yönetmelik (hızlı zenginlik vaadi, yanıltıcı bilgi ve
// baskı yasak), gıda takviyesi / kozmetik ürünlerde sağlık beyanı kuralları.
// Bu bir yardımcıdır, hukuki görüş değildir.

// Marka filtresi (Mesaj Üretim Stratejisi, bölüm 2) + yasal uyum kuralları
const RULES = [
  {
    cat: 'Yasak terim', level: 'yuksek',
    tip: '"Network marketing", "MLM", "çok katmanlı" yerine her zaman "bireysel girişimcilik" de.',
    patterns: [/network\s*marketing/i, /\bmlm\b/i, /çok\s*katmanl[ıi]/i, /ponzi/i, /\bnetwork\b/i],
    fix: [[/network\s*marketing/gi, 'bireysel girişimcilik'], [/\bmlm\b/gi, 'bireysel girişimcilik'], [/çok\s*katmanl[ıi]\s*(pazarlama|satış)?/gi, 'bireysel girişimcilik']]
  },
  {
    cat: 'Gelir ifadesi', level: 'yuksek',
    tip: 'Kazanç, gelir, prim, hacim, kazanç planı gibi ifadeler kullanma. İşi "bireysel girişimcilik" olarak anlat.',
    patterns: [/kazan[çc]/i, /kazan(ırsın|abilirsin|ırsınız|abilirsiniz|mak|dır|ıyor)/i, /\b(ek\s+)?gelir(i|in|ini|imi|ler|ler[ie])?\b(?!\s*m[iı])/i,
      /\bprim(i|ler|leri)?\b/i, /\bhacim|hacmi/i, /\bpara\s*kazan/i]
  },
  {
    cat: 'Ürün adı', level: 'orta',
    tip: 'Ürün "patch" olarak anılır, "bant" değil.',
    patterns: [/\bbant(lar|ları|ı|ın|lar[ıi]n)?\b/i],
    fix: [[/\bbantlar[ıi]\b/gi, "patch'leri"], [/\bbantlar\b/gi, "patch'ler"], [/\bbant[ıi]\b/gi, "patch'i"], [/\bbant\b/gi, 'patch']]
  },
  {
    cat: 'Abartı / garanti', level: 'orta',
    tip: 'Abartı, "garanti" ve "fırsat kaçıyor" gibi aciliyet ifadeleri kullanma.',
    patterns: [/garanti/i, /fırsat(ı|lar)?\s*(kaç|kaçır)/i, /kaçırılmayacak/i, /muhteşem|inanılmaz|harika\s*fırsat/i]
  },
  {
    cat: 'Sağlık iddiası', level: 'yuksek',
    tip: 'Ürünler ilaç değildir. "Destekler", "kullanıcı deneyimi" gibi ifadeler bile dikkat ister; hastalık adı anma.',
    patterns: [
      /tedavi/i, /iyile[şs]/i, /hastal[ıi][kğ]/i, /şifa/i,
      // "geçirdi" yalnızca sağlık bağlamında: "ağrımı geçirdi" evet, "vakit geçiriyor" hayır
      /(ağr[ıi]|sız[ıi]|sanc[ıi]|şikayet|rahatsızl[ıi]|ödem|sivilce|akne|uykusuzlu)\S*\s+(\S+\s+){0,2}geçir(ir|di|iyor|ecek|mi[şs])/i,
      /kanser/i, /diyabet|şeker hastal/i, /tansiyon/i, /kolesterol/i, /romatizma|fıtık|migren/i,
      /ilaç\s*(yerine|gibi|gerek)/i, /ilac[ıi]\s*b[ıi]rak/i, /ağr[ıi](y[ıi])?\s*(kes|geçir|yok\s*et|biter)/i,
      /kilo\s*verdir/i, /zayıflat/i, /bağışıklı[gğ][ıi]\s*güçlendir/i, /mucize/i
    ]
  },
  {
    cat: 'Kazanç vaadi', level: 'yuksek',
    tip: 'Kazanç rakamı, garanti veya "kolay para" vaadi verme. Gelirin emek ve satışa bağlı olduğunu söyle.',
    patterns: [
      /garanti(li)?\s*(kazanç|gelir|para)/i, /kesin\s*(kazan|gelir|para)/i, /zengin\s*ol/i,
      /pasif\s*gelir/i, /otur(arak)?\s*kazan/i, /hiç\s*çalışmadan|emeksiz|zahmetsiz/i,
      /kolay\s*para|hızlı\s*para|çabuk\s*zengin/i, /ayda\s*[\d.]+\s*(bin|k)?\s*(tl|₺|lira)/i,
      /[\d.]+\s*(bin|k)?\s*(tl|₺|lira)\s*kazan/i, /finansal\s*özgürlü[kğ]/i, /işini\s*bırak(abilir|ırsın|acaksın|man\s*için)/i
    ]
  },
  {
    cat: 'Baskı / acele ettirme', level: 'orta',
    tip: 'Karar için zaman tanı. Yönetmelik sisteme katılımda baskıyı yasaklar.',
    patterns: [/son\s*şans/i, /sadece\s*bugün/i, /hemen\s*karar/i, /kaçırma(yın)?\b/i, /acele\s*et(in)?\s*!|acele\s*etmelisin|acele\s*etmen\s*(lazım|gerek)/i, /yer(ler)?\s*doluyor/i, /bugün\s*kayıt\s*ol(mazsan)?/i]
  },
  {
    cat: 'Yanıltıcı kesinlik', level: 'orta',
    tip: '"%100", "risksiz", "herkeste işe yarar" gibi kesin ifadeler yanıltıcı sayılabilir.',
    patterns: [/%\s*100|yüzde\s*yüz/i, /risk(siz|\s*yok)/i, /herkes(te|e)\s*(işe\s*yarar|olur)/i, /yan\s*etkisi?\s*yok/i]
  }
];

export function checkMessage(text) {
  const findings = [];
  const value = String(text || '');
  for (const rule of RULES) {
    const hits = new Set();
    for (const re of rule.patterns) {
      const m = value.match(re);
      if (m) hits.add(m[0].trim());
    }
    if (hits.size) findings.push({ cat: rule.cat, level: rule.level, tip: rule.tip, hits: [...hits] });
  }
  return findings;
}

// Birden çok metnin bulgularını türüne göre tek satırda topla; nerede geçtiğini de yaz
// parts: [['açıklama', findings], ['karusel sayfaları', findings], ...]
export function mergeFindings(parts) {
  const by = new Map();
  for (const [where, list] of parts) for (const f of list) {
    const cur = by.get(f.cat) || { ...f, hits: [], where: [] };
    for (const h of f.hits) if (!cur.hits.some(x => x.toLocaleLowerCase('tr-TR') === h.toLocaleLowerCase('tr-TR'))) cur.hits.push(h);
    if (where && !cur.where.includes(where)) cur.where.push(where);
    by.set(f.cat, cur);
  }
  return [...by.values()];
}

// Otomatik düzeltilebilen ifadeleri düzelt (ör. "network marketing" → "bireysel girişimcilik", "bant" → "patch")
export function autoFix(text) {
  let out = String(text || '');
  for (const r of RULES) for (const [re, rep] of r.fix || []) out = out.replace(re, rep);
  return out;
}

// Vazgeçen / ilgisiz kişiye soru gönderilmez
export function checkForScenario(text, scenario) {
  const f = checkMessage(text);
  if (scenario === 'vazgecti' && /\?/.test(text)) {
    f.push({ cat: 'Vazgeçen kişiye soru', level: 'yuksek', tip: 'Vazgeçen ya da ilgisiz olduğunu söyleyen kişiye soru sorma; teşekkür et, kapıyı açık bırak.', hits: ['?'] });
  }
  return f;
}

export function fillTemplate(body, { isim = '', ben = '' } = {}) {
  return String(body || '')
    .replace(/\{isim\}/g, isim || '[isim]')
    .replace(/\{ben\}/g, ben || '[adın]');
}
