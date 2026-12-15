// Script do KWin (Plasma 6) carregado pelo Clippy via D-Bus (org.kde.kwin.Scripting).
// Roda DENTRO do KWin e avisa o app (via callDBus) quando:
//  - a janela ativa muda (resourceClass, resourceName, caption, fullScreen, pid)
//  - o título, a tela cheia ou a GEOMETRIA da janela ativa mudam (para o Clippy sentar nela)
//  - o cursor chega perto do Clippy (olhos seguem o cursor mesmo sobre janelas Wayland)
//  - houve movimento do mouse (pulso a cada ~5 s, para estimar ociosidade sem o daemon)
//  - o atalho global de "perguntar ao Clippy" foi apertado
// Também força na janela do Clippy: sempre no topo, sem barra de tarefas/pager/alt-tab,
// em todas as áreas de trabalho; e dá foco à caixa de pergunta quando ela abre.
// Os valores __X__ são preenchidos pelo app antes de carregar o script.

var SVC = "__SERVICE__";
var PATH = "__PATH__";
var IFACE = "__IFACE__";
var NEAR = __NEAR_RADIUS__;          // px lógicos em volta da janela do Clippy
var THROTTLE = __CURSOR_THROTTLE__;  // ms entre eventos de cursor/geometria
var MY_PID = __PID__;                // pid do processo do Clippy (o X11 informa via _NET_WM_PID)
var SHORTCUT = "__SHORTCUT__";       // ex.: Ctrl+Alt+C ("" = não registrar)
var ASK_TITLE = "__ASK_TITLE__";     // título da caixa de pergunta
var CLIPPY_RE = /clippy.?companion/i;

function send(o) {
    try { callDBus(SVC, PATH, IFACE, "Event", JSON.stringify(o)); } catch (e) { }
}

function isMine(w) {
    if (!w) return false;
    if (MY_PID > 0 && w.pid === MY_PID) return true;
    return CLIPPY_RE.test(String(w.resourceClass || "")) || CLIPPY_RE.test(String(w.resourceName || ""));
}
function isAsk(w) { return isMine(w) && String(w.caption || "").indexOf(ASK_TITLE) === 0; }
function isClippy(w) {
    if (!isMine(w) || isAsk(w)) return false;
    var c = String(w.caption || "");
    return c === "Clippy" || c === "" || CLIPPY_RE.test(String(w.resourceClass || ""));
}

function info(w) {
    if (!w) return null;
    return {
        cls: String(w.resourceClass || ""),
        name: String(w.resourceName || ""),
        title: String(w.caption || ""),
        fs: !!w.fullScreen,
        pid: w.pid || 0
    };
}

function geomOf(w) {
    var g = w.frameGeometry;
    var ok = !!w.normalWindow && !w.fullScreen && !w.minimized && !w.desktopWindow && !w.dock && g.width >= 320 && g.height >= 200;
    return { id: String(w.internalId), x: g.x, y: g.y, w: g.width, h: g.height, ok: ok, fs: !!w.fullScreen, max: (w.maximizeMode || 0) === 3 };
}

// ---------- janela do Clippy ----------
var clippy = null;
function enforce(w) {
    try {
        w.keepAbove = true;
        w.skipTaskbar = true;
        w.skipPager = true;
        w.skipSwitcher = true;
        w.onAllDesktops = true;
    } catch (e) { }
}
function clippyGeom() { var g = clippy.frameGeometry; return { x: g.x, y: g.y, w: g.width, h: g.height }; }
function adopt(w) {
    if (isAsk(w)) {
        enforce(w);
        workspace.activeWindow = w;          // caixa de pergunta: ganha foco (passa pela prevenção de roubo de foco)
        return;
    }
    if (!isClippy(w)) return;
    clippy = w;
    enforce(w);
    send({ t: "clippy", g: clippyGeom() });
    on(w, "frameGeometryChanged", function () { if (clippy === w) send({ t: "clippy", g: clippyGeom() }); });
}

// ---------- janela ativa ----------
// conecta um sinal sem quebrar o script se ele não existir nesta versão do KWin
function on(obj, sig, fn) { try { if (obj[sig]) obj[sig].connect(fn); } catch (e) { } }

