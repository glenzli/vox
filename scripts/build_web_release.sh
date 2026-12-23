#!/bin/sh
set -eu
script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repository_root=$(CDPATH= cd -- "$script_directory/.." && pwd)
destination=${1:?Pass a new absolute release output directory}
case "$(uname -s):$(uname -m)" in Darwin:arm64) ;; *) echo "This release targets Apple silicon Macs" >&2; exit 64;; esac
case "$destination" in /*) ;; *) echo "Pass an absolute output directory" >&2; exit 64;; esac
parent=$(CDPATH= cd -- "$(dirname -- "$destination")" && pwd -P)
destination="$parent/$(basename -- "$destination")"
case "$destination" in "$repository_root"|"$repository_root"/*) echo "Release output must stay outside the checkout" >&2; exit 64;; esac
test ! -e "$destination" && test ! -L "$destination" || { echo "Choose an unused release directory" >&2; exit 64; }
export VOX_LOCAL_BUILD_ROOT=${VOX_LOCAL_BUILD_ROOT:-"$(dirname -- "$repository_root")/.vox-local-build"}
export VOX_CARGO_TARGET_DIR=${VOX_CARGO_TARGET_DIR:-"$VOX_LOCAL_BUILD_ROOT/cargo"}
export VOX_WEB_BUILD_DIR=${VOX_WEB_BUILD_DIR:-"$VOX_LOCAL_BUILD_ROOT/web-build"}

version=$(python3 - "$repository_root" <<'PY'
import json, sys, tomllib
from pathlib import Path
root = Path(sys.argv[1])
web = root / "apps/desktop-web"
native = web / "src-tauri"
value = json.loads((web / "package.json").read_text())["version"]
versions = [
    json.loads((web / "package-lock.json").read_text())["version"],
    json.loads((web / "package-lock.json").read_text())["packages"][""]["version"],
    json.loads((native / "tauri.conf.json").read_text())["version"],
    tomllib.loads((native / "Cargo.toml").read_text())["package"]["version"],
    tomllib.loads((root / "Cargo.toml").read_text())["workspace"]["package"]["version"],
]
for lock in (root / "Cargo.lock", native / "Cargo.lock"):
    versions += [package["version"] for package in tomllib.loads(lock.read_text())["package"]
                 if package["name"] in {"vox-core", "vox-cli", "vox-workbench"}]
if any(other != value for other in versions):
    sys.exit("Vox version mismatch")
print(value)
PY
)
"$script_directory/build_web.sh" release
mkdir "$destination"
work="$destination/work"
mkdir "$work"

cd "$VOX_WEB_BUILD_DIR"
cargo metadata --locked --offline --format-version 1 --filter-platform aarch64-apple-darwin > "$work/core.json"
cargo metadata --locked --offline --format-version 1 --filter-platform aarch64-apple-darwin \
    --manifest-path apps/desktop-web/src-tauri/Cargo.toml > "$work/native.json"
app="$work/Vox.app"
ditto "$VOX_WEB_BUILD_DIR/native-target/release/bundle/macos/Vox.app" "$app"
test -x "$app/Contents/MacOS/Vox"
test -x "$app/Contents/MacOS/vox-cli"
python3 "$script_directory/collect_release_licenses.py" "$repository_root" "$VOX_WEB_BUILD_DIR" \
    "$app/Contents/Resources/licenses" "$work/core.json" "$work/native.json"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"

prefix="Vox_${version}_aarch64"
mkdir "$work/dmg"
ditto "$app" "$work/dmg/Vox.app"
ln -s /Applications "$work/dmg/Applications"
hdiutil create -volname Vox -srcfolder "$work/dmg" -format UDZO "$destination/$prefix.dmg"
ditto -c -k --sequesterRsrc --keepParent "$app" "$destination/$prefix.zip"
ditto -c -k --keepParent "$app/Contents/Resources/licenses" "$destination/Vox_licenses_${version}.zip"
cd "$destination"
shasum -a 256 "$prefix.dmg" "$prefix.zip" "Vox_licenses_${version}.zip" > SHA256SUMS.txt
hdiutil verify "$prefix.dmg"
shasum -a 256 -c SHA256SUMS.txt
echo "Vox v$version release: $destination"
