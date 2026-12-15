# Clippy Companion — mascote para KDE Plasma 6 (Wayland) e Windows

O Clippy flutua sobre a área de trabalho, sem janela visível, e reage ao que você está fazendo:
escrevendo, programando, ouvindo música, vendo vídeo, jogando, parado...
Tudo roda **localmente**: nenhuma requisição de rede, e nada sobre o seu uso é gravado em disco.

Feito para **CachyOS / Arch + KDE Plasma 6 em Wayland**. O app roda via **XWayland**
(`--ozone-platform=x11`), porque no Wayland puro um app não pode se posicionar,
ficar sempre no topo nem deixar o clique passar através dele.

---

## 1. Dependências (pacman)

```bash
# para compilar e rodar
sudo pacman -S --needed nodejs npm electron base-devel acl xorg-xwayland
# integração com o KDE (normalmente já vêm com o Plasma)
sudo pacman -S --needed kconfig qt6-tools        # kwriteconfig6/kreadconfig6 e qdbus6
# opcionais
sudo pacman -S --needed playerctl                # só para depurar MPRIS no terminal
paru -S kdotool                                  # plano B para detectar a janela ativa (AUR)
```

| Pacote | Para quê |
|---|---|
| `electron` | runtime do app (o PKGBUILD usa o Electron do sistema) |
| `nodejs`, `npm` | baixar a dependência `dbus-next` e rodar em desenvolvimento |
| `base-devel` | compilar o daemon `clippy-inputd` (C, só libc) |
| `acl` | `setfacl`, usado pela regra udev do daemon |
| `xorg-xwayland` | o app roda via XWayland |
| `kconfig` | `kwriteconfig6`/`kreadconfig6` para instalar a regra de janela do KWin |
| `qt6-tools` | `qdbus6` para aplicar a regra (`reconfigure`); se faltar, o app chama o D-Bus direto |
| `kdotool` (opcional) | alternativa se o script do KWin não carregar |
| `playerctl` (opcional) | conferir no terminal o que o MPRIS está reportando |

## 2. Instalação

### Opção A — pacote Arch (`PKGBUILD`): app + daemon + serviço + regra udev

```bash
cd packaging/arch
makepkg -si
```

Instala o app em `/usr/lib/clippy-companion`, o lançador `/usr/bin/clippy-companion`, o atalho no menu,
e também o daemon `clippy-inputd` com o serviço systemd, a regra udev e o usuário de sistema.

### Opção B — AppImage

```bash
npm install
npm run dist          # gera dist/Clippy-Companion-1.0.0-x86_64.AppImage
chmod +x dist/Clippy-Companion-*.AppImage
./dist/Clippy-Companion-*.AppImage
```

O AppImage traz só o app. Para o daemon de input, use o instalador separado:

```bash
cd clippy-inputd
sudo ./install.sh          # compila, instala, cria usuário, aplica udev e ativa o serviço
```

### Ativar o daemon de input (opcional, recomendado)

Sem o daemon, o Clippy usa o **modo de dedução**: “editor em foco + não ocioso = escrevendo”.
Com o daemon, ele sabe quantas teclas por minuto você está digitando (sem saber quais).

```bash
sudo systemctl enable --now clippy-inputd
sudo gpasswd -a "$USER" clippy      # permite LER o socket (só números agregados)
# saia e entre de novo na sessão para o grupo valer
```

Testar:

```bash
python3 -c "import socket;s=socket.socket(socket.AF_UNIX);s.connect('/run/clippy/input.sock');print(s.recv(256).decode())"
# {"version":1,"keys_per_min":42,"mouse_events_per_min":310,"clicks_per_min":6,"seconds_since_input":0,"devices":3}
```

## 3. Desenvolvimento

```bash
npm install
npm run preprocess    # (já feito) gera assets/clippy-sheet.png sem o magenta + sheet-meta.json
npm run dev           # roda o Clippy
npm run viewer        # ferramenta de debug (veja abaixo)
npm test              # testes do classificador e da histerese
make -C clippy-inputd # compila o daemon
```

### `npm run viewer`

- Grade com **todos os quadros numerados**, nas mesmas linhas da folha organizada (passe o mouse para ver linha/coluna).
- Lista das animações do `animations.json`: tocar, sustentar o loop, “soltar”, e os quadros destacados na grade.
- **Sequência livre**: digite `9-14, 21:300, 0` (índice ou intervalo, `:ms` opcional), toque e copie o JSON pronto.
  Clicar num quadro da grade adiciona o índice à sequência.
- Botão **Recarregar animations.json** (edite o arquivo e veja na hora).
- **Sinais do context-watcher ao vivo**: janela ativa, tela cheia, música, teclas/min, ocioso (e a fonte), CPU, jogo, se os balões estão bloqueados por digitação. Esses dados só aparecem na tela.

O viewer roda junto com o Clippy (usa outro nome no D-Bus) e também pode ser aberto pelo menu do Clippy.

## 4. Usando

