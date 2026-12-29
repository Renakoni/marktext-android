<p align="center">
  <img src="../assets/logo.webp" alt="Logotipo de MarkText for Android" width="96" height="96">
</p>

<h1 align="center">MarkText for Android</h1>

<p align="center">
  <sub>
    🌐&nbsp;
    <a href="../../README.md">English</a>
    &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a>
    &nbsp;·&nbsp; <a href="README.zh-TW.md">繁體中文</a>
    &nbsp;·&nbsp; <a href="README.de.md">Deutsch</a>
    &nbsp;·&nbsp; <b>Español</b>
    &nbsp;·&nbsp; <a href="README.fr.md">Français</a>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Escribe en Markdown sin conexión en Android. La biblioteca, la navegación y los ajustes usan Kotlin y Jetpack Compose. El editor carga la copia incluida de [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) en Android WebView.

> [!IMPORTANT]
> Esta rama de desarrollo requiere una instalación limpia. Guarda tus documentos y adjuntos por separado antes de desinstalar una versión anterior. La nueva base de datos no importa los datos privados de otras versiones.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="Documentos fijados y recientes">
  <img src="../screenshots/native/editor.png" width="31%" alt="Edición de un documento Markdown">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="Ajustes en modo oscuro">
  <br>
  <sub>Emulador de Android 15 con documentos de ejemplo y una cuenta de prueba.</sub>
</p>

## Escribir y compartir

- Crea borradores, abre archivos Markdown con el selector de Android y fija documentos en la biblioteca.
- Cambia entre edición, código fuente y lectura. Busca texto, salta a un título y ajusta el tamaño de letra y el interlineado.
- Guarda archivos en el dispositivo o conecta OneDrive o Google Drive. Si hay un conflicto, puedes guardar una copia.
- Comparte Markdown, un ZIP con imágenes o un PDF. Para las rutas relativas, selecciona la carpeta del documento. Puedes elegir si incluyes las imágenes vinculadas.

## Compilar la aplicación

Usa JDK 21 y Android SDK 36. Ejecuta el comando en la raíz del repositorio. La versión de depuración se instala por separado.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Requiere Android 7.0 o posterior y un WebView compatible para editar. Consulta la [guía de desarrollo](../NATIVE.md) y la [lista de publicación](../RELEASING.md).

`android/app/build/outputs/apk/debug/app-debug.apk`

---

Este proyecto comunitario independiente se inspira en [MarkText](https://github.com/marktext/marktext). Muyu se basa en [Muya](https://github.com/marktext/muya).

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [Versiones publicadas](https://github.com/Renakoni/marktext-android/releases)
