# Muyu offline editor

`muyu-editor.zip` is the built, redistributable page from
[Renakoni/muyu-mobile](https://github.com/Renakoni/muyu-mobile). The Android
build verifies the SHA-256 in `editor.properties` and unpacks it into
`assets/muyu/`, including `manifest.json` and `licenses/`. No checkout,
credentials, JavaScript toolchain or network fetch of the editor is needed.

To update, use a reviewed upstream revision and its documented toolchain.
Run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm archive` there.
Compare the asset digest in `manifest.json` with the upstream build. ZIP
compression can vary across platforms. Check the SHA-256 of the exact
archive being copied, save it here as `muyu-editor.zip`, and update the
version, full commit and ZIP digest together in `editor.properties`.
Run the Android build and `python3 scripts/check-editor-apk.py <apk>` from
the repository root. Recheck the editor protocol and on-device round trip
before merging. Never edit individual generated assets.