| Ação | Resultado |
|---|---|
| Iniciar | aparece no canto inferior direito com a animação de entrada |
| Parado | idle; a cada 10–30 s toca uma animação compatível com a atividade |
| Arrastar | move o Clippy; olhos arregalados durante o arrasto |
| Cursor por perto | os olhos seguem o cursor, mesmo sobre outras janelas (via script do KWin) |
| Clique | balão amarelo com uma frase |
| Duplo clique | animação aleatória |
| Botão direito / ícone da bandeja | Animar, Dizer algo, Esconder por 10 min, Escala (1x/1.5x/2x), Modo silencioso, Modo contextual, Atividade detectada, Iniciar com o sistema, Sair |
| Sair | tornado ou avião de papel antes de fechar |

- **Modo silencioso**: nenhum balão automático (clicar nele ou usar “Dizer algo” ainda funciona).
- **Modo contextual desligado**: para o context-watcher; o Clippy só faz animações genéricas.
- **Iniciar com o sistema**: cria/remove `~/.config/autostart/clippy-companion.desktop`.
- Preferências ficam em `~/.config/clippy-companion/settings.json` (só escala/modos).

## 5. Como funciona a detecção (KDE Wayland)

O módulo `src/context-watcher/` roda a cada 2 s, junta os sinais e decide a atividade.
Cada detector é um arquivo em `src/context-watcher/detectors/`:

| Detector | Fonte |
|---|---|
| `kde-window.js` | **script do KWin** (`kwin/clippy-watch.js`) carregado via D-Bus (`org.kde.KWin /Scripting`). Ele avisa o app (método `Event` do serviço `io.github.clippy.Companion`) quando muda a janela ativa (resourceClass, título, tela cheia, pid). Plano B: `kdotool`. |
| `mpris.js` | MPRIS via D-Bus (`dbus-next`): Playing/Paused, título, artista. Spotify, Firefox, VLC, mpv... |
| `idle-screensaver.js` | `org.freedesktop.ScreenSaver.GetSessionIdleTime`; se o daemon estiver ativo, usa o último input real dele; se nada disso responder, usa os “pulsos” de mouse do script do KWin |
| `cpu.js` | `/proc/stat` |
| `games.js` | processo `gamescope`, janela `steam_app_*`, ou `SteamAppId`/`STEAM_COMPAT_APP_ID` no ambiente do processo da janela (Proton) |
| `inputd.js` | socket `/run/clippy/input.sock` do `clippy-inputd` |
| `hyprland-window.js` | exemplo de outro compositor (`hyprctl activewindow -j`); só ativa no Hyprland |

O mesmo script do KWin também envia a posição do cursor quando ele chega perto do Clippy
(é assim que os olhos seguem o cursor sobre janelas Wayland nativas) e força na janela do Clippy:
sempre no topo, fora da barra de tarefas/pager/alt-tab e em todas as áreas de trabalho.

**Histerese**: a atividade só muda se o novo estado durar mais de 5 s.
**Falas**: no máximo 1 balão automático a cada 5 min, nunca enquanto você digita rápido
(≥ 150 teclas/min com o daemon; sem ele, várias amostras seguidas com input num editor).

### Adicionar outro compositor

Crie `detectors/meu-compositor.js` exportando `{ name, provides: ['window'], supported(ctx), create(ctx) }`,
onde `create` devolve `{ start(), stop(), sample(signals) }` e `sample` preenche
`signals.window = { cls, name, title, fs, pid }`. Depois adicione-o na lista `DETECTORS` em `src/context-watcher/index.js`
(antes dos outros; só um detector por `provides` é usado).

## 6. Personalizar animações, atividades e frases

Os arquivos ficam em `config/`. Para editar sem mexer no pacote instalado, copie-os para
`~/.config/clippy-companion/` — essa cópia tem prioridade.

### `animations.json`

```json
"lookLeft": { "tags": ["look"], "frames": [[9,100],[10,100],[11,120],[12,100],[13,100],[14,100]], "hold": 2 }
```

- `frames`: lista de `[índice, duração em ms]` (índice = posição na grade, da esquerda para a direita, de cima para baixo, começando em 0).
- `loop: [início, fim]`: posições no array que se repetem enquanto a animação está “sustentada” (fones durante a música, dormindo...). Depois de ~6 s animando, o loop pausa 8–20 s num quadro para economizar CPU.
- `hold: n`: posição onde as animações de olhar param enquanto o cursor está naquela direção.
- `tags`: agrupam animações. Em `contexts.json` você pode usar `"#tag"` (ex.: `"#idle"`, `"#random"`).
- Animações de olhar reconhecidas: `lookLeft`, `lookRight`, `lookUp`, `lookDown`, `lookUpLeft`, `lookUpRight`, `lookDownLeft`, `lookDownRight` (as que faltarem usam a direção mais próxima).
- Nomes e tags usados pelo app: tag `entrada` (sorteada ao abrir e ao voltar), `hide`/`hideZoom` (esconder 10 min), `surprised` (arrasto), tag `sair` (tornado, avião ou bicicleta ao fechar), tag `clique` (reação junto do balão).

