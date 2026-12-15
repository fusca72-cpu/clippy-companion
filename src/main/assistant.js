// Chat com IA local (Ollama). Só aceita endereços locais; histórico só em memória.
'use strict';
const http = require('http');

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function checkUrl(u) {
  const url = new URL(u);
  if (url.protocol !== 'http:' || !LOCAL.has(url.hostname)) throw new Error('o chat só aceita o Ollama local (127.0.0.1 / localhost)');
  return url;
}

class Assistant {
  constructor(cfg, log = console) {
    this.cfg = cfg; this.log = log;
    this.history = [];
    this.busy = false;
    this.reasoning = {}; // modelo -> true (sempre pensa) | false (não pensa) | undefined (ainda não sabemos)
    this.noTools = {};   // modelos que não aceitam ferramentas
  }
  reset() { this.history = []; }

  // Texto que pode aparecer no balão: nunca o "pensamento" do modelo.
  // Modelos de raciocínio (ex.: Qwen3-Thinking) escrevem o pensamento e fecham com </think>
  // (às vezes sem o <think> de abertura, porque o template já o coloca).
  static visible(raw, { final = false, reasoning } = {}) {
    if (raw.includes('</think>')) return raw.slice(raw.lastIndexOf('</think>') + 8).replace(/<\/?think>/g, '').trim();
    if (/^\s*<think>/.test(raw)) return '';
    if (!final && reasoning !== false) return ''; // ainda não sabemos se é pensamento: segura até ter certeza
    return raw.replace(/<\/?think>/g, '').trim();
  }

  // onDelta(textoVisível) durante o streaming; resolve com a resposta final (sem o pensamento)
  async ask(question, opts = {}) {
    const model = this.cfg.model;
    let first;
    try {
      first = await this._ask(question, opts, model, this.reasoning[model]);
    } catch (e) {
      // modelo sem suporte a ferramentas: tenta de novo sem elas (e lembra)
      if (opts.tools && /tool/i.test(e.message) && !this.noTools[model]) {
        this.noTools[model] = true;
        first = await this._ask(question, opts, model, this.reasoning[model]);
      } else throw e;
    }
    const res = await this._afterFirst(first, question, opts, model);
    for (const c of res.toolCalls || []) { try { opts.onToolCall && opts.onToolCall(c.name, c.args || {}); } catch (e) { this.log.warn('[chat] ferramenta:', e.message); } }
    return res.text;
  }

  async _afterFirst(first, question, opts, model) {
    if (first.retry) {
      // provavelmente um modelo de raciocínio cujo pensamento ocupou a resposta toda:
      // repete pedindo para o Ollama separar o pensamento (think:true)
      try {
        return await this._ask(question, opts, model, true);
      } catch (e) {
        if (/think/i.test(e.message)) { this.reasoning[model] = false; return { text: first.fallback || 'Hmm, me perdi. Pergunta de novo?' }; }
        throw e;
      }
    }
    return first;
  }

