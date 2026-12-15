CC ?= cc
CFLAGS ?= -O2 -pipe
CFLAGS += -std=c11 -Wall -Wextra -Wformat-security -fstack-protector-strong -D_FORTIFY_SOURCE=2 -fPIE
LDFLAGS += -pie -Wl,-z,relro,-z,now
PREFIX ?= /usr

all: clippy-inputd

clippy-inputd: clippy-inputd.c
	$(CC) $(CFLAGS) $(CPPFLAGS) -o $@ $< $(LDFLAGS)

install: clippy-inputd
	install -Dm755 clippy-inputd $(DESTDIR)$(PREFIX)/bin/clippy-inputd
	install -Dm644 clippy-inputd.service $(DESTDIR)$(PREFIX)/lib/systemd/system/clippy-inputd.service
	install -Dm644 70-clippy-inputd.rules $(DESTDIR)$(PREFIX)/lib/udev/rules.d/70-clippy-inputd.rules
	install -Dm644 clippy-inputd.sysusers $(DESTDIR)$(PREFIX)/lib/sysusers.d/clippy-inputd.conf

clean:
	rm -f clippy-inputd

.PHONY: all install clean