Fluxo sugerido: `npm run viewer` → ache os quadros → monte a sequência → “Copiar JSON” → cole no arquivo → “Recarregar”.

### `contexts.json`

- `apps`: grupos de apps por `classes` (trecho do resourceClass/resourceName, minúsculas) e `titleKeywords` (trecho do título).
  Para descobrir o resourceClass de uma janela, veja o viewer ou rode `kdotool getactivewindow getwindowclassname`.
- `priority`: ordem de avaliação; a primeira atividade cujas condições baterem vence.
- `activities.<id>.when`: condições (todas precisam valer):

| Condição | Significado |
|---|---|
| `app` / `notApp` | nome de grupo em `apps` (ou lista de nomes) |
| `minKpm` / `maxKpm` | teclas por minuto (só com o daemon) |
| `fallbackActiveMs` | sem daemon: exige input há menos de N ms (usado com `minKpm`) |
| `mediaPlaying` | algo tocando via MPRIS |
| `fullscreen` | janela ativa em tela cheia |
| `game` | Steam/Proton/gamescope |
| `idleMinMs` / `idleMaxMs` | tempo sem input |
| `cpuMinPercent` + `cpuSustainMs` | CPU alta por um tempo |
| `hours: [de, até]` | faixa de horário |
| `anyOf: [ {...}, {...} ]` | basta uma das condições |

- `activities.<id>.reaction`:
  - `random`: animações (ou `#tags`) sorteadas a cada 10–30 s;
  - `sustain`: animação (ou lista) que fica em loop enquanto a atividade durar;
  - `hideWindow: true`: esconde o Clippy (com `exitAnimation`/`returnAnimation`);
  - `phrases` + `phraseChance`: categoria do `phrases.json` e chance de falar a cada minuto (respeitando o limite de 5 min);
  - `songPhraseChance`: chance de comentar quando a música muda.
- `onLeave`: frase/animação ao **sair** da atividade (ex.: “Ah, você voltou!” ao sair do ocioso).
- `nudges`: lembretes de “muito tempo trabalhando” (1 h sem pausa de 5 min) e “madrugada”.
- `hysteresisMs` (global ou por atividade) e `speech` (intervalo mínimo, limite de “digitando rápido”, duração do balão).

Exemplo — nova atividade “Desenhando” para Krita/GIMP:

```json
"apps":   { "design": { "classes": ["krita", "gimp", "inkscape"], "titleKeywords": [] } },
"priority": ["video", "gaming", "idle", "heavyLoad", "design", "writing", "coding", "music", "browsing", "default"],
"activities": {
  "design": { "label": "Desenhando", "when": { "app": "design", "fullscreen": false },
              "reaction": { "random": ["#arte", "thinking"], "phraseChance": 0.3, "phrases": "design" } }
}
```

e em `phrases.json`: `"design": ["Que obra de arte!", "Precisa de um clipe para segurar os pincéis?"]`.

> Por padrão “Escrevendo” e “Programando” vêm antes de “Ouvindo música” em `priority`:
> se você programa ouvindo música, ele fica de óculos. Quer os fones sempre que tocar música?
> Mova `"music"` para antes de `"writing"`.

### `phrases.json`

Categorias → listas de frases. Em `song`, `{title}` e `{artist}` viram o nome da música/artista
(só em memória). A categoria `click` é usada no clique.

## 7. O daemon `clippy-inputd`: o que ele lê e por que é seguro

**O que lê**: eventos evdev de `/dev/input/event*` de teclados, mouses e touchpads, abertos **somente leitura**.

**O que faz com eles**: só incrementa contadores. Para cada evento de tecla, o código da tecla é usado
apenas para separar “tecla” de “botão do mouse” e é descartado no mesmo instante. Ele nunca guarda,
registra ou envia **quais** teclas foram apertadas. Auto-repeat é ignorado.

**O que expõe** (socket Unix `/run/clippy/input.sock`, uma linha JSON por conexão):
`keys_per_min`, `mouse_events_per_min`, `clicks_per_min`, `seconds_since_input`, `devices`.
A resolução é de **1 segundo**, o que impede reconstruir o ritmo entre teclas (o “timing” que
poderia revelar senhas).

**Permissões mínimas**:
- roda como o usuário de sistema `clippy-inputd` (sem shell, sem home), criado via `sysusers.d`;
- **não** entra no grupo `input` (que dá leitura *e escrita*, ou seja, poderia injetar teclas).
  Em vez disso, a regra `70-clippy-inputd.rules` dá a esse usuário uma ACL **só de leitura** (`setfacl -m u:clippy-inputd:r`)
  em teclados/mouses/touchpads. O **seu** usuário não ganha acesso a `/dev/input`;
- o systemd ainda limita: `DeviceAllow=char-input r`, `PrivateNetwork=yes`, `RestrictAddressFamilies=AF_UNIX`,
  `ProtectSystem=strict`, `ProtectHome=yes`, sem capabilities, filtro de syscalls, `MemoryDenyWriteExecute`, etc.;
