# Releasing MarkText for Android

The first distribution channel is GitHub Releases. Release APKs must keep the
application id `io.github.renakoni.marktextandroid` and must always be signed by
the same release certificate.

## Key custody

- Keep the release keystore outside the repository.
- Keep its password and alias in a password manager.
- Maintain at least two encrypted, independently restorable keystore backups.
- Never print, commit, attach, or upload the raw keystore except as an encrypted
  GitHub Actions secret.

Official release certificate SHA-256:

```text
6E:C9:22:52:5B:CE:18:03:42:8B:80:F0:E2:57:7D:18:24:6B:22:90:B4:F3:BB:16:15:0F:A7:07:D1:81:9C:67
```

The release workflow rejects APKs signed by any other certificate.

## Repository secrets

Configure these in GitHub repository settings under Actions secrets:

```text
ANDROID_RELEASE_KEYSTORE_BASE64
ANDROID_RELEASE_STORE_PASSWORD
ANDROID_RELEASE_KEY_ALIAS
ANDROID_RELEASE_KEY_PASSWORD
```

On Windows, copy the keystore's Base64 form without printing it:

```powershell
[Convert]::ToBase64String(
  [IO.File]::ReadAllBytes($env:ANDROID_RELEASE_KEYSTORE_FILE)
) | Set-Clipboard
```

Use `marktext-release` for the alias. The store and key password may be the same
high-entropy password. Clear the clipboard after each secret is entered.

## Release sequence

1. Increment `versionCode` and set `versionName` in [the app build](../android/app/build.gradle). Compose reads the installed application version. The release workflow checks a version tag against the Gradle value.
2. Verify the [native build and device suite](NATIVE.md) on the release candidate. Review the embedded editor revision, licenses and checksum.
3. Run Android Release manually on the approved revision. It builds with the release identity, checks the signing certificate and provides the APK and SHA-256 as artifacts.
4. Verify a clean install on dedicated devices. Use an empty profile. Keep personal documents and production accounts off the test devices.
5. After release approval, push the matching `vX.Y.Z` tag. Inspect the draft release, APK and checksum, then publish manually. Reruns can refresh a draft. The workflow refuses to replace files on a published release.

## Native release acceptance

This is a breaking release with a new local database. State clearly in the release notes that previous app-private drafts, credentials, file grants and settings are outside the supported data model. Before changing installations, users should save any documents and attachments they need to independent storage. Never remove a user’s installation as part of an automated test.

- Start offline. Create a draft, edit Chinese text across paragraphs, undo and redo, then close and reopen it.
- Choose a Markdown file through the system picker. Check encoding, line endings, the saved bytes and image access after a force-stop and a cold external open.
- Exercise save failure, provider access loss, cloud conflict, account replacement and recovery. Keep the original document open until the user chooses a safe action.
- Open a delayed share in a separate app and check its Markdown, images, ZIP and PDF. Include missing-image and print cancellation cases.
- Check API 24 and current target devices. Record the Android, WebView and keyboard versions, locale, font scale and any hardware or account gaps.

The app excludes cloud credentials and URI grant metadata from Android backup and device transfer. See [backup rules](../android/app/src/main/res/xml/backup_rules.xml) and [data extraction rules](../android/app/src/main/res/xml/data_extraction_rules.xml). Treat restored account access and file permissions as separate device checks.

## Published APKs

| Version | Commit | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| [0.2.1](https://github.com/Renakoni/marktext-android/releases/tag/v0.2.1) | `42335a4` | 8,086,250 | `63b58fc99a486f10f6f7402aadde7f78f4795e5061d0c8a4a45ef164c032e191` |
| [0.2.0](https://github.com/Renakoni/marktext-android/releases/tag/v0.2.0) | `1c89555` | 8,082,926 | `fcbb19856cd762a22e97dc1db4f921ef84a80e7128ea32f4b0c2de828acb0ccf` |
| [0.1.0](https://github.com/Renakoni/marktext-android/releases/tag/v0.1.0) | `0cca3ed` | 7,849,488 | `E506604D62377DD448FBA67F0B60F0CE110BC9A27FDFA60D47686953A141E2EB` |

The [archived release records](https://github.com/Renakoni/marktext-android/blob/a56d963165954672e10391304e1c20f45ed9a7b6/docs/RELEASING.md) describe these older builds.
