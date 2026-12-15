#!/bin/sh
# Lançador do Clippy Companion (instalado pelo PKGBUILD em /usr/bin/clippy-companion).
# Sempre via XWayland: no Wayland puro não dá para posicionar a janela nem ter click-through.
exec electron /usr/lib/clippy-companion --ozone-platform=x11 "$@"
