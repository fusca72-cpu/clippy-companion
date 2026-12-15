# Clippy Companion v1.2: deixar o Clippy mais vivo e interativo

Você vai evoluir um app que já existe: o **Clippy Companion**, um mascote de desktop em Electron que fica no
canto da tela, reage ao que eu faço no computador e fala num balão amarelo.
O código está em `~/Projetos/clippy-companion`. **Antes de mudar qualquer coisa, leia o `README.md` e o doc
`claude/clippy-companion.md` do Project "Companions"**: eles explicam a arquitetura e as decisões que já foram tomadas.

## Plataformas (as duas precisam continuar funcionando)
- **Linux**: CachyOS (Arch) com **KDE Plasma 6 em Wayland**. O app roda via XWayland (`--ozone-platform=x11`).
  O que o Wayland não deixa um app fazer sozinho (posição de outras janelas, cursor global, atalhos globais)
  é feito pelo **script do KWin** (`src/context-watcher/kwin/clippy-watch.js`), que conversa com o app por D-Bus.
- **Windows 10/11**: os sinais vêm do auxiliar em PowerShell (`src/context-watcher/win/clippy-win-helper.ps1`).

**Regra principal:** tudo abaixo precisa funcionar nas duas plataformas. Se alguma parte não puder funcionar
(principalmente por limitação do Wayland), **pare e me explique o porquê antes de cortar ou simplificar**.

## O que já existe (não quebre)
- Janela transparente com clique atravessando o transparente (forma da janela recortada a cada quadro),
  sempre no topo, sem barra de tarefas; regra do KWin.
- Spritesheet organizada 27×34 (124×93 px), 47 animações em `config/animations.json` com `tags`, `loop` e `hold`.
  O tocador (`src/renderer/player.js`) sorteia evitando repetir as últimas animações.
- `context-watcher` com um detector por arquivo, classificador com prioridade e histerese de 5 s, atividades em
  `config/contexts.json`, frases em `config/phrases.json`. O `director` limita as falas (1 a cada 5 min, nunca digitando rápido).
- Daemon `clippy-inputd` (Linux) para teclas/min; estimativa de digitação no Windows.
- Menu (botão direito e bandeja), modo silencioso, modo contextual, escala, iniciar com o sistema, `npm run viewer`.
- **Privacidade**: nada de rede, e nada sobre o meu uso gravado em disco (títulos, músicas, teclas ficam só em memória).
- **CPU**: abaixo de 1% parado; só redesenha quando o quadro muda.

## 1. Ele "vive" na tela
1. **Sentar nas janelas**: Clippy senta na barra de título da janela ativa e acompanha quando eu movo,
   redimensiono, maximizo ou troco de janela (pulando com uma animação de saída e outra de entrada).
   - Linux: pegue a geometria pelo script do KWin (`frameGeometry` e o sinal de mudança de geometria) e mande pelo D-Bus,
     com limite de eventos por segundo. Windows: pelo auxiliar (`GetWindowRect`).
   - Não sentar em janela em tela cheia, em janela pequena demais, nem na área de trabalho. Nesses casos ele volta para o canto.
   - Se a janela fechar ou sair da tela, ele cai até a barra de tarefas (ver item 2).
2. **Arremessar**: ao soltar depois de arrastar, ele ganha a velocidade do arrasto, cai com gravidade, quica nas
   bordas da tela e pousa em cima da barra de tarefas/painel (use a `workArea` do monitor).
   - Durante o voo, use a animação de surpresa. Ao pousar, uma animação de "ufa".
   - **Sacudir** (mudanças rápidas de direção no arrasto): ao soltar ele fica tonto. Crie a animação `dizzy`
     com quadros que já existem e tag `tonto`.
   - A física só roda durante o voo (`requestAnimationFrame`/timer) e para quando ele pousa.
     Mover a janela via XWayland precisa ficar fluido: meça e me diga quantos FPS dá no KWin.
3. **Passear**: de tempos em tempos ele sai (tornado, avião, bicicleta) e reaparece em outro ponto da tela ou em outro
   monitor, com uma animação de entrada.
4. No menu, um submenu **"Onde ficar"**: *Canto fixo* / *Sentar na janela ativa* / *Passear*.
   Lembre a escolha em `settings.json`. A posição em si não precisa ser salva.

