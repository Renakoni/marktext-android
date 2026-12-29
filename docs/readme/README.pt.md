<p align="center">
  <img src="../assets/logo.webp" alt="Logotipo do MarkText for Android" width="96" height="96">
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
    &nbsp;·&nbsp; <b>Português</b>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Escreva em Markdown no Android mesmo sem conexão. A biblioteca, a navegação e os ajustes usam Kotlin e Jetpack Compose. O editor carrega no Android WebView a cópia de [Muyu Mobile](https://github.com/Renakoni/muyu-mobile) incluída no aplicativo.

> [!IMPORTANT]
> Este ramo de desenvolvimento exige uma instalação limpa. Salve seus documentos e anexos em outro local antes de desinstalar uma versão anterior. O novo banco de dados não importa dados privados de versões antigas.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="Documentos fixados e recentes">
  <img src="../screenshots/native/editor.png" width="31%" alt="Edição de um documento Markdown">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="Configurações no modo escuro">
  <br>
  <sub>Emulador do Android 15 com documentos de exemplo e uma conta de demonstração.</sub>
</p>

## Escrever e compartilhar

- Crie rascunhos, abra arquivos Markdown com o seletor do Android e fixe documentos no topo da biblioteca.
- Alterne entre os modos de edição, código-fonte e leitura. Pesquise no texto, navegue pelos títulos e ajuste o tamanho da fonte e o espaçamento entre linhas.
- Salve no dispositivo ou conecte o OneDrive ou o Google Drive. Se houver conflito, salve uma cópia.
- Compartilhe Markdown, um ZIP com imagens ou um PDF. Para imagens com caminhos relativos, selecione a pasta do documento. Você pode escolher se deseja incluir imagens vinculadas.

## Compilar o aplicativo

Use o JDK 21 e o Android SDK 36. Execute o comando na raiz do repositório. A versão de depuração é instalada separadamente.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Requer Android 7.0 ou posterior e um WebView compatível para editar. Consulte o [guia de desenvolvimento](../NATIVE.md) e a [lista de verificação da versão](../RELEASING.md).

`android/app/build/outputs/apk/debug/app-debug.apk`

---

Este projeto independente da comunidade se inspira no [MarkText](https://github.com/marktext/marktext). O Muyu se baseia no [Muya](https://github.com/marktext/muya).

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [Versões publicadas](https://github.com/Renakoni/marktext-android/releases)
