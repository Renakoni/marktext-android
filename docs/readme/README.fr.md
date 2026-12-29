<p align="center">
  <img src="../assets/logo.webp" alt="Logo de MarkText for Android" width="96" height="96">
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
    &nbsp;·&nbsp; <b>Français</b>
    &nbsp;·&nbsp; <a href="README.ja.md">日本語</a>
    &nbsp;·&nbsp; <a href="README.ko.md">한국어</a>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Écrivez en Markdown hors connexion sur Android. La bibliothèque, la navigation et les réglages utilisent Kotlin et Jetpack Compose. Android WebView charge la version intégrée de [Muyu Mobile](https://github.com/Renakoni/muyu-mobile).

> [!IMPORTANT]
> Cette branche de développement nécessite une nouvelle installation. Enregistrez vos documents et pièces jointes ailleurs avant de désinstaller une ancienne version. La nouvelle base de données ne reprend pas les données privées des versions précédentes.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="Documents épinglés et récents">
  <img src="../screenshots/native/editor.png" width="31%" alt="Modification d’un document Markdown">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="Paramètres en mode sombre">
  <br>
  <sub>Émulateur Android 15 avec des documents d’exemple et un compte de démonstration.</sub>
</p>

## Écrire et partager

- Créez un brouillon, ouvrez un fichier Markdown avec le sélecteur Android et épinglez vos documents favoris.
- Passez de la rédaction au code source ou à la lecture. Recherchez du texte, accédez aux titres et réglez la taille des caractères et l’interligne.
- Enregistrez sur l’appareil ou connectez OneDrive ou Google Drive. En cas de conflit, enregistrez une copie.
- Partagez le Markdown, une archive ZIP avec les images ou un PDF. Pour les chemins relatifs, sélectionnez le dossier du document. Vous pouvez choisir d’inclure les images liées.

## Compiler l’application

Utilisez le JDK 21 et le SDK Android 36 à la racine du dépôt. La version de débogage s’installe séparément.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Android 7.0 ou ultérieur est requis. La rédaction nécessite une WebView compatible. Consultez le [guide de développement](../NATIVE.md) et la [procédure de publication](../RELEASING.md).

`android/app/build/outputs/apk/debug/app-debug.apk`

---

Ce projet communautaire indépendant s’inspire de [MarkText](https://github.com/marktext/marktext). Muyu s’appuie sur [Muya](https://github.com/marktext/muya).

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [Versions publiées](https://github.com/Renakoni/marktext-android/releases)