## 2. Conversa nos dois sentidos
1. **Balões com botões**, como o Clippy original. Em `phrases.json`, uma frase pode ter `choices`:
   ```json
   { "text": "Parece que você está escrevendo uma carta. Quer ajuda?",
     "choices": [ {"label": "Sim", "action": "tips:writing"},
                  {"label": "Não", "action": "dismiss"},
                  {"label": "Não mostrar de novo", "action": "mute:writing"} ] }
   ```
   - Ações mínimas: `dismiss`, `mute:<categoria>` (salva em `settings.json` e respeita de verdade),
     `tips:<tema>` (mostra dicas em sequência), `pomodoro:start`, `ask` (abre a caixa de pergunta), `remind`.
   - Os botões entram na forma da janela (precisam ser clicáveis) e o balão some depois de um tempo se ninguém clicar.
   - O menu ganha "Reativar todas as dicas silenciadas".
2. **Atalho global** para falar com ele (padrão `Ctrl+Alt+C`, configurável):
   - Linux/Wayland: registre pelo script do KWin (`registerShortcut`) e avise o app pelo D-Bus. Windows: `globalShortcut`.
   - Abre um balão com campo de texto. Hoje a janela é `focusable: false`: resolva o foco no KWin e no Windows
     (janela temporária focável ou outra solução) sem quebrar o "não roubar foco" no resto do tempo.
3. **Chat com IA local (opcional, desligado por padrão)**:
   - Use o **Ollama em `http://127.0.0.1:11434`**. Essa é a única exceção ao bloqueio de rede: libere só
     `127.0.0.1`/`localhost` nessa porta e continue bloqueando todo o resto.
   - O modelo vai em `config/assistant.json`. Meu PC tem uma **Radeon RX 7600 com 8 GB de VRAM** (Ollama com ROCm),
     então o padrão é **`qwen3:4b`** (rápido e cabe com folga), com `qwen3:8b` como opção mais inteligente no mesmo arquivo.
     Mande `"think": false` na requisição: o modo de raciocínio do Qwen3 deixa a resposta lenta demais para um balão.
     Use `keep_alive` curto (ex.: 5 min) para o modelo sair da VRAM quando eu não estiver conversando, e respostas curtas
     (`num_predict` limitado).
   - O prompt de sistema define a persona: Clippy, prestativo e brincalhão, respostas curtas em português do Brasil.
   - Contexto enviado: só o rótulo da atividade atual e o humor (item 3). Título de janela e nome de música
     só se eu ligar a opção "Compartilhar mais contexto com a IA local".
   - Resposta em streaming dentro do balão, com animação de "pensando" enquanto espera, timeout e mensagem
     amigável se o Ollama não estiver rodando. O histórico fica só em memória.
   - Se o chat estiver desligado, a caixa de pergunta entende só comandos locais (lembretes, pomodoro, calculadora; ver item 5).

## 3. Personalidade e memória
1. **Humor**: `feliz`, `curioso`, `entediado`, `sonolento`, `irritado`. Ele muda com interação (cliques, conversa),
   com o tempo ignorado, com a hora do dia e com a atividade, e volta aos poucos para o neutro.
   - O humor muda os **pesos** do sorteio de animações e frases. Configure em `config/personality.json`
     (por humor: tags favorecidas, categorias de frases, multiplicadores).
   - Mostre o humor no viewer e no menu ("Humor: curioso").
2. **Amizade**: um nível que cresce com interação ao longo dos dias e libera frases e reações novas por nível
   (`"minFriendship"` na frase). Grave **só contadores e o nível** em `settings.json`, nunca o que eu fiz.
3. **Cliques em excesso**: 3 cliques em 5 s, ele reclama. 6, ele fica irritado e vai embora no tornado,
   voltando depois de um minuto um pouco emburrado. Configurável.
4. **Calendário**:
   - Feriados nacionais do Brasil, incluindo os móveis (Carnaval, Sexta-feira Santa, Corpus Christi) calculados a partir da Páscoa.
   - Humor de dia da semana (segunda de manhã, sexta à tarde) e uma saudação na primeira vez que ligo o PC no dia.
   - Meu aniversário, opcional, em `settings.json`.
   - Tudo em `config/calendar.json` + `phrases.json`.

