// O que o Clippy entende na caixa de pergunta, sem IA: programas, lembretes, timer, pomodoro, contas,
// conversões, JSON, jogos, piadas, truques e uma conversa simples.
// O que não for comando vai para o chat local (Ollama), se estiver ligado.
'use strict';
const { parseReminder, describe } = require('./reminders');
const tools = require('./tools');
const fun = require('./fun');

// "abre o firefox", "abrir vs code", "inicia o spotify", "abre a pasta downloads"
const OPEN_RX = /^(?:por\s+favor\s+)?(?:abr(?:e|ir|a)|inici(?:a|ar|e)|execut(?:a|ar|e)|lan[cç](?:a|ar|e)|rod(?:a|ar|e)|abre\s+pra\s+mim)\s+(?:pra\s+mim\s+)?(.+?)[.!?]*$/i;

const HELP = [
  'Eu entendo (sem IA):',
  '• programas: "abre o firefox", "abre a pasta downloads"',
  '• lembretes: "me lembra em 20 min de…", "amanhã às 9h…", "lembretes", "timer 5 min"',
  '• foco: "pomodoro", "parar pomodoro"',
  '• contas e conversões: "2+2*3", "10 km em milhas", "formatar json"',
  '• texto copiado: "contar palavras", "maiúsculas", "sem acentos"',
  '• diversão: "piada", "curiosidade", "charada", "cara ou coroa", "rola um d20", "escolhe entre a, b ou c", "pedra, papel, tesoura", "adivinha o número", "bola 8: …?", "canta", "me elogia", "me anima"',
  '• truques: "dança", "faz um truque", "dorme", "voa", "esconde"',
  '• "quanto falta pro natal", "meu aniversário é 15/08", "estatísticas", "conquistas", "como você está?"',
].join('\n');

// truques: nome → animação (ou sequência)
const TRICKS = [
  [/^(danca|dance|dancar|bora\s+dancar|requebra)/, 'dance'],
  [/^(faz\s+(um|uma)\s+(truque|gracinha|magica)|truque|faz\s+alguma\s+coisa|me\s+impressiona)/, 'random'],
  [/^(dorme|dormir|vai\s+dormir|cochila|nana)/, 'sleep'],
  [/^(voa|voar|pedala|bicicleta|anda\s+de\s+bicicleta)/, 'bike'],
  [/^(se\s+esconde|esconde|some\s+um\s+pouco|desaparece)/, 'hide'],
  [/^(vira\s+(um\s+)?atomo|atomo)/, 'atom'],
  [/^(le|ler|lendo|poe\s+os\s+oculos|oculos)/, 'read'],
  [/^(olha\s+(pro|para\s+o)\s+ceu|telescopio|olha\s+longe)/, 'telescope'],
  [/^(pula|pular|salta)/, 'jump'],
  [/^(arte|faz\s+arte|movel)/, 'art'],
];

