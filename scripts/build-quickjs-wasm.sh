#!/usr/bin/env bash
# Rebuild the vendored QuickJS-ng plugin sandbox (vendor/quickjs-emscripten/) from source: the quickjs-emscripten
# wrapper at QE_TAG, its vendored engine replaced by the quickjs-ng NG_TAG amalgam, and this repository's wrapper
# patches from vendor/quickjs-emscripten/patches/, applied in name order. Each patch is one change, so a patch whose
# change upstream has released is deleted rather than re-ported. Every compile and pack step runs inside EMSDK_IMAGE, the image the
# wrapper's own Makefile pins, so the host needs only git, curl, unzip, patch, tar and Docker.
#
# Usage: scripts/build-quickjs-wasm.sh [work-dir]
# The work dir (default: a fresh temporary dir) holds the clone and the build; it must not exist or be empty.
#
# A pin move edits the constants below, re-ports the patches, reruns this script, and owes the re-runs named in
# packages/server/src/infra/plugin-host/README.md under "Runtime pin".
set -euo pipefail

QE_REPO="https://github.com/justjake/quickjs-emscripten.git"
QE_TAG="v0.32.0"
QE_COMMIT="df4efb9ef2cb25c417ecb57986da462d11b244ed"
NG_TAG="v0.18.0"
NG_AMALGAM_SHA256="6c05066a6b62b483e2ba0f83d7a16688c6958182b214bfd693529434cef84a9e"
NG_LICENSE_SHA256="96f73f9d2a16c21a36b418f06073be26e7d6d5e7c1bc99756b21a4f2c74ef171"
# Pinned by digest: the tag is mutable, and the vendored build is reproduced byte for byte inside this image.
EMSDK_IMAGE="emscripten/emsdk:5.0.1@sha256:c89732ef63a56de5a96395c5a8c1c7904f7420131a045406e6fedc4cbe1cc198"
VARIANT_DIR="packages/variant-quickjs-ng-wasmfile-release-sync"
# The three published packages the server and the client load, as workspace name and vendor directory.
PACKAGES=(
  "@jitl/quickjs-ffi-types:quickjs-ffi-types"
  "quickjs-emscripten-core:quickjs-emscripten-core"
  "@jitl/quickjs-ng-wasmfile-release-sync:quickjs-ng-wasmfile-release-sync"
)
LABEL="build-quickjs-wasm"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENDOR="$ROOT/vendor/quickjs-emscripten"
WORK="${1:-$(mktemp -d)}"
mkdir -p "$WORK"
if [ -n "$(ls -A "$WORK")" ]; then
  echo "$LABEL: $WORK is not empty; pass a new or empty work dir." >&2
  exit 2
fi
QE="$WORK/quickjs-emscripten"
started=$SECONDS

echo "$LABEL: cloning quickjs-emscripten $QE_TAG into $QE"
git clone --quiet --depth 1 --branch "$QE_TAG" "$QE_REPO" "$QE"
actual_commit="$(git -C "$QE" rev-parse HEAD)"
if [ "$actual_commit" != "$QE_COMMIT" ]; then
  echo "$LABEL: $QE_TAG resolved to $actual_commit, expected $QE_COMMIT; refusing a moved tag." >&2
  exit 1
fi

echo "$LABEL: vendoring quickjs-ng $NG_TAG"
amalgam="$WORK/quickjs-amalgam.zip"
curl -fsSL -o "$amalgam" "https://github.com/quickjs-ng/quickjs/releases/download/$NG_TAG/quickjs-amalgam.zip"
echo "$NG_AMALGAM_SHA256  $amalgam" | sha256sum --check --quiet -
ng="$QE/vendor/quickjs-ng"
rm -rf "$ng"
mkdir -p "$ng"
unzip -q "$amalgam" -d "$ng"
echo "$NG_TAG" >"$ng/VERSION"
curl -fsSL -o "$ng/LICENSE" "https://raw.githubusercontent.com/quickjs-ng/quickjs/$NG_TAG/LICENSE"
echo "$NG_LICENSE_SHA256  $ng/LICENSE" | sha256sum --check --quiet -
# The wrapper's own amalgam patch (bellard-style module detection), then this repository's wrapper patches.
for upstream_patch in "$QE"/vendor/quickjs-ng-patches/*.patch; do
  patch --quiet -d "$ng" -p1 <"$upstream_patch"
done
for wrapper_patch in "$VENDOR"/patches/*.patch; do
  patch --quiet -d "$QE" -p1 <"$wrapper_patch"
done

echo "$LABEL: building in $EMSDK_IMAGE"
# Inside the image `emcc` is the pinned version, so the wrapper's own emcc script runs it directly.
docker run --rm \
  -u "$(id -u):$(id -g)" \
  -e HOME=/tmp/home \
  -v "$QE:/src" \
  -w /src \
  "$EMSDK_IMAGE" \
  bash -euo pipefail -c '
    yarn() { node .yarn/releases/yarn-4.0.2.cjs "$@"; }
    yarn install --immutable
    # The FFI bindings this build ships, regenerated from the patched c/interface.c. The wrapper`s variant-preparation script
    # regenerates the same files but also renders READMEs from subtree history a shallow clone lacks.
    TYPE_ONLY=true ASYNCIFY=false npx tsx scripts/generate.ts ffi packages/quickjs-ffi-types/src/ffi.ts
    TYPE_ONLY=true ASYNCIFY=true npx tsx scripts/generate.ts ffi packages/quickjs-ffi-types/src/ffi-async.ts
    npx tsx scripts/generate.ts ffi '"$VARIANT_DIR"'/src/ffi.ts
    npx prettier --write packages/quickjs-ffi-types/src/ffi.ts packages/quickjs-ffi-types/src/ffi-async.ts '"$VARIANT_DIR"'/src/ffi.ts
    yarn workspace @jitl/tsconfig build
    yarn workspace @jitl/quickjs-ffi-types build
    yarn workspace quickjs-emscripten-core build
    make -C '"$VARIANT_DIR"'
    (cd '"$VARIANT_DIR"' && npx tsup)
    mkdir -p build/pack
    for name in '"${PACKAGES[*]%%:*}"'; do
      yarn workspace "$name" pack --out "/src/build/pack/$(echo "$name" | tr / _).tgz"
    done
  '

echo "$LABEL: replacing $VENDOR"
for entry in "${PACKAGES[@]}"; do
  name="${entry%%:*}"
  dir="$VENDOR/${entry##*:}"
  rm -rf "$dir"
  mkdir -p "$dir"
  tar -xzf "$QE/build/pack/$(echo "$name" | tr / _).tgz" -C "$dir" --strip-components=1
done

echo "$LABEL: done in $((SECONDS - started)) s; vendored size:"
du -sh "$VENDOR"/*/
