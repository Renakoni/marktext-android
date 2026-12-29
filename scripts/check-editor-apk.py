"""Check the packaged offline page, including licenses, against the reviewed archive."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile


def verify(apk_path):
    root = Path(__file__).resolve().parents[1]
    editor = root / "android" / "editor"
    pin = dict(line.split("=", 1) for line in (editor / "editor.properties").read_text().splitlines())
    archive = editor / "muyu-editor.zip"
    if sha256(archive.read_bytes()).hexdigest() != pin["sha256"]:
        raise ValueError("Editor archive digest differs from the pin")

    with ZipFile(archive) as source, ZipFile(apk_path) as apk:
        licenses = {
            "assets/licenses/marktext.txt": root / "LICENSE",
            "assets/licenses/icu4j.txt": root / "third_party/icu4j-charset-detector/LICENSE",
            "res/raw/ui_lucide_license.txt": root / "android/app/src/main/res/raw/ui_lucide_license.txt",
        }
        for entry, file in licenses.items():
            if apk.read(entry) != file.read_bytes():
                raise ValueError(f"Packaged license differs from {file.name}")
        manifest = json.loads(source.read("manifest.json"))
        if (manifest["version"], manifest["protocol"], manifest["entry"]) != (pin["version"], 1, "index.html"):
            raise ValueError("Unexpected editor version, protocol or entry point")
        assets = manifest["assets"]
        index = json.dumps(assets, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        if sha256(index).hexdigest() != manifest["digest"]:
            raise ValueError("Invalid editor asset index digest")
        if not {"index.html", "licenses/Muya.txt", "licenses/dependencies.json"} <= assets.keys():
            raise ValueError("Editor page or licenses missing")
        names = sorted([*assets, "manifest.json"])
        if sorted(source.namelist()) != names:
            raise ValueError("Unexpected or missing files in editor archive")
        prefix = "assets/muyu/"
        if sorted(n[len(prefix):] for n in apk.namelist() if n.startswith(prefix)) != names:
            raise ValueError("Packaged editor file set differs from the archive")
        for name in names:
            data = source.read(name)
            if name != "manifest.json" and sha256(data).hexdigest() != assets[name]:
                raise ValueError(f"Invalid manifest hash for {name}")
            if apk.read(prefix + name) != data:
                raise ValueError(f"APK changed {name}")
        if any(n.startswith(("assets/public/", "assets/capacitor.")) for n in apk.namelist()):
            raise ValueError("Legacy shell is still packaged")
        print(f"Verified Muyu {pin['version']} and {len(assets)} assets in {apk_path}")


if __name__ == "__main__":
    verify(sys.argv[1])
