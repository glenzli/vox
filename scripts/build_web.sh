#!/bin/sh
set -eu
script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repository_root=$(CDPATH= cd -- "$script_directory/.." && pwd)
profile=${1:?Pass debug or release}
case "$profile" in debug|release) ;; *) exit 64;; esac
local_build_root=${VOX_LOCAL_BUILD_ROOT:-"$(dirname -- "$repository_root")/.vox-local-build"}
cargo_directory=${VOX_CARGO_TARGET_DIR:-"$local_build_root/cargo"}
web_root=${VOX_WEB_BUILD_DIR:-"$local_build_root/web-build"}
for directory in "$local_build_root" "$cargo_directory" "$web_root"; do
    case "$directory" in /*) ;; *) echo "Use absolute external build paths" >&2; exit 64;; esac
    case "$directory" in "$repository_root"|"$repository_root"/*) echo "Build output must stay outside the checkout" >&2; exit 64;; esac
done
mkdir -p "$web_root" "$cargo_directory"
web_root=$(CDPATH= cd -- "$web_root" && pwd -P)
case "$web_root" in "$repository_root"|"$repository_root"/*) exit 64;; esac

# Stage only production owners and checked-in desktop assets. Generated icons,
# schema, sidecars, dependencies and build products remain outside the checkout.
mkdir -p "$web_root/crates/vox-core" "$web_root/apps/vox-cli" "$web_root/apps/desktop-web" "$web_root/assets/branding" "$web_root/docs"
cp "$repository_root/Cargo.toml" "$repository_root/Cargo.lock" "$web_root/"
rsync -a --delete "$repository_root/crates/vox-core/" "$web_root/crates/vox-core/"
rsync -a --delete "$repository_root/apps/vox-cli/" "$web_root/apps/vox-cli/"
rsync -a --delete --exclude '/node_modules/' --exclude '/dist/' --exclude '/src-tauri/target/' --exclude '/src-tauri/binaries/' --exclude '/src-tauri/icons/' --exclude '/src-tauri/gen/' "$repository_root/apps/desktop-web/" "$web_root/apps/desktop-web/"
cp "$repository_root/docs/SPEECH_SCRIPT.md" "$web_root/docs/"
for extension in icns ico png; do cp "$repository_root/assets/branding/app-icon.$extension" "$web_root/assets/branding/"; done

cd "$web_root"
if [ "$profile" = release ]; then
    CARGO_TARGET_DIR="$cargo_directory" cargo build --release --locked --offline --package vox-cli
else
    CARGO_TARGET_DIR="$cargo_directory" cargo build --locked --offline --package vox-cli
fi
host=$(rustc -vV | sed -n 's/^host: //p')
test -n "$host"
web_app="$web_root/apps/desktop-web"
mkdir -p "$web_app/src-tauri/binaries" "$web_app/src-tauri/icons"
cp "$cargo_directory/$profile/vox-cli" "$web_app/src-tauri/binaries/vox-cli-$host"
for extension in icns ico png; do cp "$web_root/assets/branding/app-icon.$extension" "$web_app/src-tauri/icons/"; done

cd "$web_app"
if [ ! -d node_modules ] || ! cmp -s package-lock.json node_modules/.vox-build-lock.json; then
    npm ci --prefer-offline
    cp package-lock.json node_modules/.vox-build-lock.json
fi
npm run test
npm run build
native_target="$web_root/native-target"
export CARGO_TARGET_DIR="$native_target"
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --offline --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked --offline

if [ "$profile" = debug ]; then
    npm run desktop:build -- --ci --no-sign -- --locked --offline
    "$script_directory/promote_web_debug.sh" "$native_target/debug/bundle/macos/Vox.app"
else
    npm exec -- tauri build --bundles app --ci --no-sign -- --locked --offline
    echo "Vox release bundle: $native_target/release/bundle/macos/Vox.app"
fi
