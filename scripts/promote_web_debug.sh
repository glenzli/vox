#!/bin/sh
set -eu
script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repository_root=$(CDPATH= cd -- "$script_directory/.." && pwd)
local_build_root=${VOX_LOCAL_BUILD_ROOT:-"$(dirname -- "$repository_root")/.vox-local-build"}
source_app=${1:?"Pass the validated Tauri Vox.app"}
test -x "$source_app/Contents/MacOS/Vox"
test -x "$source_app/Contents/MacOS/vox-cli"
case "$local_build_root" in "$repository_root"|"$repository_root"/*) exit 64;; esac
stamp=$(date +%Y%m%d-%H%M%S)-$$-web
release="$local_build_root/releases/$stamp"
mkdir -p "$local_build_root/releases"
mkdir "$release"
ditto "$source_app" "$release/Vox.app"
codesign --force --deep --sign - "$release/Vox.app"
plutil -lint "$release/Vox.app/Contents/Info.plist"
codesign --verify --deep --strict "$release/Vox.app"
ln -s "$release" "$local_build_root/.current-web-debug-$stamp"
mv -fh "$local_build_root/.current-web-debug-$stamp" "$local_build_root/current-web-debug"
echo "Vox workbench: $release/Vox.app"