- não usa `EVIOCGRAB` (não intercepta nada; teclado e mouse continuam funcionando normalmente);
- o socket é `0660` com grupo `clippy`: só quem você colocar nesse grupo lê os números;
- ~300 linhas de C, só libc: dá para auditar em poucos minutos (`clippy-inputd/clippy-inputd.c`).

Arquivos: `clippy-inputd.service`, `70-clippy-inputd.rules`, `clippy-inputd.sysusers`, `install.sh`.
Remover: `sudo ./install.sh --uninstall` (ou desinstalar o pacote).

## 8. Privacidade

- Nada de rede: a CSP das páginas bloqueia conexões, a sessão do Electron usa um proxy inexistente
  e cancela qualquer URL que não seja `file:`, e os serviços em segundo plano do Chromium
  (corretor ortográfico, atualizações de componentes etc.) ficam desligados.
  **Única exceção (opcional, desligada por padrão):** o chat fala com o Ollama em `127.0.0.1` — o código recusa qualquer outro endereço.
- Títulos de janela, nomes de música, contagens de teclas, nomes de apps que notificaram e o conteúdo da área de
  transferência ficam **só em memória** (a área de transferência nem isso: só um hash, e só se você ligar esses eventos).
  Os logs mostram só nomes de atividades e de eventos (ex.: `coding -> music`, `[evento] download`).
- O que é gravado em `settings.json`: preferências, categorias silenciadas, programas que a IA já pode abrir sem perguntar, XP/nível de amizade (contadores), datas da
  última saudação e os **lembretes que você pediu** (o texto deles, porque você pediu).
- Outros arquivos: o `.desktop` de autostart (se ativado), a regra em `~/.config/kwinrulesrc`, e cópias do script do KWin
  (`$XDG_RUNTIME_DIR`, em RAM) e do auxiliar do Windows (`%TEMP%`).

## 9. Problemas comuns no KDE Wayland

**Fundo preto em vez de transparente**
- Confirme que o app está no XWayland: `xprop` (clique no Clippy) precisa mostrar a janela; ou rode com `npm run dev` e veja se não há aviso.
- O composer precisa estar ativo (no Wayland ele sempre está).
- Por padrão a aceleração de GPU fica desligada (mais confiável para transparência no XWayland). Se quiser testar com GPU: `CLIPPY_GPU=1 clippy-companion`.

**Clique não passa através das áreas transparentes**
- O padrão usa a “forma” da janela (XShape) recortada pelo desenho do Clippy a cada quadro.
- Plano B: `CLIPPY_CLICK_THROUGH=cursor clippy-companion` (ou `"clickThrough": "cursor"` no `settings.json`).
  Nesse modo a janela ignora o mouse e só “acorda” quando o cursor (informado pelo script do KWin) está sobre um pixel do Clippy.

**Não fica sempre no topo / aparece na barra de tarefas / tem borda**
- Veja se a regra foi criada: Configurações do Sistema → Gerenciamento de janelas → **Regras de janelas** → “Clippy Companion”.
- Se não estiver lá: `kwriteconfig6` (pacote `kconfig`) precisa existir. Reinicie o app, ou importe manualmente
  `/usr/share/clippy-companion/clippy-companion.kwinrule` (ou `packaging/kde/clippy-companion.kwinrule`).
- Aplique: `qdbus6 org.kde.KWin /KWin reconfigure`.
- Confira a classe: `xprop WM_CLASS` e clique no Clippy → deve conter `clippy-companion`.
- Desativar a instalação automática da regra: `CLIPPY_NO_KWIN_RULE=1`.

**Olhos não seguem o cursor / atividade sempre “Nada em especial”**
- Rode pelo terminal para ver o diagnóstico: `clippy-companion` (ou `npm run dev`). As linhas `[kwin]` dizem o que aconteceu:
  - `script carregado` → o KWin aceitou o script;
  - `script respondeu; janela do Clippy encontrada` → tudo certo;
  - `cursor chegando pelo KWin` → os olhos seguem o mouse sobre qualquer janela;
  - `nenhum evento de cursor do KWin em 20 s` → o script não está mandando eventos; os olhos só seguem sobre janelas X11.
- O script acha a janela do Clippy pelo nome **ou pelo PID**; se mesmo assim não achar, ele manda a posição do cursor e o app calcula sozinho.
- Conferir se o script está carregado: `qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.isScriptLoaded clippy-companion-watch`
- Erros do script aparecem no log do KWin: `journalctl --user -b | grep -i -E "kwin|clippy" | tail -30`
- Sem o script, a janela ativa vem do `kdotool` (sem tela cheia) e os olhos só seguem o cursor sobre janelas X11.

**Ctrl+Alt+C não abre a caixa / a caixa abre sem foco**
- KDE: veja se o atalho existe em Configurações do Sistema > Atalhos > KWin ("Clippy Companion: perguntar ao Clippy").
  Se outro programa usa Ctrl+Alt+C, troque lá ou mude `"shortcut"` no `settings.json`.