function createCommandHandler(d) {
  // d = { director, reminders, pomodoro, clipboard, assistantOn(), chat(text), copy(text), play, smalltalk,
  //       bump(ev), setBirthday(mmdd), apps: { enabled(), isFolder(), openByName(nome, source), openFolderByName(nome) } }
  const intents = ((d.smalltalk && d.smalltalk.intents) || []).map((i) => ({ ...i, re: new RegExp(i.rx, 'i') }));
  const P = d.play;

  return async function handle(input) {
    const text = String(input || '').trim();
    if (!text) return;
    const low = text.toLowerCase();
    const n = fun.norm(text).replace(/[!?.]+$/, '').trim();

    // jogo de adivinhar em andamento: número puro é palpite
    if (P && P.guessing) {
      if (/^-?\d+$/.test(n)) { P.guessTry(parseInt(n, 10)); return; }
      if (/^(desisto|desistir|chega|para|parar)$/.test(n)) { P.guessQuit(); return; }
    }

    // ajuda
    if (/^(ajuda|help|\?|comandos|o que voc[eê] (sabe|faz)|o que (da|dá) pra fazer)/.test(low)) {
      d.director.sayText(HELP + '\n' + (d.assistantOn() ? 'O resto eu respondo com a IA local.' : 'Ligue o chat com IA no menu para conversar sobre qualquer coisa.'), { ms: 30000 });
      return;
    }

    // abrir programa ou pasta (comando explícito: sem confirmação)
    const om = text.match(OPEN_RX);
    if (om && d.apps && d.apps.enabled()) {
      const target = om[1].trim();
      if (/^(a\s+|minha\s+)?pasta\b/i.test(target) || d.apps.isFolder(target)) { await d.apps.openFolderByName(target); return; }
      await d.apps.openByName(target, 'user');
      return;
    }

    // pomodoro
    if (/^(parar|encerrar|cancelar)\s+(o\s+)?pomodoro|^pomodoro\s+(parar|stop|off)/.test(low)) { d.pomodoro.stop(); return; }
    if (/^(pomodoro|foco|focar|modo foco)\b/.test(low)) { d.pomodoro.start(); return; }

    // timer / cronômetro: "timer 5 min", "timer de 30 segundos", "cronômetro de 1 hora"
    const tm = n.match(/^(?:timer|temporizador|cronometro|alarme)\s+(?:de\s+)?(\d+(?:[.,]\d+)?|um|uma|dois|duas|tres|cinco|dez|quinze|vinte|trinta)\s*(s|seg|segundos?|m|min|minutos?|h|horas?)$/);
    if (tm && P) {
      const num = /^\d/.test(tm[1]) ? parseFloat(tm[1].replace(',', '.')) : ({ um: 1, uma: 1, dois: 2, duas: 2, tres: 3, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30 })[tm[1]];
      const u = tm[2][0] === 's' ? 1000 : tm[2][0] === 'h' ? 3600000 : 60000;
      const ms = num * u;
      if (ms >= 1000 && ms <= 24 * 3600000) { P.timer(ms, `${tm[1]} ${tm[2]}`); return; }
    }

    // lembretes
    if (/^(lembretes|meus lembretes|listar lembretes)$/.test(low)) {
      const l = d.reminders.list;
      d.director.sayText(l.length ? 'Lembretes:\n' + l.map((r) => `• ${describe(r.at)}: ${r.text}`).join('\n') : 'Nenhum lembrete agendado.');
      return;
    }
    const r = parseReminder(text);
    if (r) {
      const item = d.reminders.add(r);
      d.director.say('reminder_set', { manual: true, vars: { when: describe(item.at), text: item.text } });
      return;
    }
    if (/^(me\s+)?lembr/.test(low)) { d.director.say('reminder_help', { manual: true }); return; }

    // aniversário: "meu aniversário é 15/08", "faço aniversário dia 3 de março"
    const bm = n.match(/(?:meu\s+aniversario\s+(?:e|eh|sera|cai)(?:\s+(?:no\s+)?dia)?|(?:eu\s+)?faco\s+aniversario(?:\s+(?:no\s+)?dia)?|nasci\s+(?:no\s+)?dia)\s+(\d{1,2})(?:\s*[/.-]\s*(\d{1,2})|\s+de\s+(\w+))/);
    if (bm && d.setBirthday) {
      const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
      const day = parseInt(bm[1], 10);
      const month = bm[2] ? parseInt(bm[2], 10) : MONTHS.indexOf(bm[3]) + 1;
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        d.setBirthday(`${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
        d.director.sayText(`Anotado! ${day}/${String(month).padStart(2, '0')}. Nesse dia vai ter festa aqui no canto da tela! 🎂`, { animation: 'congratulate' });
        return;
      }
    }

    // JSON da área de transferência
    if (/^(formatar|validar|format)\s+json$|^json$/.test(low)) {
      const res = tools.formatJson(d.clipboard.read());
      if (res.ok) { d.copy(res.text); d.director.sayText('JSON válido! Copiei a versão formatada para a área de transferência.'); }
      else d.director.sayText(res.error);
      return;
    }

    if (P) {
      // texto copiado
      if (/^(contar|conta|quantas)\s+(as\s+)?(palavras|caracteres|letras)/.test(n)) { P.wordcount(); return; }
      const tr = fun.parseTransform(n);
      if (tr) { P.transform(tr); return; }

      // contagem regressiva
      const cd = fun.parseCountdown(n);
      if (cd) { P.countdown(cd); return; }

      // sorteios e jogos
      if (fun.isCoin(n)) { P.coin(); return; }
      const dice = fun.parseDice(n);
      if (dice) { P.dice(dice); return; }
      const opts = fun.parseChoose(text);
      if (opts) { P.choose(opts); return; }
      const rn = fun.parseRandomNumber(n);
      if (rn) { P.randomNumber(rn); return; }
      const pw = fun.parsePassword(n);
      if (pw) { P.password(pw.len); return; }
      if (/^(pedra[\s,]+papel[\s,]+(e\s+)?tesoura|jokenpo|jo\s*ken\s*po|bora\s+jogar|vamos\s+jogar|quero\s+jogar|jogar|jogo)$/.test(n)) { P.rpsMenu(); return; }
      if (fun.RPS.includes(n)) { P.rps(n); return; }
      const gm = n.match(/^(adivinha(r)?\s+(o\s+|um\s+)?numero|jogo\s+do\s+numero|numero\s+secreto)(?:\s+(?:de|entre)\s+(\d+)\s+(?:a|e|ate)\s+(\d+))?$/);
      if (gm) { const a = gm[4] ? parseInt(gm[4], 10) : 1, b = gm[5] ? parseInt(gm[5], 10) : 100; P.guessStart(Math.min(a, b), Math.max(a, b)); return; }

      // piadas, curiosidades, charadas...
      if (/^((me\s+)?(conta|fala|diz)\s+(uma\s+|outra\s+)?piada|piada|outra\s+piada|me\s+faz\s+rir)/.test(n)) { P.joke(); return; }
      if (/^((me\s+)?(conta|fala|diz)\s+(uma\s+)?(curiosidade|coisa\s+(legal|interessante))|curiosidade|fato\s+(curioso|aleatorio)|me\s+ensina\s+(algo|alguma\s+coisa)|voce\s+sabia)/.test(n)) { P.fact(); return; }
      if (/^((me\s+)?(conta|fala|faz)\s+(uma\s+)?(charada|adivinha)|charada|adivinha$|o\s+que\s+e\s+o\s+que\s+e$)/.test(n)) { P.riddle(); return; }
      if (/^(resposta|qual\s+(e\s+)?a\s+resposta|desisto)$/.test(n)) { P.answer(); return; }
      if (/^(me\s+)?(elogia|elogie|faz\s+um\s+elogio)|^elogio$/.test(n)) { P.compliment(); return; }
      if (/^(me\s+)?(anima|motiva|da\s+(uma\s+)?forca)|^(motivacao|frase\s+motivacional)$/.test(n)) { P.motivation(); return; }
      if (/^(bola\s+(8|oito|magica)|8\s*ball|sera\s+que\s+.+)/.test(n) && /(\?|bola|8\s*ball)/.test(low + n)) { P.eightball(); return; }
      if (/^(canta|cante|cantar|canta\s+(uma\s+)?(musica|cancao)|solta\s+a\s+voz)/.test(n)) { P.sing(); return; }

      // truques
      for (const [rx, name] of TRICKS) if (rx.test(n)) { P.trick(name); return; }

      // sobre ele
      if (/^(estatisticas|estatistica|stats|nossos\s+numeros|nossa\s+amizade)$/.test(n)) { P.stats(); return; }
      if (/^(conquistas|trofeus|minhas\s+conquistas|achievements)$/.test(n)) { P.achievements(); return; }
    }

    // conversão de unidades
    const conv = tools.convert(text);
    if (conv) { d.director.sayText(conv.text, { choices: [{ label: 'Copiar', action: `copy:${tools.fmt(conv.value)}` }, { label: 'Ok', action: 'dismiss' }] }); return; }

    // conta
    const expr = tools.looksLikeMath(text);
    if (expr) {
      try {
        const v = tools.fmt(tools.calc(expr));
        d.director.sayText(`${expr} = ${v}`, { choices: [{ label: 'Copiar', action: `copy:${v}` }, { label: 'Ok', action: 'dismiss' }] });
      } catch (e) { d.director.sayText(`Não consegui calcular: ${e.message}`); }
      return;
    }

    // conversa simples (sem IA). Com a IA ligada, só as intenções marcadas "always".
    const aiOn = d.assistantOn();
    for (const it of intents) {
      if ((aiOn && !it.always) || !it.re.test(n)) continue;
      if (it.mood && d.bump) d.bump(it.mood);
      if (it.special === 'howAreYou' && P) { P.howAreYou(); return; }
      if (it.phrases && d.director.say(it.phrases, { manual: true, animation: it.animation })) return;
    }

    // conversa com IA
    if (aiOn) return d.chat(text);
    d.director.say('chat_off', { manual: true });
  };
}

module.exports = { createCommandHandler, TRICKS };
