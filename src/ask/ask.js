// Caixa de pergunta: abre com o atalho global (Ctrl+Alt+C) ou pelo menu.
(function () {
  'use strict';
  const api = window.clippy;
  const q = document.getElementById('q');
  const history = [];
  let hIdx = -1;
  api.on('ask-init', (m) => {
    q.value = (m && m.prefill) || '';
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  });
  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = q.value.trim();
    if (!t) return;
    history.unshift(t); hIdx = -1;
    api.send('ask-submit', t);
    q.value = '';
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.send('ask-close');
    else if (e.key === 'ArrowUp' && history.length) { hIdx = Math.min(hIdx + 1, history.length - 1); q.value = history[hIdx]; e.preventDefault(); }
    else if (e.key === 'ArrowDown') { hIdx = Math.max(hIdx - 1, -1); q.value = hIdx >= 0 ? history[hIdx] : ''; e.preventDefault(); }
  });
  window.addEventListener('focus', () => q.focus());
})();
