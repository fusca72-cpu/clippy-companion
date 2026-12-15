/*
 * clippy-inputd — contador de atividade de teclado/mouse para o Clippy Companion.
 *
 * O QUE FAZ
 *   Lê /dev/input/event* (evdev) somente-leitura e CONTA:
 *     - teclas pressionadas (sem saber QUAIS teclas: o código da tecla é descartado
 *       no mesmo instante, nunca é guardado, registrado ou enviado);
 *     - eventos de movimento do mouse e cliques;
 *     - o instante do último input (arredondado para segundos).
 *   Expõe só agregados num socket Unix (padrão /run/clippy/input.sock):
 *     {"version":1,"keys_per_min":N,"mouse_events_per_min":N,"clicks_per_min":N,
 *      "seconds_since_input":N,"devices":N}
 *   Cada conexão recebe uma linha JSON e o socket é fechado.
 *
 * O QUE NÃO FAZ
 *   Não grava nada em disco, não tem rede, não usa EVIOCGRAB (não intercepta nada),
 *   não escreve nos dispositivos, não mantém histórico além de 60 contadores de 1 s.
 *   A granularidade de 1 s impede reconstruir o ritmo entre teclas (timing de senha).
 *
 * Compilar: make   (só libc, sem dependências)
 */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <linux/input.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/inotify.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/timerfd.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>

#define MAX_DEVS 64
#define WINDOW_SECS 60
#define BITS_PER_LONG (sizeof(long) * 8)
#define NLONGS(x) (((x) + BITS_PER_LONG - 1) / BITS_PER_LONG)
#define TEST_BIT(bit, arr) ((arr[(bit) / BITS_PER_LONG] >> ((bit) % BITS_PER_LONG)) & 1UL)

enum { KIND_KEYBOARD = 1, KIND_POINTER = 2 };

struct dev {
    int fd;
    int kind;
    char name[32]; /* "event3": só o nome do nó, para reabrir/fechar */
};

static struct dev devs[MAX_DEVS];
static int ndevs;
static int epfd = -1;

/* contadores por segundo (janela deslizante de 60 s) */
static uint32_t keys[WINDOW_SECS], moves[WINDOW_SECS], clicks[WINDOW_SECS];
static int bucket;
static time_t last_input; /* CLOCK_MONOTONIC, segundos */

static const char *input_dir = "/dev/input";
static const char *sock_path = "/run/clippy/input.sock";
static mode_t sock_mode = 0660;
static int verbose;
static volatile sig_atomic_t stop_flag;

static void logmsg(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
}

static time_t now_mono(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec;
}

/* Descobre se o dispositivo é teclado e/ou apontador. Para arquivos que não são
 * dispositivos (modo de teste), ioctl falha com ENOTTY e contamos tudo. */
static int classify(int fd) {
    unsigned long evbits[NLONGS(EV_MAX + 1)] = {0};
    unsigned long keybits[NLONGS(KEY_MAX + 1)] = {0};
    unsigned long relbits[NLONGS(REL_MAX + 1)] = {0};
    if (ioctl(fd, EVIOCGBIT(0, sizeof(evbits)), evbits) < 0)
        return errno == ENOTTY || errno == EINVAL ? (KIND_KEYBOARD | KIND_POINTER) : 0;
    int kind = 0;
    if (TEST_BIT(EV_KEY, evbits)) {
        ioctl(fd, EVIOCGBIT(EV_KEY, sizeof(keybits)), keybits);
        /* teclado "de verdade": tem letras A..Z */
        if (TEST_BIT(KEY_A, keybits) && TEST_BIT(KEY_Z, keybits) && TEST_BIT(KEY_SPACE, keybits)) kind |= KIND_KEYBOARD;
        if (TEST_BIT(BTN_LEFT, keybits) || TEST_BIT(BTN_TOUCH, keybits)) kind |= KIND_POINTER;
    }
    if (TEST_BIT(EV_REL, evbits)) {
        ioctl(fd, EVIOCGBIT(EV_REL, sizeof(relbits)), relbits);
        if (TEST_BIT(REL_X, relbits) || TEST_BIT(REL_WHEEL, relbits)) kind |= KIND_POINTER;
    }
    return kind;
}

static int find_dev(const char *name) {
    for (int i = 0; i < ndevs; i++)
        if (strcmp(devs[i].name, name) == 0) return i;
    return -1;
}

