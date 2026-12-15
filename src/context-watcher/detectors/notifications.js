// Evento "notificação recebida".
// Linux: monitora chamadas org.freedesktop.Notifications.Notify no D-Bus de sessão (BecomeMonitor)
//        e usa SÓ o nome do app (1º argumento). Título e texto da notificação são ignorados.
// Windows: a API de notificações exige app empacotado (MSIX). Em vez de ler notificações, observamos
//        só a data de modificação do banco de notificações do Windows: detecta que "chegou algo",
//        sem ler conteúdo nem nome do app.
'use strict';
const fs = require('fs');
const path = require('path');

module.exports = {
  name: 'notifications',
  provides: ['ev:notification'],
  supported(ctx) { return (process.platform === 'linux' && !!ctx.bus) || process.platform === 'win32'; },
  create(ctx) {
    let mon = null, watcher = null, debounce = null;
    const fire = (app) => { if (ctx.eventEnabled('notification')) ctx.event('notification', { app: app || '' }); };
    return {
      async start() {
        if (process.platform === 'linux') {
          const dbus = require('dbus-next');
          mon = dbus.sessionBus(); // conexão separada: um monitor não pode mais enviar mensagens
          mon.on('error', () => {});
          await mon.call(new dbus.Message({
            destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus.Monitoring',
            member: 'BecomeMonitor', signature: 'asu',
            body: [["type='method_call',interface='org.freedesktop.Notifications',member='Notify'"], 0],
          }));
          mon.on('message', (msg) => {
            if (msg.member !== 'Notify' || msg.interface !== 'org.freedesktop.Notifications') return;
            const app = Array.isArray(msg.body) && typeof msg.body[0] === 'string' ? msg.body[0] : '';
            if (/clippy/i.test(app)) return;
            fire(app.slice(0, 60)); // só o nome do app; msg.body não é guardado
          });
        } else {
          const dir = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Notifications');
          if (!fs.existsSync(dir)) throw new Error('pasta de notificações não encontrada');
          watcher = fs.watch(dir, (ev, file) => {
            if (!file || !/^wpndatabase/i.test(file)) return;
            clearTimeout(debounce);
            debounce = setTimeout(() => fire(''), 1500);
          });
        }
      },
      stop() { try { if (mon) mon.disconnect(); } catch { /* ignore */ } if (watcher) watcher.close(); clearTimeout(debounce); },
      sample() {},
    };
  },
};
