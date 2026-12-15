// Preferências do usuário (~/.config/clippy-companion/settings.json).
// Só guarda preferências — nunca títulos, teclas ou músicas.
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  scale: 1, silent: false, contextual: true, clickThrough: 'shape',
  // v1.2
  placement: 'corner',        // corner | perch | roam
  muted: [],                  // categorias de frases silenciadas ("Não mostrar de novo")
  friendship: {},             // só contadores e nível
  assistant: false,           // chat com IA local (Ollama)
  assistantModel: null,       // null = o de config/assistant.json
  shareContext: false,        // mandar título da janela e música para a IA local
  events: {},                 // ligado/desligado por evento (sobrepõe contexts.json)
  reminders: [],              // lembretes pedidos pelo usuário
  birthday: null,             // "MM-DD"
  lastGreetDay: '',
  lastSpecialDay: '',
  shortcut: 'Ctrl+Alt+C',
  // abrir programas
  openApps: true,             // permitir abrir programas/pastas pedindo ao Clippy
  appConfirm: 'firstAI',      // firstAI | alwaysAI | never (comandos digitados nunca pedem confirmação)
  appTrusted: [],             // programas que a IA já pode abrir sem perguntar
  // v1.3
  progress: {},               // estatísticas (só contadores) e conquistas
  streak: {},                 // dias seguidos { last, streak }
  routine: {},                // ligado/desligado por item da rotina (sobrepõe contexts.json)
  routineDone: {},            // último dia em que cada item da rotina falou
  reactions: {},              // ligado/desligado por reação (carinho, cócegas, susto, digitação)
};

function create(dir) {
  const file = path.join(dir, 'settings.json');
  let data = { ...DEFAULTS };
  try { data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* primeira execução */ }
  if (![1, 1.5, 2].includes(data.scale)) data.scale = 1;
  if (process.env.CLIPPY_CLICK_THROUGH) data.clickThrough = process.env.CLIPPY_CLICK_THROUGH;
  return {
    get: (k) => data[k],
    set(k, v) {
      data[k] = v;
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch { /* ignore */ }
    },
    all: () => ({ ...data }),
  };
}

module.exports = { create, DEFAULTS };