static void close_dev(int i) {
    if (verbose) logmsg("fechando %s", devs[i].name);
    epoll_ctl(epfd, EPOLL_CTL_DEL, devs[i].fd, NULL);
    close(devs[i].fd);
    devs[i] = devs[--ndevs];
}

static void open_dev(const char *name) {
    if (strncmp(name, "event", 5) != 0 || find_dev(name) >= 0 || ndevs >= MAX_DEVS) return;
    char path[512];
    snprintf(path, sizeof(path), "%s/%s", input_dir, name);
    int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) {
        if (verbose) logmsg("sem acesso a %s: %s", path, strerror(errno));
        return;
    }
    int kind = classify(fd);
    if (!kind) { close(fd); return; }
    struct dev *d = &devs[ndevs];
    d->fd = fd;
    d->kind = kind;
    snprintf(d->name, sizeof(d->name), "%s", name);
    struct epoll_event ev = {.events = EPOLLIN, .data.u64 = 1000 + (uint64_t)fd};
    if (epoll_ctl(epfd, EPOLL_CTL_ADD, fd, &ev) < 0) { close(fd); return; }
    ndevs++;
    if (verbose) logmsg("lendo %s (%s%s)", name, kind & KIND_KEYBOARD ? "teclado " : "", kind & KIND_POINTER ? "apontador" : "");
}

static void scan_dir(void) {
    DIR *d = opendir(input_dir);
    if (!d) { logmsg("não consegui abrir %s: %s", input_dir, strerror(errno)); return; }
    struct dirent *e;
    while ((e = readdir(d))) open_dev(e->d_name);
    closedir(d);
}

/* Lê eventos e só incrementa contadores. O código da tecla (ev.code) é usado
 * apenas para separar "tecla" de "botão do mouse" e descartado em seguida. */
static void read_dev(int fd) {
    struct input_event evs[64];
    for (;;) {
        ssize_t n = read(fd, evs, sizeof(evs));
        if (n < 0) {
            if (errno == EAGAIN || errno == EINTR) return;
            for (int i = 0; i < ndevs; i++)
                if (devs[i].fd == fd) { close_dev(i); break; } /* ENODEV: desconectado */
            return;
        }
        if (n == 0) { /* EOF (só acontece com FIFOs no modo de teste) */
            for (int i = 0; i < ndevs; i++)
                if (devs[i].fd == fd) { close_dev(i); break; }
            return;
        }
        int cnt = (int)(n / (ssize_t)sizeof(struct input_event));
        int any = 0;
        for (int i = 0; i < cnt; i++) {
            const struct input_event *ev = &evs[i];
            if (ev->type == EV_KEY && ev->value == 1) { /* 1 = pressionou; 2 (auto-repeat) é ignorado */
                if (ev->code >= BTN_MOUSE && ev->code <= BTN_TASK) clicks[bucket]++;
                else if (ev->code < BTN_MISC || ev->code >= KEY_OK) keys[bucket]++;
                any = 1;
            } else if (ev->type == EV_REL || (ev->type == EV_ABS && (ev->code == ABS_X || ev->code == ABS_Y))) {
                moves[bucket]++;
                any = 1;
            }
        }
        if (any) last_input = now_mono();
    }
}

static uint32_t sum(const uint32_t *a) {
    uint32_t s = 0;
    for (int i = 0; i < WINDOW_SECS; i++) s += a[i];
    return s;
}

static void serve(int lfd) {
    for (;;) {
        int c = accept4(lfd, NULL, NULL, SOCK_CLOEXEC | SOCK_NONBLOCK);
        if (c < 0) return;
        char buf[256];
        long since = last_input ? (long)(now_mono() - last_input) : -1;
        if (since < 0) since = 999999;
        int len = snprintf(buf, sizeof(buf),
                           "{\"version\":1,\"keys_per_min\":%u,\"mouse_events_per_min\":%u,"
                           "\"clicks_per_min\":%u,\"seconds_since_input\":%ld,\"devices\":%d}\n",
                           sum(keys), sum(moves), sum(clicks), since, ndevs);
        ssize_t w = write(c, buf, (size_t)len);
        (void)w;
        close(c);
    }
}

