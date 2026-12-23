#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .beer-data/bin
/usr/bin/clang -fobjc-arc -O2 -framework Foundation -framework Vision -framework ImageIO \
  -framework CoreGraphics scripts/menu-vision.m -o .beer-data/bin/menu-vision
