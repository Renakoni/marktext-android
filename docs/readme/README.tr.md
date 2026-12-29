<p align="center">
  <img src="../assets/logo.webp" alt="MarkText for Android logosu" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <a href="README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <a href="README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <a href="README.es.md">Español</a>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <b>Türkçe</b>
  </sub>
</p>

Android’de çevrimdışı Markdown yazın. Kitaplık, gezinme ve ayarlar Kotlin ve Jetpack Compose ile geliştirildi. Düzenleyici, uygulamayla gelen [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) paketini Android WebView içinde çalıştırır.

> [!IMPORTANT]
> Bu geliştirme dalı temiz kurulum gerektirir. Eski sürümü kaldırmadan önce belgelerinizi ve eklerinizi ayrı bir yere kaydedin. Yeni veritabanı önceki sürümlerin uygulama içi verilerini içe aktarmaz.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="Sabitlenen ve son açılan belgeler">
  <img src="../screenshots/native/editor.png" width="31%" alt="Markdown belgesi düzenleme ekranı">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="Koyu modda ayarlar">
  <br>
  <sub>Android 15 emülatöründe örnek belgeler ve deneme hesabıyla alınan ekran görüntüleri.</sub>
</p>

## Yazma ve paylaşma

- Taslak oluşturun, Android dosya seçicisiyle Markdown dosyalarını açın ve sık kullandığınız belgeleri sabitleyin.
- Düzenleme, kaynak ve okuma görünümleri arasında geçiş yapın. Metin arayın, başlıklara gidin ve yazı boyutuyla satır aralığını ayarlayın.
- Cihaza kaydedin veya OneDrive ya da Google Drive hesabınızı bağlayın. Çakışma durumunda ayrı bir kopya kaydedebilirsiniz.
- Markdown dosyasını paylaşın, görselleri ZIP arşivine ekleyin veya PDF olarak dışa aktarın. Göreli yollar için belgenin klasörünü seçin. Bağlantılı görselleri eklemek isteğe bağlıdır.

## Kaynaktan derleme

JDK 21 ve Android SDK 36 ile depo kökünde aşağıdaki komutu çalıştırın. Hata ayıklama sürümü ayrı kurulur.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Android 7.0 veya üstü gerekir. Düzenleme için uyumlu bir WebView gerekir. [Geliştirme kılavuzuna](../NATIVE.md) ve [yayın adımlarına](../RELEASING.md) bakın.

`android/app/build/outputs/apk/debug/app-debug.apk`

---

Bu bağımsız topluluk projesi [MarkText](https://github.com/marktext/marktext) uygulamasından esinlenmiştir. Muyu, [Muya](https://github.com/marktext/muya) temelinde geliştirilmiştir.

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [Yayımlanan sürümler](https://github.com/Renakoni/marktext-android/releases)
