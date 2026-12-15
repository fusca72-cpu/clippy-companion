#!/usr/bin/env bash
# Instala o Clippy Companion no CachyOS/Arch: app + daemon + serviço + regra udev.
# Uso:  bash ~/Projetos/clippy-companion/instalar.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[[ $EUID -eq 0 ]] && { echo "Rode como seu usuário normal (sem sudo); ele pede a senha quando precisar."; exit 1; }

echo "==> 1/5 Dependências (pacman)"
sudo pacman -S --needed --noconfirm nodejs npm electron base-devel acl xorg-xwayland kconfig qt6-tools playerctl

echo "==> 2/5 Gerando e instalando o pacote (makepkg -si)"
cd packaging/arch
rm -rf src pkg ./*.pkg.tar.*
makepkg -si --noconfirm
cd ../..

echo "==> 3/5 Ativando o daemon de input"
sudo systemctl enable --now clippy-inputd

echo "==> 4/5 Liberando a leitura do socket para $USER (grupo clippy)"
if ! id -nG "$USER" | tr ' ' '\n' | grep -qx clippy; then
  sudo gpasswd -a "$USER" clippy
  echo "    (vale depois de sair e entrar de novo na sessão; até lá o app usa o modo de dedução)"
fi

echo "==> 5/5 Verificação"
systemctl --no-pager --lines=2 status clippy-inputd || true
getfacl -p /dev/input/event* 2>/dev/null | grep -m1 clippy-inputd && echo "    ACL somente leitura aplicada" || echo "    Aviso: ACL não encontrada; rode: sudo udevadm trigger --subsystem-match=input --action=change"

echo
echo "Pronto! Abrindo o Clippy..."
pkill -f '/usr/lib/clippy-companion' 2>/dev/null || true
(nohup clippy-companion >/dev/null 2>&1 &)
echo "Ele também fica no menu de aplicativos como 'Clippy Companion'."
echo "Para iniciar com o sistema: botão direito no Clippy > 'Iniciar com o sistema'."
echo "Novidades da v1.2: Ctrl+Alt+C abre a caixa de pergunta; botão direito > Onde ficar / Pomodoro / Conversa / Eventos."
echo "Para ele comemorar seus commits (bash/zsh):  echo 'source /usr/share/clippy-companion/shell/clippy-git.bash' >> ~/.bashrc"