  _ask(question, { context = '', onDelta, tools, toolsHint = '' } = {}, model, known) {
    const cfg = this.cfg;
    const url = checkUrl(cfg.url);
    const useTools = Array.isArray(tools) && tools.length && !this.noTools[model];
    const sys = cfg.system + (context ? `\n\nContexto atual (não repita literalmente): ${context}` : '') + (useTools && toolsHint ? `\n\n${toolsHint}` : '');
    const turns = this.history.slice(-(cfg.historyTurns || 6) * 2);
    // Para modelos que sempre pensam, think:true faz o Ollama mandar o pensamento num campo separado
    const think = !!cfg.think || known === true;
    const body = JSON.stringify({
      model,
      messages: [{ role: 'system', content: sys }, ...turns, { role: 'user', content: question }],
      stream: true,
      think,
      ...(useTools ? { tools } : {}),
      keep_alive: cfg.keepAlive || '5m',
      options: {
        num_predict: known === true ? (cfg.numPredictThinking || 1500) : (cfg.numPredict || 160),
        temperature: cfg.temperature != null ? cfg.temperature : 0.8,
      },
    });
    this.busy = true;
    return new Promise((resolve, reject) => {
      let raw = '', buf = '', done = false, sawThinking = false, lastShown = '', doneReason = '';
      const toolCalls = [];
      const finish = (err) => {
        if (done) return; done = true; this.busy = false; clearTimeout(to);
        if (err) return reject(err);
        const reasoningSeen = sawThinking || raw.includes('</think>') || /^\s*<think>/.test(raw);
        if (reasoningSeen) this.reasoning[model] = true;
        else if (known === undefined && raw.trim()) this.reasoning[model] = false;
        const text = Assistant.visible(raw, { final: true, reasoning: this.reasoning[model] });
        if (toolCalls.length) {
          // a IA pediu para abrir algo: quem executa (e confirma) é o main
          this.history.push({ role: 'user', content: question }, { role: 'assistant', content: text || `(usei ${toolCalls.map((c) => c.name).join(', ')})` });
          return resolve({ text, toolCalls });
        }
        if (!text && reasoningSeen && !think) return resolve({ retry: true, text: '' });
        // modelo ainda desconhecido, cortado pelo limite de tokens e sem nenhuma tag: pode ser pensamento
        // de um modelo de raciocínio (que não usa <think> de abertura). Não mostra; tenta com think:true.
        if (!think && known === undefined && doneReason === 'length' && !reasoningSeen) {
          this.reasoning[model] = undefined;
          return resolve({ retry: true, text: '', fallback: text });
        }
        const answer = text || (reasoningSeen
          ? 'Pensei tanto que não deu tempo de responder... Esse modelo raciocina demais: experimente o qwen3:4b-instruct (ollama pull qwen3:4b-instruct; depois menu > Conversa > Modelo).'
          : 'Hmm, me perdi. Pergunta de novo?');
        this.history.push({ role: 'user', content: question }, { role: 'assistant', content: answer });
        resolve({ text: answer, toolCalls: [] });
      };
      const req = http.request({
        hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || 11434, path: '/api/chat', method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      }, (res) => {
        if (res.statusCode === 404) { res.resume(); const e = new Error('modelo não encontrado'); e.code = 'MODEL'; return finish(e); }
        if (res.statusCode !== 200) { res.resume(); return finish(new Error(`Ollama respondeu ${res.statusCode}`)); }
        res.setEncoding('utf8');
        res.on('data', (d) => {
          buf += d;
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
            if (!line) continue;
            let j;
            try { j = JSON.parse(line); } catch { continue; }
            if (j.error) return finish(new Error(j.error));
            if (j.message && j.message.thinking) sawThinking = true;           // pensamento separado: ignorado
            if (j.message && Array.isArray(j.message.tool_calls)) {
              for (const tc of j.message.tool_calls) {
                const f = tc.function || {};
                let args = f.arguments || {};
                if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
                if (f.name) toolCalls.push({ name: String(f.name), args });
              }
            }
            if (j.message && j.message.content) {
              raw += j.message.content;
              const vis = Assistant.visible(raw, { reasoning: think ? false : this.reasoning[model] });
              if (vis && vis !== lastShown && onDelta) { lastShown = vis; onDelta(vis); }
            }
            if (j.done) { doneReason = j.done_reason || ''; return finish(); }
          }
        });
        res.on('end', () => finish());
      });
      const to = setTimeout(() => { req.destroy(); finish(Object.assign(new Error('tempo esgotado'), { code: 'TIMEOUT' })); }, cfg.timeoutMs || 60000);
      req.on('error', (e) => finish(e));
      req.end(body);
    });
  }
}

// Ferramentas que a IA pode pedir. Ela só escolhe um NOME; o app procura no menu de aplicativos.
const TOOLS = [
  { type: 'function', function: {
    name: 'abrir_programa',
    description: 'Abre um programa instalado no computador do usuário. Use só quando o usuário pedir para abrir/usar um programa ou quando isso for claramente o que ele quer (ex.: "quero ouvir música" -> um player de música instalado).',
    parameters: { type: 'object', properties: { nome: { type: 'string', description: 'Nome do programa como aparece no menu, ex.: Firefox, Spotify, Konsole, LibreOffice Writer' } }, required: ['nome'] },
  } },
  { type: 'function', function: {
    name: 'abrir_pasta',
    description: 'Abre uma pasta do usuário no gerenciador de arquivos.',
    parameters: { type: 'object', properties: { nome: { type: 'string', enum: ['downloads', 'documentos', 'imagens', 'musicas', 'videos', 'area de trabalho', 'pessoal'] } }, required: ['nome'] },
  } },
];

module.exports = { Assistant, checkUrl, TOOLS };
