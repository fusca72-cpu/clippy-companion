# Clippy reage aos seus commits. Adicione ao ~/.bashrc ou ~/.zshrc:
#   source /usr/share/clippy-companion/shell/clippy-git.bash
git() {
  command git "$@"; local r=$?
  if [ $r -eq 0 ] && [ "$1" = "commit" ] && command -v clippy-notify >/dev/null 2>&1; then
    clippy-notify git-commit >/dev/null 2>&1 &
  fi
  return $r
}
