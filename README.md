# NM Departmanı

One More International ekibi için network marketing operasyon merkezi. Telefona kurulabilen bir web uygulaması (PWA).

- **Canlı adres:** https://hgedikli5857.github.io/NM_asistan-m/
- **Eski uygulama (NM Asistanı):** https://hgedikli5857.github.io/NM_asistan-m/eski/

## Birimler

| Birim | İçerik |
|---|---|
| Kazanım | Bugün listesi, aday listesi, satış hunisi, aday kartı, eski uygulamadan içe aktarma |
| İletişim | Mesaj yaz, 21 uyumlu şablon, 12 itiraz yanıtı, canlı uyum kontrolü, AI rol yapma pratiği |
| Pazarlama | İçerik takvimi ve denge, caption fikirleri, Reels Stüdyosu (telefonda video üretimi), web sitesi aday formu (`form.html`), Instagram'dan aday |
| Ekip | Davet linki, üyeler ve aktiflik, binary ağaç (sol/sağ kol, bonus dilimi, notlar, AI strateji), sponsor listesi, takvim ve ekip etkinlikleri, sıralama, rol yönetimi |
| Akademi | İlk 14 gün listesi, 90 günlük program (15 ders + quiz), 15 rozet |
| Ölçüm ve uyum | Göstergeler ve hedefler, haftalık hesap verme, gelir takibi, KVKK kapsamı ve kalıcı silme |

Ayarlar: profil, şifre, AI anahtarı (yalnızca tarayıcıda), ekip adı, verileri dışa aktarma (JSON/CSV).

## Gizlilik ilkeleri

- Aday verisi yalnızca kaydı oluşturan kişiye görünür (RLS). Liderler ekip özetinde yalnızca toplu sayıları görür.
- Sağlık, gelir gibi hassas aday bilgileri eski uygulamadan taşınmaz.
- Herkese açık uç noktalar: `lead_form_info`, `submit_lead` (KVKK onayı, bot tuzağı, saatlik limit).

## Testler

```bash
for f in tests/*.test.mjs; do node "$f"; done
```

## Teknik yapı

- Derleme adımı yok: düz HTML, CSS ve JavaScript modülleri. GitHub Pages doğrudan yayınlar.
- Veritabanı ve giriş: Supabase (`nm-departmani` projesi, Frankfurt).
- Çok ekipli yapı: her kullanıcı kayıt olunca kendi ekibi (organizasyon) otomatik oluşur.
- Güvenlik: tüm tablolarda RLS açık. Aday verisi yalnızca onu ekleyen kişiye görünür.

```
index.html            uygulama kabuğu
manifest.webmanifest  PWA ayarları
sw.js                 çevrimdışı önbellek
css/                  tasarım sistemi (lacivert & altın)
js/app.js             oturum, menü, yönlendirme
js/units.js           6 birimin tanımı
js/views/             sayfalar
supabase/migrations/  veritabanı şeması
eski/                 eski NM Asistanı
```

## Yerelde çalıştırma

```bash
python3 -m http.server 8080
# http://localhost:8080 adresini aç
```


