<p align="center">
  <img src="../assets/logo.webp" alt="MarkText for Android 로고" width="96" height="96">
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
    &nbsp;·&nbsp; <b>한국어</b>
    &nbsp;·&nbsp; <a href="README.pt.md">Português</a>
    &nbsp;·&nbsp; <a href="README.tr.md">Türkçe</a>
  </sub>
</p>

Android에서 오프라인으로 Markdown 문서를 작성하세요. 라이브러리, 화면 이동, 설정은 Kotlin과 Jetpack Compose로 만들었습니다. 편집 화면은 Android WebView에서 앱에 포함된 [Muyu Mobile](https://github.com/Renakoni/muyu-mobile)을 불러옵니다.

> [!IMPORTANT]
> 이 개발 브랜치는 새로 설치해야 합니다. 이전 앱을 삭제하기 전에 필요한 문서와 첨부 파일을 따로 저장하세요. 새 데이터베이스는 이전 앱의 내부 데이터를 가져오지 않습니다.

<p align="center">
  <img src="../screenshots/native/home.png" width="31%" alt="고정한 문서와 최근 문서">
  <img src="../screenshots/native/editor.png" width="31%" alt="Markdown 문서 편집 화면">
  <img src="../screenshots/native/settings-dark.png" width="31%" alt="다크 모드 설정 화면">
  <br>
  <sub>Android 15 에뮬레이터에서 예제 문서와 테스트 계정으로 촬영했습니다.</sub>
</p>

## 문서 작성과 공유

- 초안을 만들거나 Android 파일 선택기에서 Markdown 파일을 여세요. 자주 쓰는 문서는 상단에 고정할 수 있습니다.
- 편집, 소스, 읽기 모드를 전환할 수 있습니다. 본문 검색과 제목 이동을 지원하며 글자 크기와 줄 간격을 조절할 수 있습니다.
- 기기에 저장하거나 OneDrive 또는 Google 드라이브에 연결하세요. 충돌이 발생하면 사본을 저장할 수 있습니다.
- Markdown을 공유하거나 이미지가 포함된 ZIP 또는 PDF로 내보내세요. 상대 경로 이미지는 문서가 있는 폴더를 선택하면 됩니다. 연결된 이미지의 포함 여부도 선택할 수 있습니다.

## 소스에서 빌드

JDK 21과 Android SDK 36을 준비한 뒤 저장소 루트에서 다음 명령을 실행하세요. 디버그 앱은 정식 앱과 별도로 설치됩니다.

```sh
./android/gradlew -p android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Android 7.0 이상이 필요합니다. 편집에는 호환되는 WebView가 필요합니다. [개발 안내](../NATIVE.md)와 [출시 절차](../RELEASING.md)를 참고하세요.

`android/app/build/outputs/apk/debug/app-debug.apk`

---

[MarkText](https://github.com/marktext/marktext)에서 영감을 받은 독립 커뮤니티 프로젝트입니다. Muyu는 [Muya](https://github.com/marktext/muya)를 기반으로 합니다.

[MIT](../../LICENSE) · [Muyu](../../android/editor/README.md) · [ICU4J](../../third_party/icu4j-charset-detector/LICENSE) · [Lucide](../../android/app/src/main/res/raw/ui_lucide_license.txt) · [출시 버전](https://github.com/Renakoni/marktext-android/releases)