static int make_socket(void) {
    struct sockaddr_un a = {.sun_family = AF_UNIX};
    if (strlen(sock_path) >= sizeof(a.sun_path)) { logmsg("caminho do socket longo demais"); return -1; }
    strcpy(a.sun_path, sock_path);
    unlink(sock_path);
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0) return -1;
    mode_t old = umask(0177);
    int r = bind(fd, (struct sockaddr *)&a, sizeof(a));
    umask(old);
    if (r < 0) { logmsg("bind(%s): %s", sock_path, strerror(errno)); close(fd); return -1; }
    if (chmod(sock_path, sock_mode) < 0) logmsg("chmod(%s): %s", sock_path, strerror(errno));
    if (listen(fd, 8) < 0) { close(fd); return -1; }
    return fd;
}

static void on_signal(int s) { (void)s; stop_flag = 1; }

static void usage(void) {
    fprintf(stderr,
            "uso: clippy-inputd [-s SOCKET] [-d DIR_INPUT] [-m MODO_OCTAL] [-v]\n"
            "  -s  caminho do socket (padrão /run/clippy/input.sock)\n"
            "  -d  diretório dos dispositivos (padrão /dev/input)\n"
            "  -m  permissões do socket (padrão 0660)\n"
            "  -v  log de dispositivos abertos/fechados (nunca loga teclas)\n");
}

int main(int argc, char **argv) {
    int opt;
    while ((opt = getopt(argc, argv, "s:d:m:vh")) != -1) {
        switch (opt) {
        case 's': sock_path = optarg; break;
        case 'd': input_dir = optarg; break;
        case 'm': sock_mode = (mode_t)strtol(optarg, NULL, 8); break;
        case 'v': verbose = 1; break;
        default: usage(); return opt == 'h' ? 0 : 2;
        }
    }
    if (getenv("CLIPPY_INPUTD_SOCKET")) sock_path = getenv("CLIPPY_INPUTD_SOCKET");

    struct sigaction sa = {.sa_handler = on_signal};
    sigaction(SIGTERM, &sa, NULL);
    sigaction(SIGINT, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);

    epfd = epoll_create1(EPOLL_CLOEXEC);
    int lfd = make_socket();
    if (epfd < 0 || lfd < 0) return 1;

    int ifd = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
    if (ifd >= 0) inotify_add_watch(ifd, input_dir, IN_CREATE | IN_ATTRIB | IN_DELETE);

    int tfd = timerfd_create(CLOCK_MONOTONIC, TFD_NONBLOCK | TFD_CLOEXEC);
    struct itimerspec its = {.it_interval = {1, 0}, .it_value = {1, 0}};
    timerfd_settime(tfd, 0, &its, NULL);

    struct epoll_event ev = {.events = EPOLLIN};
    ev.data.u64 = 1; epoll_ctl(epfd, EPOLL_CTL_ADD, lfd, &ev);
    ev.data.u64 = 2; if (ifd >= 0) epoll_ctl(epfd, EPOLL_CTL_ADD, ifd, &ev);
    ev.data.u64 = 3; epoll_ctl(epfd, EPOLL_CTL_ADD, tfd, &ev);

    scan_dir();
    logmsg("clippy-inputd: %d dispositivo(s), socket %s", ndevs, sock_path);

    while (!stop_flag) {
        struct epoll_event evs[32];
        int n = epoll_wait(epfd, evs, 32, -1);
        if (n < 0) { if (errno == EINTR) continue; break; }
        for (int i = 0; i < n; i++) {
            uint64_t tag = evs[i].data.u64;
            if (tag == 1) serve(lfd);
            else if (tag == 2) {
                char buf[4096] __attribute__((aligned(__alignof__(struct inotify_event))));
                ssize_t len;
                while ((len = read(ifd, buf, sizeof(buf))) > 0) {
                    for (char *p = buf; p < buf + len;) {
                        struct inotify_event *ie = (struct inotify_event *)p;
                        if (ie->len) {
                            if (ie->mask & IN_DELETE) { int k = find_dev(ie->name); if (k >= 0) close_dev(k); }
                            else open_dev(ie->name); /* IN_CREATE, ou IN_ATTRIB quando o udev aplica a ACL */
                        }
                        p += sizeof(struct inotify_event) + ie->len;
                    }
                }
            } else if (tag == 3) {
                uint64_t exp;
                if (read(tfd, &exp, sizeof(exp)) > 0) {
                    while (exp--) {
                        bucket = (bucket + 1) % WINDOW_SECS;
                        keys[bucket] = moves[bucket] = clicks[bucket] = 0;
                    }
                }
            } else read_dev((int)(tag - 1000));
        }
    }
    unlink(sock_path);
    return 0;
}