- O script do KWin dá foco à caixa ao abrir. Se a prevenção de roubo de foco estiver em "Extrema", clique na caixa.

**O chat responde "Não consegui falar com o Ollama"**
- `systemctl status ollama` e `ollama list` (o modelo de `assistant.json` precisa estar baixado: `ollama pull qwen3:4b-instruct`).
- Lento? Confira `ollama ps`: a coluna PROCESSOR deve dizer "100% GPU".

**Ocioso nunca é detectado**
- Ative o `clippy-inputd` (fonte mais precisa). Sem ele, o app usa `GetSessionIdleTime` e, se este não responder, os movimentos do mouse vistos pelo KWin (digitar sem mexer o mouse não conta).

**Clippy borrado ou pequeno em telas HiDPI**
- Em Configurações → Monitor → “Aplicativos legados (X11)”, escolha **“Aplicar escala eles mesmos”**.
- As escalas 1x e 2x são inteiras. A 1,5x usa vizinho mais próximo (sem borrar), mas os pixels ficam com tamanhos desiguais.

**Socket do daemon: “Permission denied”**
- Seu usuário precisa estar no grupo `clippy` (`id` para conferir) e a sessão precisa ter sido reiniciada.

## Novidades da v1.2: mais vivo e interativo

Tudo funciona no KDE Wayland e no Windows. Cada recurso pode ser ligado/desligado pelo menu e configurado em JSON.

### Onde ele fica (menu > Onde ficar)
- **Canto fixo** (padrão), **Sentar na janela ativa** ou **Passear**.
- **Sentar**: ele senta na barra de título da janela ativa, à esquerda dos botões, e acompanha quando você move,
  redimensiona ou troca de janela (pulando com animação). Em tela cheia, janela pequena ou área de trabalho ele volta
  para o canto. Se a janela fechar, ele cai até o painel. No KDE a posição vem do script do KWin; no Windows, do auxiliar.
- **Passear**: a cada 4–10 min (`personality.json` > `roam`) ele sai de tornado, avião ou bicicleta e reaparece em outro ponto
  ou monitor.
- **Arremessar**: arraste e solte rápido. Ele voa com gravidade, quica nas bordas e pousa no painel (animação `landed`).
  **Sacudir** (vai-e-volta rápido) deixa ele tonto (`dizzy`). Física em `src/main/physics.js`; ajustes em `contexts.json` > `placement`.

### Conversa
- **Balões com botões**: frases em `phrases.json` podem ter `choices` (ações `dismiss`, `mute:<categoria>`, `tips:<tema>`,
  `pomodoro:start`, `ask`, `remind`, `copy:<texto>`, `snooze:<min>`, `explainClipboard`).
  "Não mostrar de novo" fica salvo; menu > **Reativar dicas silenciadas** desfaz.
- **Caixa de pergunta**: **Ctrl+Alt+C** (ou menu > Perguntar ao Clippy). No KDE o atalho é registrado pelo script do KWin
  e pode ser trocado em Configurações do Sistema > Atalhos > KWin ("Clippy Companion: perguntar ao Clippy").
  Sem IA, ela entende: abrir programas e pastas, lembretes, `pomodoro`, `parar pomodoro`, `lembretes`, contas (`2+3*4`, `raiz(16)`), conversões
  (`10 km em milhas`, `30 c para f`, `5 gb em mb`), `formatar json` e `ajuda`.
- **Chat com IA local (Ollama)**, desligado por padrão: menu > Conversa > Chat com IA local.
  Configuração em `config/assistant.json` (padrão **`qwen3:4b-instruct`**, que não "pensa" e responde rápido; `keep_alive: 5m`, respostas curtas). O `qwen3:4b` do Ollama é a versão *thinking*: funciona, mas raciocina muito antes de responder.
  O app só aceita `127.0.0.1`/`localhost`. Vai para a IA só o rótulo da atividade, o humor e o nível de amizade; título da
  janela e música só com **Compartilhar mais contexto com a IA local** ligado. O histórico fica só em memória.
  Instalar o Ollama (AMD): `sudo pacman -S ollama-rocm && sudo systemctl enable --now ollama && ollama pull qwen3:4b-instruct`.

### Abrir programas e pastas
- Na caixa de pergunta (Ctrl+Alt+C): **"abre o firefox"**, "abrir vs code", "inicia o spotify", "abre o navegador",
  "abre o terminal", **"abre a pasta downloads"**, "abre os documentos". Se houver mais de um programa parecido
  ("abre o editor"), ele pergunta qual, com um botão para cada.
- Com o chat local ligado, a IA também pode abrir programas: "quero ouvir música" → abre o seu player.
  Ela recebe a lista de nomes do menu e só pode **escolher um nome**: o app procura esse nome no menu de aplicativos.
  **Nenhum comando de terminal é executado**, nem digitado por você nem vindo da IA.
