#!/bin/bash
# Builds src/native/mac-input.node for both kinds of Mac (Apple chips and Intel). Needs Xcode's command line tools.
set -e
cd "$(dirname "$0")/.."
INC="$(node -p "require('path').join(process.execPath, '../../include/node')")"
clang -O2 -Wall -bundle -undefined dynamic_lookup -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 \
  -I"$INC" native/mac-input.c -framework ApplicationServices -o src/native/mac-input.node
file src/native/mac-input.node