## WhatsApp bot CRM köprüsü (v3.1)
- crm-panel (WhatsApp bot) verisi `crm` Edge Function üzerinden **salt-okunur** çekilir; erişim token'ı yalnızca `private.crm_links` içinde, tarayıcıya gitmez.
- crm-panel tarafı: `supabase/crm-panel/20261120090000_nmd_kopru.sql` (`nmd_export`, `nmd_messages`; hash'lenmiş token).
- Bot'a yazan yeni kişiler "WhatsApp bot" etiketli aday olur; telefonu listede olanlar mevcut adayla eşleşir (son 10 hane).
- Korunan (kişisel rehber) kişiler yeni aday yapılmaz. `saglik_notlari`, `gelir_tahmini`, medeni durum, çocuk sayısı, yaş **hiç aktarılmaz**.
- Aşama yalnızca ileri taşınır. Senkron: Ayarlar → "Şimdi senkronla" ya da Kazanım açılışında 30 dakikada bir otomatik.
- Aday kartında bot konuşma özeti ve mesaj geçmişi; Bugün sekmesinde "WhatsApp'ta seni bekleyenler".

## Mesaj Üretim Stratejisi (v3.2)
Kurallar: `docs/mesaj-uretim-stratejisi.md`. Uygulama karşılığı: `js/iletisim/strateji.js` (senaryo, hitap, pencere, sınırlar) ve `js/iletisim/uyum.js` (marka filtresi).
- Her AI çıktısı marka filtresinden geçer; takılanlar bir kez yeniden yazdırılır, yine takılırsa gösterilmez. Onay ekranında yasak ifade varken kopyala/WhatsApp kapalı.
- Senaryolar: takip, ilgili, erteleme, kararsız, vazgeçti (soru yok, takip durur), maddi zorluk (satış yok).
- Hitap varsayılanı "siz"; gönderen: kendi telefonu (Hakan olarak) ya da bot ("Hakan Bey'in dijital asistanı").
- 24 saat penceresi CRM'deki son gelen mesajdan hesaplanır; bot numarasıyla pencere kapalıyken metin üretilmez.
- Aynı kişiye 10 dakikada 1, günde 30 onay. Otomatik gönderim yok; gönderimden sonra Gönderildi / Cevap geldi / Vazgeçti işaretlenir.
- "!" ile işaretli kişiler İletişim ve Koç liste çalışmasında listelenmez. Daha önce yazışılmamış kişiye metin önerilmez.
- Üretilen metinler ve kullanıcının anlattığı durum kişi kartına yazılmaz; yalnızca bu cihazdaki "Geçmişim"de tutulur.

## İletişim Masası (v3.5)
Yöntem: `docs/gunluk-calisma-yontemi.md`. Kod: `js/iletisim/masa.js` (öncelik, rapor, etkinlik kontrolü, gün sonu).
- **Bugün** (açılış): son 24 saat raporu, öncelik sırası (pencere açık + soru → devir → etkinlik teyidi → takip günü → soğuk), giden kutusu, gün sonu ve "yarın için tek iş".
- **Masa**: kuyruktaki kişiler sırayla; yazışma otomatik okunur, etkinlik bilgisi AI'ya doğru bilgi olarak verilir, metindeki saat kayıtla uyuşmazsa uyarılır.
- **Panel kuyruğu**: pencere açıksa onaylanan metin CRM giden kutusuna eklenir ve hemen gönderilir (CRM'in 10 dk / 30 günlük kuralları geçerli). Pencere kapalıysa telefondan.
- Kapanış mesajları ("teşekkürler", "iyi günler") ve 14 günden eski mesajlar kuyruğa girmez. "!" grupları ve eşleşmeyen kişisel kişiler gösterilmez.
- crm-panel tarafı: `supabase/crm-panel/20261121150000_nmd_masa.sql` (`nmd_desk`, `nmd_outbox_add`, `nmd_quick_reply_add`).

## Karusel Stüdyosu (v3.6)
Pazarlama → Karusel. Motor: `js/pazarlama/karusel.js`.
- İçerik: "Uygulama yazsın" (konu + sayfa sayısı, AI) ya da "Ben vereyim" (metni `---` ile böl; `[kapak] Rozet`, `# Başlık`, `== Şerit`, `- Etiket: metin`, `> Alıntı`). Düz metin için "AI düzenlesin" kullanıcının cümlelerini koruyarak sayfalara böler.
- 6 düzen: kapak, ana fikir, üçlü kutu, satır listesi, adımlar, kapanış (web, WhatsApp kanalı, Instagram). `*kelime*` altın renkte yazılır.
- 1080 × 1350 PNG'ler cihazda üretilir; "Instagram'da paylaş" tüm sayfaları tek seferde gönderir, ZIP indirme var. Fotoğraf yalnızca cihazda saklanır.
- Marka filtresi tüm sayfa metnine uygulanır. Takvime `format = 'karusel'`, metinler `content_posts.carousel` sütununa kaydedilir.

## Instagram'a doğrudan yayın (v3.7)
Karusel Stüdyosu → "Instagram'da yayınla". Sunucu fonksiyonu: `supabase/functions/instagram` (Composio API).
- Gerekli gizli anahtar: `COMPOSIO_API_KEY` (Supabase → Edge Functions → Secrets). Instagram hesabının bağlı olduğu Composio projesine ait olmalı.
- Yalnızca `private.ig_links` tablosunda izni olan kullanıcı yayınlar; hesap adı eşleşmesi kontrol edilir.
- Akış: onay ekranı (görseller, açıklama, marka filtresi, "geri alınamaz" onayı) → JPEG üretimi → `ig-temp` geçici alanına yükleme (kullanıcının kendi klasörü) → Composio ile karusel + yayın → geçici dosyalar silinir → takvimde "Paylaşıldı" ve gönderi bağlantısı.
- Müzik eklenemez (Instagram arayüz sınırı).

## Binary ağaç (v3.20)
Ekip → **Binary ağaç**. Kod: `js/ekip/binary.js` (dilim, kol sayısı, yerleştirme, AI bağlamı), `js/views/binary.js` (arayüz). Şema: `binary_nodes`, `binary_notes`.
- Sol/sağ kollu ağaç; ▾ ile alt ekip açılır, boş kola dokunup kişi eklenir. Arama: isim ya da One More ID.
- Davetle katılan üyeler "Yerleştirilmeyi bekleyenler"de çıkar; öneri: sponsorunun ilk boş kolu.
- Kişi kartı: giriş QV'ye göre takım bonusu dilimi (100→%11, 300→%13, 500→%15, 700→%17, 1000→%19), sonraki dilime kalan QV, sol/sağ takım QV, tahmini bonus (zayıf kol CV × %).
- Notlar veritabanında; AI strateji sohbeti kişi bilgisi + notlar + ağaçla çalışır, telefon gönderilmez, sohbet geçmişi yalnızca bu cihazda.
- Ağaç ve notlar yalnızca oluşturan kişiye görünür (RLS). Rakamlar şirket panelinden elle girilir.
