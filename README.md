# NM Departmanı

One More International ekibi için network marketing operasyon merkezi. Telefona kurulabilen bir web uygulaması (PWA).

- **Canlı adres:** https://hgedikli5857.github.io/NM_asistan-m/
- **Eski uygulama (NM Asistanı):** https://hgedikli5857.github.io/NM_asistan-m/eski/

## Birimler

| Birim | İçerik |
|---|---|
| Kazanım | Bugün listesi, aday listesi, satış hunisi, aday kartı, eski uygulamadan içe aktarma |
| İletişim | Bugünün aramaları (Arama Takip mantığı), mesaj yaz, 21 uyumlu şablon, 12 itiraz yanıtı, canlı uyum kontrolü, AI rol yapma pratiği |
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

## "Konuştum" ve mükerrer birleştirme (v3.27)
Migration: `supabase/migrations/20261211100000_hizli_temas_birlestirme.sql`. Veritabanı testi: `supabase/tests/hizli_temas_birlestirme_test.sql`.
- **Konuştum:** aday satırında ve kartında. Tür (Mesaj gönderdim / Cevap geldi / Arama / Yüz yüze), kanal (varsayılanı adayın kanalı), tek satır özet, takip (2/4/10/30 gün). Takip varsayılanı türe göre: mesaj 4 gün, diğerleri 2 gün; takip chip'ine dokunulursa o seçim korunur.
- Kayıt `log_contact` ile tek işlemde yapılır: etkileşim satırı, `last_contact_at`, `next_follow_up_at` (Türkiye saatiyle 10:00), aşama "liste" ise "temas". Aşama geçmişini mevcut `prospects_stage_log` trigger'ı yazar (çift kayıt yok).
- **Mükerrerler:** Adaylar sekmesindeki uyarıdan açılır. Eşleştirme isim (küçük harf, boşluksuz) + telefon (yalnızca rakam); telefonsuz kayıtlar eşleşmez. Ana kayıt önerisi: bot bağlantılı → en çok bağlı kaydı olan → en eski.
- Birleştirme (`merge_prospects_bulk`): önce kuru çalıştırma (önizleme), onayla aynı girdi tek işlemde uygulanır. Notlar "---" ile, ilgi alanları tekrarsız, etiketler birleşim; görüşme, randevu, görev ve KVKK kayıtları ana kayda taşınır. Diğer kayıtlar **silinmez**, `deleted_at` ile pasifleşir; `extra.merged_from` / `extra.merged_into` iz tutar. Eski uygulamadan içe aktarma birleştirilmiş kayıtları yeniden eklemez.
- Tüm fonksiyonlar `SECURITY INVOKER`: RLS (yalnızca kaydın sahibi) aynen geçerli.

## Aramalar (v3.31)
İletişim → **Aramalar**. Mantık: `js/iletisim/arama.js` (saf, test: `tests/arama.test.mjs`). Arama Takip uygulamasının günlük arama listesi NM'nin kendi aday verisiyle çalışır; veritabanı değişikliği yok.
- **Sıklık:** kişiye özel `prospects.extra.arama.gun` (her gün … 2 yılda bir). Seçilmemişse varsayılan: sıcak 2 gün, ılık 7, soğuk 90, iş ortağı 15, müşteri 30 (Arama ayarlarından değişir).
- **Sıradaki arama:** `next_follow_up_at` varsa o gün; yoksa son temas + sıklık. Hiç temas edilmemiş kişiler aynı gün düşmesin diye sıklık süresine yayılır (kişiye göre sabit gün).
- **Bugünün listesi:** vadesi gelenler; önce takip günü gelenler (Konuştum'da 2/4 gün gibi kısa takip verilenler), sonra süresine oranla en çok gecikenler, eşitlikte sıcak önce. Günlük en fazla 20 kişi (0 = otomatik, herkesin sıklığına göre). Kalanlar sonraki günlere kayar.
- **Aradım:** not (isteğe bağlı) + sonraki arama (sıklığa göre / 1 hafta / 2 hafta / 1 ay / tarih seç) + sıklık. `log_contact` ile görüşme geçmişine "Arama" yazılır, son temas ve sıradaki tarih güncellenir, aşama "liste" ise "temas" olur. "Notsuz geç" notu atlar.
- **Ulaşamadım:** görüşme geçmişine "Aradım, ulaşamadım" notu, 2 gün sonra yeniden listede; son temas ve aşama değişmez.
- **Mesaj:** kişi seçili olarak Mesaj yaz'a geçer (şablonlar ve uyum kontrolü orada).
- Listeye girmeyenler: Pasif aşama, telefonu olmayanlar, "!" grupları. Ayarlar bu cihazda (`localStorage`) saklanır.
- **Google Takvim ve hatırlatma (v3.32):** Aramalar açılınca ve her Aradım / Ulaşamadım / sıklık değişikliğinde önümüzdeki 14 günün tahmini listesi `call_plan` tablosuna yazılır (`save_call_plan`). Takvim köprüsü (`gcal_feed`) bunu "NM Departmanı" takvimine her güne tek etkinlik olarak koyar: "📞 Aranacaklar (N)", seçilen saatte, isim ve telefonlarla, 1 dakika önce bildirim. O gün arama listesi varsa eski tüm gün "Takip: N kişi" etkinliği yazılmaz. Arama ayarlarından kapatılabilir, saat değiştirilebilir. Migration: `supabase/migrations/20261213220000_arama_takvim.sql`. Apps Script'te değişiklik gerekmez.
- **Etiketler (v3.33):** Arama Takip'teki renkli etiketler. Etiketler adayın `tags` alanında (Kazanım'dakiyle aynı); renkler ve henüz kimseye verilmemiş etiketler bu cihazda (`localStorage: nmd_etiketler`). Kartta etiketler ve "Etiket" düğmesi (seç / yeni ekle, en fazla 10), listenin üstünde etikete göre süzme (süzerken günlük sınır yok, en fazla 50 kişi), Arama ayarlarında renk, yeniden adlandırma ve silme (tüm kişilerde; kişiler silinmez). "!" hiç gösterilmez; "WhatsApp bot" ve "Google formu" değiştirilemez. Takvim etkinliğinde isimlerin yanında etiketler yazar. Veritabanı değişikliği yok.
- **Hazır etiketler (v3.34):** Yeni aday, Müşteri, Ekip üyesi, Önemli, Misafir, Bayiler, Liderler, Akrabalar, İş çevresi, Cemaat, Samimi Arkadaşlar (Arama Takip'tekiler, renkleriyle; `DEFAULT_TAGS`). Her cihazda görünür; silinen hazır etiket o cihazda gizlenir.
- **Otomatik etiket (v3.35):** Yeni kayıtta ya da ad/not/meslek/ilgi alanı değişince veritabanı tetikleyicisi kurala göre etiket ekler: adında "Misafir" → Misafir, "Müşteri" → Müşteri, adı "!" ile başlıyor → Cemaat, Belediye/Aşevi/Çadır/Altyapı → İş çevresi. Eski adda eşleşip yenisinde eşleşmeyen kural etiketi kaldırılır; elle verilenlere dokunulmaz. Migration: `supabase/migrations/20261214000500_oto_etiket.sql`.
