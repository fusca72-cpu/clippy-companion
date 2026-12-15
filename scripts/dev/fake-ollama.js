#!/usr/bin/env node
// Ollama falso em 127.0.0.1:11434 para testar o chat (responde em streaming, palavra por palavra).
'use strict';
const http = require('http');
http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const j = JSON.parse(body || '{}');
    console.log('[fake-ollama] modelo:', j.model, 'think:', j.think, 'keep_alive:', j.keep_alive, 'num_predict:', j.options && j.options.num_predict);
    const q = (j.messages || []).slice(-1)[0].content;
    if (j.tools && /m[uú]sica|abr/i.test(q)) {   // simula a IA pedindo para abrir um programa
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'abrir_programa', arguments: { nome: process.env.FAKE_TOOL_APP || 'Teste Clippy' } } }] }, done: false }) + '\n');
      return res.end(JSON.stringify({ done: true }) + '\n');
    }
    const ans = `Olá! Eu sou o Clippy e você perguntou: "${q.slice(0, 40)}". Posso ajudar com mais alguma coisa?`.split(' ');
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    let i = 0;
    const t = setInterval(() => {
      if (i < ans.length) res.write(JSON.stringify({ message: { role: 'assistant', content: (i ? ' ' : '') + ans[i++] }, done: false }) + '\n');
      else { res.end(JSON.stringify({ done: true }) + '\n'); clearInterval(t); }
    }, 60);
  });
}).listen(11434, '127.0.0.1', () => console.log('[fake-ollama] ouvindo'));