- **Confirmação** (menu > Abrir programas): comandos que você digita abrem direto. Quando a IA decide:
  *Só a primeira vez* (padrão: pergunta uma vez por programa e lembra), *Sempre* ou *Nunca*.
  "Esquecer programas já confirmados" zera a lista; "Permitir abrir programas e pastas" desliga tudo.
- Onde ele procura: Linux — arquivos `.desktop` do menu (`~/.local/share/applications`, `/usr/share/applications`,
  Flatpak), respeitando os escondidos; abre com `gio launch` (ou `kioclient exec`). Windows — `Get-StartApps`
  (menu Iniciar, incluindo apps da Store). Apelidos ("navegador", "música", "terminal"...) em `src/main/apps.js`;
  dá para acrescentar outros em `contexts.json` > `openApps.aliases`.

### Personalidade (`config/personality.json`)
- **Humor**: feliz, curioso, entediado, sonolento, irritado (ou tranquilo). Muda com cliques, conversa, arremessos,
  tempo ignorado, hora do dia, atividade e dias especiais, e volta aos poucos ao neutro. Muda o **peso** das animações
  (`tagWeights`) e as frases (`phraseCategories`). Aparece no menu e no viewer.
- **Amizade**: sobe com dias de uso e interação (com limite diário) e libera frases com `"minFriendship"`. Só o XP e o nível
  são gravados em `settings.json`.
- **Cliques em excesso**: 3 cliques em 5 s ele reclama; 6, vai embora no tornado e volta 1 min depois, emburrado.
- **Calendário** (`config/calendar.json`): feriados nacionais (Carnaval, Sexta-feira Santa e Corpus Christi calculados pela
  Páscoa), segunda de manhã, sexta à tarde, saudação do primeiro uso do dia e aniversário (`"birthday": "MM-DD"` no `settings.json`).

### Eventos (menu > Eventos; `contexts.json` > `events`)
| Evento | Linux (KDE) | Windows |
|---|---|---|
| Notificação | monitor do D-Bus em `org.freedesktop.Notifications` — só o **nome do app**, nunca título/texto | só a data de modificação do banco de notificações (a API oficial exige app MSIX): sabe que "chegou algo", nada mais |
| Download terminou | `~/Downloads` (ignora `.part`, `.crdownload`...) | pasta Downloads |
| Bateria fraca / carregando | UPower | `GetSystemPowerStatus` |
| Link / erro copiado (**desligado por padrão**) | Klipper (D-Bus) ou área de transferência | área de transferência |
| Captura de tela | pasta de capturas (Spectacle) | `Imagens\Screenshots` |
| Internet caiu / voltou | NetworkManager (sem nenhuma requisição) | `GetIsNetworkAvailable` |
| `git commit` e outros | `clippy-notify <evento>` (D-Bus) | `clippy-notify.ps1 <evento>` (named pipe) |

Eventos respeitam o limite de 1 balão a cada 5 min (exceto os `urgent`: bateria fraca e internet caiu); quando não podem
falar, ele só faz a animação. Para "erro copiado", com o chat ligado ele oferece explicar o erro (o texto só é lido
quando você clica em "Explica").

**Hooks de `git commit`** (o PKGBUILD instala o `clippy-notify` e os arquivos):
```bash
# bash/zsh: no ~/.bashrc ou ~/.zshrc
source /usr/share/clippy-companion/shell/clippy-git.bash
# fish
cp /usr/share/clippy-companion/shell/clippy-git.fish ~/.config/fish/conf.d/
# qualquer coisa: clippy-notify build-ok "compilou!"
```
PowerShell: `packaging/shell/clippy-git.ps1` + `bin/clippy-notify.ps1`.

### Ferramentas
- **Pomodoro** (`contexts.json` > `pomodoro`, padrão 25/5, pausa longa de 15 a cada 4): no foco ele fica escrevendo e não
  fala; na pausa dorme. As transições vêm com botões ("Começar pausa", "Pular", "Parar"). Tempo restante no menu e no
  tooltip da bandeja.
- **Lembretes**: "me lembra em 20 min de tirar o bolo", "me lembra às 15h da reunião", "amanhã às 9h ligar pro João",
  "me avisa às 7 da noite de…". Parser local (`src/main/reminders.js`). Sobrevivem a reiniciar; listar/cancelar no menu;
  "Adiar 10 min" no balão.
- **Ferramentas rápidas** (menu e caixa): formatar/validar JSON da área de transferência, conversor de unidades
  (comprimento, massa, temperatura, dados) e calculadora com parser próprio (sem `eval`). Botão "Copiar" no balão.

### Medições (Xvfb, sem KWin real)
- CPU parado, todos os processos do Electron, configuração padrão: **0,65%** (média de 60 s, incluindo animações aleatórias).
  Com os eventos de área de transferência ligados: ~1,1% (por isso ficam desligados por padrão).
- Arremesso: **61 fps** movendo a janela pelo X11. No KWin o número real pode ser outro: o log mostra `[física] voo: N quadros…`.

## Novidades da v1.3: mais reações, falas e diversão

