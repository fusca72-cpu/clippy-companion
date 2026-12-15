# Clippy reage aos seus commits. Copie para ~/.config/fish/conf.d/clippy-git.fish
function git --wraps git
    command git $argv
    set -l r $status
    if test $r -eq 0; and test (count $argv) -gt 0; and test "$argv[1]" = commit; and type -q clippy-notify
        clippy-notify git-commit >/dev/null 2>&1 &
    end
    return $r
end