var hooked = {};
var lastGeomSent = 0, geomPending = false;
function sendGeom(w) {
    var now = Date.now();
    if (now - lastGeomSent < THROTTLE) { geomPending = true; return; }
    lastGeomSent = now; geomPending = false;
    send({ t: "geom", g: geomOf(w) });
}
function hook(w) {
    if (!w) return;
    var id = String(w.internalId);
    if (hooked[id]) return;
    hooked[id] = true;
    on(w, "captionChanged", function () {
        if (workspace.activeWindow === w) send({ t: "active", w: info(w) });
    });
    on(w, "fullScreenChanged", function () {
        if (workspace.activeWindow === w) { send({ t: "active", w: info(w) }); send({ t: "geom", g: geomOf(w) }); }
    });
    on(w, "frameGeometryChanged", function () {
        if (workspace.activeWindow === w) sendGeom(w);
    });
    on(w, "minimizedChanged", function () {
        if (workspace.activeWindow === w) send({ t: "geom", g: geomOf(w) });
    });
    on(w, "interactiveMoveResizeFinished", function () {
        if (workspace.activeWindow === w) send({ t: "geom", g: geomOf(w) }); // posição final, sem limite
    });
}

workspace.windowActivated.connect(function (w) {
    if (!w) { send({ t: "active", w: null }); send({ t: "geom", g: null }); return; }
    if (isMine(w)) return; // o Clippy e a caixa de pergunta nunca são "a atividade"
    hook(w);
    send({ t: "active", w: info(w) });
    send({ t: "geom", g: geomOf(w) });
});

workspace.windowAdded.connect(function (w) { adopt(w); });
workspace.windowRemoved.connect(function (w) {
    var id = String(w.internalId);
    delete hooked[id];
    if (w === clippy) clippy = null;
    if (!isMine(w)) send({ t: "closed", id: id });
});

// ---------- cursor ----------
var lastCursor = 0, lastBeat = 0, wasNear = false, lastSearch = 0;
function findClippy() {
    var ws = workspace.windowList();
    for (var i = 0; i < ws.length; i++) if (isClippy(ws[i])) { adopt(ws[i]); return; }
}
workspace.cursorPosChanged.connect(function () {
    var now = Date.now();
    if (now - lastBeat > 5000) { lastBeat = now; send({ t: "input" }); }
    if (geomPending && workspace.activeWindow && !isMine(workspace.activeWindow)) sendGeom(workspace.activeWindow);
    if (!clippy && now - lastSearch > 2000) { lastSearch = now; findClippy(); }
    if (!clippy) {
        // não achamos a janela do Clippy: manda a posição "crua" e o app calcula com a própria geometria
        if (now - lastCursor < THROTTLE * 2) return;
        lastCursor = now;
        var q = workspace.cursorPos;
        send({ t: "cursor", x: q.x, y: q.y, near: true, g: null });
        return;
    }
    if (now - lastCursor < THROTTLE) return;
    var p = workspace.cursorPos;
    var g = clippy.frameGeometry;
    var dx = Math.max(g.x - p.x, 0, p.x - (g.x + g.width));
    var dy = Math.max(g.y - p.y, 0, p.y - (g.y + g.height));
    var near = (dx * dx + dy * dy) <= NEAR * NEAR;
    if (near || wasNear) {
        lastCursor = now;
        send({ t: "cursor", x: p.x, y: p.y, near: near, g: { x: g.x, y: g.y, w: g.width, h: g.height } });
    }
    wasNear = near;
});

// ---------- atalho global ----------
if (SHORTCUT) {
    try {
        registerShortcut("ClippyCompanionAsk", "Clippy Companion: perguntar ao Clippy", SHORTCUT, function () {
            send({ t: "shortcut", name: "ask" });
        });
    } catch (e) { send({ t: "shortcutError", error: String(e) }); }
}

// ---------- estado inicial ----------
var all = workspace.windowList();
for (var i = 0; i < all.length; i++) adopt(all[i]);
var aw = workspace.activeWindow;
if (aw && !isMine(aw)) { hook(aw); send({ t: "active", w: info(aw) }); send({ t: "geom", g: geomOf(aw) }); }
var sg = workspace.virtualScreenGeometry;
send({ t: "hello", clippyFound: !!clippy, screen: sg ? { x: sg.x, y: sg.y, w: sg.width, h: sg.height } : null });