### Reações ao mouse (menu > Reações)
- **Carinho**: deixe o mouse parado em cima do Clippy por ~2 s. Ele fecha os olhos, fica mais feliz e passa a raiva.
- **Cócegas**: balance o mouse em cima dele, de um lado para o outro.
- **Susto**: passe o mouse muito rápido perto dele.
- **Acordar**: clique nele enquanto ele dorme.
- **Fazer as pazes**: se ele foi embora bravo (cliques demais), faça carinho logo que ele voltar.
- **Digitação muito rápida**: se você digitar muito rápido por um tempo, ele comenta. Isso usa só a contagem de teclas por minuto, nunca quais teclas.

### Rotina do dia (menu > Rotina do dia)
Almoço (12h–13h30), café da tarde (15h–16h) e fim do expediente (18h–19h, de segunda a sexta). Cada um fala no máximo uma vez por dia e só se você estiver usando o PC. Opcionais (desligados por padrão): beber água a cada 90 min e checar a postura a cada 60 min. Tudo respeita o limite de 1 balão a cada 5 min e o modo silencioso. Os horários ficam em `contexts.json` > `routine`.

### Diversão (menu > Diversão ou caixa de pergunta, sem IA)
| Diga | O que acontece |
|---|---|
| `piada` | Ele conta uma piada (com botão para a resposta) |
| `curiosidade` | Uma curiosidade |
| `charada` | "O que é, o que é", com botão "Ver resposta" |
| `pedra, papel, tesoura` ou `pedra` | Jokenpô com botões |
| `adivinha o número` (ou `... de 1 a 50`) | Ele pensa num número; você chuta na caixa de pergunta |
| `cara ou coroa`, `rola um d20`, `2d6+3` | Moeda e dados de RPG |
| `escolhe entre pizza, sushi ou lasanha` | Decide por você |
| `sorteia um número de 1 a 60` | Número aleatório |
| `bola 8: vai dar certo?` | Bola 8 mágica |
| `canta`, `me elogia`, `me anima` | Musiquinha, elogio, motivação |
| `dança`, `faz um truque`, `dorme`, `voa`, `esconde`, `pula`, `lê` | Truques com animações |
| `quanto falta pro natal` (ou fim de semana, sexta, Carnaval, Páscoa, meu aniversário) | Contagem regressiva |
| `meu aniversário é 15/08` | Guarda o dia (só "MM-DD") para a festa no seu aniversário |
| `timer 5 min` | Timer que avisa com um balão |
| `contar palavras`, `maiúsculas`, `minúsculas`, `sem acentos` | Trabalha no texto copiado, só quando você pede |
| `gera uma senha` | Senha forte (gerador criptográfico) copiada para a área de transferência; não é guardada |
| `estatísticas`, `conquistas`, `como você está?` | Números da amizade, conquistas e humor |

### Conversa sem IA (`config/smalltalk.json`)
Com o chat de IA desligado, ele responde sozinho a coisas como "oi", "tudo bem?", "obrigado", "quem é você?", "tô cansado", "tô com fome", "tô entediado", "te amo", "tchau" e até a ofensas (fica bravo). Com a IA ligada, só "obrigado", "tchau", risadas, elogios e algumas outras são respondidas localmente; o resto vai para a IA. Dá para adicionar intenções novas editando o arquivo (expressão regular + categoria de `phrases.json`).

### Conquistas (`config/achievements.json`)
31 conquistas (primeiro clique, 25 carinhos, 10 pomodoros, ganhar no jokenpô, acerto crítico no d20, corujão, 7 dias seguidos...). Quando uma é desbloqueada ele comemora. Só contadores são gravados (`settings.json` > `progress`); nada sobre o que você digita ou faz.

### Mais falas
Cerca de 540 falas (antes eram cerca de 200): frases novas em quase todas as categorias, frases que dependem do humor (ele fala diferente quando está feliz, sonolento ou irritado) e frases que só aparecem com mais amizade.

## 10. Versão para Windows

O mesmo app roda no **Windows 10/11 (x64)**. O que muda por baixo:

| Função | Linux (KDE Wayland) | Windows |
|---|---|---|
| Janela transparente, sempre no topo, sem barra de tarefas | XWayland + regra do KWin | nativo do Electron |
| Clique atravessando o transparente | forma da janela (XShape) | forma da janela (região da janela) |
| Olhos seguindo o cursor | script do KWin | posição global do cursor (`screen.getCursorScreenPoint`) |
| Janela ativa / tela cheia | script do KWin | `GetForegroundWindow` + retângulo do monitor |
| Tempo ocioso | daemon / ScreenSaver | `GetLastInputInfo` |
| Digitação (teclas/min) | `clippy-inputd` (contagem real) | **estimativa** (ver abaixo) |
| Música | MPRIS | controles de mídia do Windows (Spotify, navegadores, players) |
| Jogos | Steam/Proton/gamescope | exe dentro de `steamapps\common` ou tela cheia |
| CPU | `/proc/stat` | `os.cpus()` |
| Iniciar com o sistema | `~/.config/autostart` | “Iniciar com o sistema” do próprio Windows (`setLoginItemSettings`) |
| Preferências | `~/.config/clippy-companion` | `%APPDATA%\clippy-companion` |