## 4. Reagir a mais coisas
Cada detector em um arquivo novo dentro de `src/context-watcher/detectors/`, com equivalente no Windows quando fizer sentido.
Eles disparam **eventos** (não atividades). O `director` aplica o limite de falas e as regras de "não mostrar de novo".
Cada evento pode ser ligado/desligado em `contexts.json` (`"events": {...}`) e mapeia para animação + categoria de frase.

| Evento | Linux (KDE) | Windows |
|---|---|---|
| Notificação recebida | `org.freedesktop.Notifications` via `BecomeMonitor` (só o nome do app, **nunca o conteúdo**) | se não for viável sem ler conteúdo, me explique |
| Download terminou | observar `~/Downloads` (ignorar `.part`, `.crdownload`, `.tmp`) | pasta Downloads |
| Bateria fraca / carregando | UPower (D-Bus) | `GetSystemPowerStatus` no auxiliar |
| Link ou erro copiado | área de transferência (**opcional, desligado por padrão**; o conteúdo nunca é guardado) | idem |
| Captura de tela | pasta de capturas (Spectacle) | pasta Capturas de tela |
| Internet caiu / voltou | NetworkManager (D-Bus) | auxiliar |
| `git commit` no terminal | um comando pequeno `clippy-notify <evento>` que fala com o app por socket/D-Bus, com hooks prontos para bash, zsh e fish no README | idem, com exemplo para PowerShell |

Para "erro copiado": se o chat local estiver ligado, ele oferece "Quer que eu explique esse erro?" (botão no balão).
Sem chat, só comenta.

## 5. Ferramentas úteis
1. **Pomodoro**: 25/5 min por padrão (configurável), com pausa longa a cada 4 ciclos.
   - Durante o foco ele fica na animação de escrever e não fala. Na pausa dorme ou se espreguiça.
   - Avisa as transições no balão (com botões "Começar pausa", "Pular", "Parar").
   - O tempo restante aparece no menu e no tooltip da bandeja.
2. **Lembretes** escritos na caixa de pergunta, em português: "me lembra em 20 min de tirar o bolo",
   "me lembra às 15h da reunião", "amanhã às 9h ligar pro João".
   - Parser local, sem IA. Os lembretes sobrevivem a reiniciar o app; o texto do lembrete é a única coisa de
     conteúdo gravada, e porque eu pedi.
   - Lista e cancelamento pelo menu.
3. **Ferramentas rápidas** (submenu e comandos na caixa):
   - Formatar/validar JSON da área de transferência.
   - Conversor de unidades (comprimento, peso, temperatura, dados).
   - Calculadora com **parser próprio** (sem `eval`).
   - Resultado no balão, com botão "Copiar".

## Requisitos gerais
- Linux e Windows funcionando. Os recursos novos que dependem do compositor ficam no script do KWin (Linux)
  e no auxiliar (Windows), como já é hoje.
- Continua sem rede (exceto o Ollama local, se ligado) e sem gravar nada sobre o meu uso além dos contadores e
  preferências citados. Atualize a seção de privacidade do README.
- CPU parado continua abaixo de 1%. Física, streaming e detectores novos não podem ficar rodando à toa.
  Meça e me mostre os números.
- Tudo configurável em JSON (`personality.json`, `calendar.json`, `assistant.json`, `events` em `contexts.json`),
  com cada recurso podendo ser ligado/desligado pelo menu.
- O viewer (`npm run viewer`) mostra também: humor, amizade, eventos recebidos (sem conteúdo), estado do pomodoro
  e lembretes ativos.
- Testes (`npm test`): humor, amizade, feriados (incluindo os móveis), parser de lembretes, calculadora, física (pouso e quique),
  limites de fala. Teste o app com o KDE simulado (`scripts/dev/fake-kde.js`), estendendo-o para os eventos novos.
- Não crie uma janela de configurações nem suporte a outros personagens: isso fica para depois.
- Versão **1.2.0** (`package.json` e `PKGBUILD`). O `instalar.sh` atualiza tudo e o README explica cada recurso novo.

## Entrega
1. Antes de programar, um plano curto: o que vai em cada arquivo, e o que pode não funcionar no KDE Wayland ou
   no Windows e por quê.
2. O código, os JSONs e o README atualizados em `~/Projetos/clippy-companion`.
3. Um resumo do que foi testado de verdade e do que só pôde ser simulado.
4. Atualize o doc `claude/clippy-companion.md` do Project com as decisões novas.
