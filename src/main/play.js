// Ações de diversão e conversa sem IA, usadas pela caixa de pergunta, pelos botões do balão e pelo menu.
// Nada aqui é gravado além de contadores (via stat()).
'use strict';
const fun = require('./fun');
const { describe } = require('./reminders');

function createPlay(c) {
  // c = { director, stat(name, n), trigger(id), bump(ev), trick(name), clipboard: { read, write },
  //       reminders, birthday(), moodLabel(), friendshipName(), achievements, statsText() }
  const D = c.director;
  let guess = null;
  let lastRiddle = null;

  const api = {
    get guessing() { return !!(guess && guess.active); },

    joke() {
      const e = D.pickEntry('joke'); if (!e) return;
      c.stat('jokes'); c.bump('joke');
      const [setup, punch] = e.text.split('\n');
      if (punch) {
        D.sayText(setup, { animation: 'headScratch', choices: [{ label: 'Não sei, qual?', action: `fun:punch:${encodeURIComponent(punch)}` }, { label: 'Outra', action: 'fun:joke' }] });
      } else D.sayText(e.text, { animation: 'congratulate' });
    },
    punch(text) {
      const r = D.pickEntry('joke_react');
      D.sayText(`${decodeURIComponent(text)}\n\n${r ? r.text : ''}`.trim(), { animation: 'congratulate', choices: [{ label: 'Outra!', action: 'fun:joke' }, { label: 'Chega 😅', action: 'dismiss' }] });
    },
    fact() {
      const e = D.pickEntry('fact'); if (!e) return;
      c.stat('facts');
      D.sayText(`💡 ${e.text}`, { animation: 'explain', choices: [{ label: 'Mais uma', action: 'fun:fact' }, { label: 'Legal!', action: 'dismiss' }] });
    },
    riddle() {
      const e = D.pickEntry('riddle'); if (!e) return;
      c.stat('riddles');
      lastRiddle = e;
      D.sayText(e.text, { animation: 'headScratch', choices: [{ label: 'Ver resposta', action: 'fun:answer' }, { label: 'Outra', action: 'fun:riddle' }] });
    },
    answer() {
      if (!lastRiddle) return;
      D.say('riddle_answer', { manual: true, vars: { answer: lastRiddle.answer }, animation: 'congratulate', choices: [{ label: 'Outra!', action: 'fun:riddle' }, { label: 'Ok', action: 'dismiss' }] });
    },
    compliment() { D.say('compliment', { manual: true, animation: 'congratulate' }); c.bump('pet'); },
    motivation() { D.say('motivation', { manual: true, animation: 'explain' }); },
    eightball() { D.say('eightball', { manual: true, animation: 'atom' }); },
    sing() { D.say('sing', { manual: true, animation: 'headphones' }); },

    coin() { D.say('coin', { manual: true, vars: { side: fun.coin() }, animation: 'alert' }); c.stat('coins'); },
    dice(spec) {
      const r = fun.rollDice(spec);
      c.stat('dice', spec.n);
      const roll = fun.describeRoll(r);
      const crit = spec.n === 1 && spec.sides === 20 && !spec.mod;
      if (crit && r.rolls[0] === 20) { c.trigger('critico'); D.say('dice_crit', { manual: true, vars: { roll }, animation: 'congratulate' }); }
      else if (crit && r.rolls[0] === 1) D.say('dice_fail', { manual: true, vars: { roll }, animation: 'dizzy' });
      else D.say('dice', { manual: true, vars: { roll }, animation: 'atom', choices: [{ label: 'Rolar de novo', action: `fun:dice:${spec.n}d${spec.sides}${spec.mod ? (spec.mod > 0 ? '+' : '') + spec.mod : ''}` }, { label: 'Ok', action: 'dismiss' }] });
    },
    choose(opts) { D.say('choose', { manual: true, vars: { choice: fun.choose(opts) }, animation: 'explain' }); },
    randomNumber({ min, max }) { D.say('randomNumber', { manual: true, vars: { n: fun.rnd(Math.random, min, max) }, animation: 'atom' }); },
    password(len) {
      c.clipboard.write(fun.password(len));
      D.say('password', { manual: true, animation: 'congratulate' });
    },

    rpsMenu() { D.say('rps_menu', { manual: true, animation: 'explain' }); },
    rps(choice) {
      const r = fun.rps(choice);
      if (!r) return api.rpsMenu();
      c.stat('rpsGames');
      const E = fun.RPS_EMOJI;
      const vars = { user: `${E[r.user]} ${r.user}`, me: `${E[r.me]} ${r.me}` };
      if (r.result === 'win') { c.stat('rpsWins'); c.bump('lostGame'); }
      if (r.result === 'lose') c.bump('wonGame');
      D.say(`rps_${r.result}`, { manual: true, vars, animation: r.result === 'lose' ? 'congratulate' : r.result === 'win' ? 'surprised' : 'headScratch',
        choices: [{ label: '✊', action: 'rps:pedra' }, { label: '✋', action: 'rps:papel' }, { label: '✌️', action: 'rps:tesoura' }, { label: 'Chega', action: 'dismiss' }] });
    },

    guessStart(min = 1, max = 100) {
      guess = new fun.GuessGame(min, max);
      D.say('guess_start', { manual: true, vars: { min, max }, animation: 'atom', choices: [{ label: 'Chutar', action: 'ask' }] });
    },
    guessTry(n) {
      if (!guess || !guess.active) return false;
      const r = guess.guess(n);
      if (r.res === 'correct') {
        c.stat('guessWins'); if (r.tries <= 5) c.trigger('adivinhaRapido'); c.bump('lostGame');
        D.say('guess_correct', { manual: true, vars: { n, tries: r.tries }, animation: 'congratulate', choices: [{ label: 'Jogar de novo', action: 'fun:guess' }, { label: 'Ok', action: 'dismiss' }] });
      } else {
        const dir = D.pickEntry(r.res === 'higher' ? 'guess_higher' : 'guess_lower');
        const warm = r.warm ? D.pickEntry('guess_warm') : null;
        D.sayText(`${D.fill(dir.text, { n })}${warm ? ' ' + warm.text : ''}`, { animation: r.res === 'higher' ? 'lookUp' : 'lookDown', ms: 6000, choices: [{ label: 'Chutar de novo', action: 'ask' }, { label: 'Desistir', action: 'fun:guessQuit' }] });
      }
      return true;
    },
    guessQuit() {
      if (!guess || !guess.active) return;
      guess.active = false;
      D.say('guess_quit', { manual: true, vars: { n: guess.secret } });
    },

    countdown(key) {
      const tg = fun.countdownTarget(key, new Date(), c.birthday());
      if (key === 'aniversario' && tg && tg.unknown) { D.sayText('Não sei seu aniversário! Diga, por exemplo: "meu aniversário é 15/08".'); return; }
      const t = fun.describeCountdown(tg);
      D.sayText(t || 'Hmm, não sei contar até isso. Tenta: Natal, Ano Novo, fim de semana, sexta, Carnaval, Páscoa ou seu aniversário.', { animation: t ? 'explain' : 'headScratch' });
    },

    wordcount() {
      const t = c.clipboard.read();
      if (!t || !t.trim()) { D.sayText('A área de transferência está vazia. Copie um texto e peça de novo!'); return; }
      const s = fun.textStats(t);
      D.sayText(`Texto copiado: ${s.words} palavras, ${s.chars} caracteres, ${s.lines} linha${s.lines === 1 ? '' : 's'}. Leitura de uns ${s.readMin} min.`, { animation: 'reading' });
    },
    transform(mode) {
      const t = c.clipboard.read();
      if (!t) { D.sayText('A área de transferência está vazia. Copie um texto primeiro!'); return; }
      const out = fun.transformText(t, mode);
      c.clipboard.write(out);
      const names = { maiusculas: 'MAIÚSCULAS', minusculas: 'minúsculas', titulo: 'Título', semAcentos: 'sem acentos', inverter: 'ao contrário', espacos: 'sem espaços sobrando' };
      D.sayText(`Pronto! O texto copiado agora está ${names[mode] ? 'em ' + names[mode] : 'transformado'}. É só colar.`, { animation: 'congratulate', ms: 5000 });
    },

    timer(ms, label) {
      const item = c.reminders.add({ at: Date.now() + ms, text: `⏰ Tempo esgotado! (${label})` });
      D.sayText(`Timer de ${label} começou! Te aviso ${describe(item.at)}.`, { animation: 'congratulate', ms: 5000 });
    },

    trick(name) {
      c.stat('tricks');
      if (name === 'sleep') D.say('trick_sleep', { manual: true });
      else if (name === 'hide') D.say('trick_hide', { manual: true });
      else D.say('trick', { manual: true });
      setTimeout(() => c.trick(name), 600);
    },

    howAreYou() { D.say('howAreYou', { manual: true, vars: { mood: c.moodLabel(), level: c.friendshipName() } }); },
    stats() { D.sayText(c.statsText(), { animation: 'reading', choices: [{ label: 'Conquistas', action: 'fun:achievements' }, { label: 'Ok', action: 'dismiss' }] }); },
    achievements() {
      const a = c.achievements;
      const l = a.listing();
      const done = l.filter((x) => x.done).map((x) => `🏆 ${x.name}`);
      const next = l.filter((x) => !x.done && x.hint).slice(0, 2).map((x) => `💭 ${x.hint}`);
      D.sayText(`Conquistas: ${a.count} de ${a.total}\n${done.slice(-8).join('\n') || 'Nenhuma ainda!'}${next.length ? '\n\nDicas:\n' + next.join('\n') : ''}`, { animation: 'congratulate', ms: 20000 });
    },
  };
  return api;
}

module.exports = { createPlay };