Os sinais do Windows vêm de **um único processo auxiliar** (`src/context-watcher/win/clippy-win-helper.ps1`), que roda no
Windows PowerShell 5.1 que já vem no sistema e só conversa com o app pelo stdout (detector `win-foreground.js`).

**Digitação no Windows sem keylogger**: não instalamos hook de teclado (antivírus tratam isso como keylogger, e com razão).
A cada 250 ms o auxiliar olha se houve input (`GetLastInputInfo`) **sem o cursor se mexer**; essas amostras viram uma
estimativa de teclas/min. Serve para “está escrevendo”/“está digitando rápido”, mas não é uma contagem exata.

### Instalar no Windows

- **Instalador**: `Clippy-Companion-Setup-1.0.0.exe` (atalhos no Menu Iniciar e na Área de Trabalho), ou
- **Portátil**: `Clippy-Companion-Portable-1.0.0.exe` (roda sem instalar).

Os executáveis não são assinados, então o SmartScreen pode avisar “O Windows protegeu o computador”:
clique em **Mais informações → Executar assim mesmo**.

### Gerar os executáveis

No Windows (recomendado): instale o Node.js LTS e rode

```powershell
npm install
npm run dist:win      # gera dist\Clippy-Companion-Setup-*.exe e dist\Clippy-Companion-Portable-*.exe
npm run dev:win       # roda em desenvolvimento
```

No Linux também dá (`npm run dist:win`), mas o instalador NSIS precisa do `wine` (`sudo pacman -S wine`).

### Problemas comuns no Windows

- **Atividade sempre “Nada em especial”**: o PowerShell pode estar bloqueado por política da empresa.
  Teste: `powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\clippy-companion\clippy-win-helper.ps1"`
  (deve imprimir uma linha JSON a cada 2 s).
- **Música não detectada**: só aparece para apps que usam os controles de mídia do Windows (o painel de volume mostra a música).
- **Some atrás de jogos em tela cheia**: é de propósito; ele se esconde e volta quando você sai.

## 11. Estrutura do código

```
src/main/            processo principal: janela, menu, bandeja, regra do KWin, autostart, falas;
                     placement/physics (onde fica, arremesso), mood, calendar, pomodoro, reminders,
                     tools, assistant (Ollama), ask-window + commands (caixa de pergunta)
src/ask/             caixa de pergunta
src/renderer/        canvas, tocador de animações, balão, arrasto, olhar, forma da janela
src/spritesheet.js   recorte da grade (124×93, 22×41) e normalização das animações
src/context-watcher/ classificador, ponte com o KWin, script do KWin, auxiliar do Windows e um detector por arquivo
src/viewer/          ferramenta de debug (npm run viewer)
clippy-inputd/       daemon em C + .service + regra udev + sysusers + install.sh
config/              animations.json, contexts.json, phrases.json
scripts/preprocess.js  remove o magenta (uma vez) e corrige as bordas rosadas
scripts/dev/fake-kde.js simula KWin/ScreenSaver/MPRIS/Notificações/UPower/NetworkManager no D-Bus
scripts/dev/fake-ollama.js Ollama falso para testar o chat
bin/                 clippy-notify (Linux) e clippy-notify.ps1 (Windows)
packaging/           PKGBUILD, lançador, .desktop, regra do KWin para importar
```

### Sobre o spritesheet

- O app usa a **folha organizada** (ordem estilo ClippyJS: cada animação é um bloco contínuo):
  grade de 124×93, **27 colunas × 34 linhas** = 918 células, das quais 902 têm quadros (as 16 últimas são vazias e ignoradas).
- A prévia organizada (`assets/source/clippy-spritesheet-organizado-previa.png`) tem só 1024 px de largura (~30% do tamanho real).
  Para não perder qualidade, ela foi usada apenas como **mapa da ordem**: cada célula foi comparada com os quadros da folha
  original em alta resolução (`assets/source/clippy-spritesheet.png`, 22×41, fundo magenta) e o resultado ficou em
  `assets/source/reorder-map.json`.
- `npm run preprocess` lê a folha original, transforma o magenta `#FF00FF` em transparente, "desmistura" as bordas rosadas
  do antialiasing (estima quanto magenta há no pixel e recupera a cor original com alfa parcial; só pixels a até 2 px do fundo,
  para não estragar o tornado lilás) e grava `assets/clippy-sheet.png` já na ordem organizada.
- Quadros vazios são detectados e ignorados automaticamente (`sheet-meta.json → emptyFrames`).
- 47 animações em `config/animations.json` usam 888 dos 902 quadros. Entrada, saída e a reação ao clique são sorteadas
  (tags `entrada`, `sair`, `clique`), e o sorteio evita repetir as últimas animações.
- A arte do Clippy pertence à Microsoft; use o pacote só para uso pessoal.
