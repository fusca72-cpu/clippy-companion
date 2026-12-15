#!/usr/bin/env bash
# Instala SÓ o daemon clippy-inputd (útil para quem usa o AppImage).
#   sudo ./install.sh              instala e ativa
#   sudo ./install.sh --uninstall  remove
# O que faz:
#   - compila e instala /usr/bin/clippy-inputd
#   - cria o usuário de sistema clippy-inputd e o grupo clippy (sysusers.d)
#   - instala a regra udev que dá a ESSE usuário acesso SOMENTE DE LEITURA aos teclados/mouses
#   - instala e ativa clippy-inputd.service
#   - adiciona o seu usuário ao grupo "clippy" (só permite LER o socket com números agregados)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

if [[ $EUID -ne 0 ]]; then echo "Rode com sudo: sudo $0 $*"; exit 1; fi
TARGET_USER="${SUDO_USER:-}"

if [[ "${1:-}" == "--uninstall" ]]; then
  systemctl disable --now clippy-inputd.service 2>/dev/null || true
  rm -f /usr/bin/clippy-inputd /usr/lib/systemd/system/clippy-inputd.service \
        /usr/lib/udev/rules.d/70-clippy-inputd.rules /usr/lib/sysusers.d/clippy-inputd.conf
  systemctl daemon-reload
  udevadm control --reload
  for d in /dev/input/event*; do setfacl -x u:clippy-inputd "$d" 2>/dev/null || true; done
  echo "Removido. (O usuário/grupo de sistema podem ser apagados com: userdel clippy-inputd; groupdel clippy)"
  exit 0
fi

command -v setfacl >/dev/null || { echo "Falta o setfacl: sudo pacman -S acl"; exit 1; }
command -v cc >/dev/null || { echo "Falta o compilador: sudo pacman -S base-devel"; exit 1; }

echo "==> Compilando"
make clean >/dev/null; make
echo "==> Instalando arquivos"
make PREFIX=/usr install
echo "==> Criando usuário de sistema clippy-inputd e grupo clippy"
systemd-sysusers clippy-inputd.conf
echo "==> Aplicando a regra udev (ACL somente leitura para clippy-inputd)"
udevadm control --reload
udevadm trigger --subsystem-match=input --action=change
udevadm settle || true
echo "==> Ativando o serviço"
systemctl daemon-reload
systemctl enable --now clippy-inputd.service

if [[ -n "$TARGET_USER" && "$TARGET_USER" != root ]]; then
  if ! id -nG "$TARGET_USER" | tr ' ' '\n' | grep -qx clippy; then
    gpasswd -a "$TARGET_USER" clippy >/dev/null
    echo "==> $TARGET_USER adicionado ao grupo clippy (faça logout/login para valer)"
  fi
fi

echo
echo "==> Verificação"
for d in /dev/input/by-path/*-event-kbd; do
  [[ -e "$d" ]] || continue
  getfacl -p "$(readlink -f "$d")" 2>/dev/null | grep clippy-inputd && break
done
systemctl --no-pager --lines=3 status clippy-inputd.service || true
echo
echo "Teste (depois do novo login):  python3 -c \"import socket;s=socket.socket(socket.AF_UNIX);s.connect('/run/clippy/input.sock');print(s.recv(256).decode())\""
