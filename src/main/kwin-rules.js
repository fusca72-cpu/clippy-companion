// Regra de janela do KWin para o Clippy (kwinrulesrc), instalada via kwriteconfig6
// e aplicada com `qdbus6 org.kde.KWin /KWin reconfigure`:
// sempre no topo, sem barra de tarefas, sem pager, sem alt-tab, sem borda, em todas as áreas de trabalho.
'use strict';
const { execFile } = require('child_process');

const RULE_ID = '6f1c2b9e-4c1a-4f0e-9c1b-c11bb7c0e001';
const KEYS = [
  ['Description', 'Clippy Companion'],
  ['wmclass', '[Cc]lippy.?[Cc]ompanion'],
  ['wmclasscomplete', 'true'],
  ['wmclassmatch', '3'],       // 3 = expressão regular
  ['above', 'true'], ['aboverule', '2'],               // 2 = forçar
  ['skiptaskbar', 'true'], ['skiptaskbarrule', '2'],
  ['skippager', 'true'], ['skippagerrule', '2'],
  ['skipswitcher', 'true'], ['skipswitcherrule', '2'],
  ['noborder', 'true'], ['noborderrule', '2'],
  ['desktops', ''], ['desktopsrule', '2'],             // lista vazia = todas as áreas de trabalho
];

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5000 }, (err, out, errOut) => (err ? reject(new Error(`${cmd}: ${errOut || err.message}`)) : resolve(out.trim())));
  });
}

async function read(group, key) {
  try { return await run('kreadconfig6', ['--file', 'kwinrulesrc', '--group', group, '--key', key]); } catch { return ''; }
}
const write = (group, key, value) => run('kwriteconfig6', ['--file', 'kwinrulesrc', '--group', group, '--key', key, value]);

async function reconfigure(bus) {
  for (const q of ['qdbus6', 'qdbus']) {
    try { await run(q, ['org.kde.KWin', '/KWin', 'reconfigure']); return q; } catch { /* tenta o próximo */ }
  }
  if (bus) { // sem qdbus6: chama direto pelo D-Bus
    const o = await bus.getProxyObject('org.kde.KWin', '/KWin');
    await o.getInterface('org.kde.KWin').reconfigure();
    return 'dbus-next';
  }
  throw new Error('qdbus6 não encontrado (pacote qt6-tools)');
}

async function isInstalled() {
  const rules = (await read('General', 'rules')).split(',').filter(Boolean);
  return rules.includes(RULE_ID) && (await read(RULE_ID, 'wmclass')) !== '';
}

async function install(bus, log = console) {
  if (await isInstalled()) return false;
  for (const [k, v] of KEYS) await write(RULE_ID, k, v);
  const rules = (await read('General', 'rules')).split(',').filter(Boolean);
  if (!rules.includes(RULE_ID)) rules.push(RULE_ID);
  await write('General', 'rules', rules.join(','));
  await write('General', 'count', String(rules.length));
  const via = await reconfigure(bus);
  log.info(`[kwin-rule] regra instalada em ~/.config/kwinrulesrc (reconfigure via ${via})`);
  return true;
}

async function uninstall(bus) {
  const rules = (await read('General', 'rules')).split(',').filter((r) => r && r !== RULE_ID);
  await write('General', 'rules', rules.join(','));
  await write('General', 'count', String(rules.length));
  try { await run('kwriteconfig6', ['--file', 'kwinrulesrc', '--group', RULE_ID, '--key', 'Description', '--delete']); } catch { /* ignore */ }
  for (const [k] of KEYS) { try { await run('kwriteconfig6', ['--file', 'kwinrulesrc', '--group', RULE_ID, '--key', k, '--delete']); } catch { /* ignore */ } }
  await reconfigure(bus);
}

module.exports = { install, uninstall, isInstalled, RULE_ID, KEYS };
