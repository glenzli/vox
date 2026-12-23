#!/bin/sh
set -eu
script_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repository_root=$(CDPATH= cd -- "$script_directory/.." && pwd)
local_build_root=${VOX_LOCAL_BUILD_ROOT:-"$(dirname -- "$repository_root")/.vox-local-build"}
mode=web
case "${1:-}" in --web) shift;; --qt) mode=qt;shift;; esac
if [ "$mode" = web ]; then
    selected="$local_build_root/current-web-debug"
else
    selected="$local_build_root/current-debug"
fi
test -d "$selected" || { echo "Build Vox first with scripts/build_and_promote_debug.sh --$mode" >&2; exit 69; }
application="$(CDPATH= cd -- "$selected" && pwd -P)/Vox.app"
test -x "$application/Contents/MacOS/Vox" || { echo "Build Vox first with scripts/build_and_promote_debug.sh" >&2; exit 69; }
if [ "${1:-}" = "--check" ];then echo "$application";exit 0;fi
if [ "$#" -gt 0 ];then open -n "$application" --args --project "$1";else open -n "$application";fi
