# AirPlay receiver

`shairport-sync` is shairport-sync 5.8.2 (classic AirPlay) built for Jibo: 32-bit ARM, glibc 2.21, linked to Jibo's own ALSA and avahi libraries, with mbedTLS 3.6.5, libconfig 1.7.3, popt 1.19 and FFmpeg 7.1.2's ALAC decoder built in. Don't go back to 4.x or to the Hammerton or Apple decoders: 4.3.7 has published pre-authentication bugs any device on the network can reach (RTSP and metadata parsers, GHSA-6g79-wrcj-h8xw, GHSA-vcx6-g5qj-r45c), and both old decoders are deprecated upstream for memory-safety bugs (Hammerton also corrupted the heap mid-song here). `../airplay.js` starts it with `airplay.conf`.

## Changes to shairport-sync

1. At the top of `main()` in `shairport.c`, so the receiver exits with the Be renderer that started it and is never orphaned:

```c
#include <sys/prctl.h>
...
  prctl(PR_SET_PDEATHSIG, SIGTERM);
```

2. In `rtp.c`'s control thread, just before `if (conn->local_to_remote_time_difference) {` in the sync-packet handler. The first sync packet often arrives before the first clock exchange and was dropped, so timing only started with the next sync packet a second later. With `airplay.conf`'s shorter latency, that second of audio was already due and got skipped:

```c
for (int jibo_wait = 0; jibo_wait < 50 && conn->local_to_remote_time_difference == 0; jibo_wait++)
  usleep(10000);
```

3. In `audio_alsa.c`'s device probe, every `snd_pcm_hw_params_set_rate_resample(temporary_alsa_handle, local_alsa_params, 0)` gets `device_type == SND_PCM_TYPE_FILE` as its last argument. Version 5 probes the output with resampling off; `airplay_beat` is a file tee in front of Jibo's MediaOut plug, so 44.1 kHz "failed" and the receiver died at the first song (it plays fine with resampling, as 4.x did).

## Rebuilding

- C compiler: zig 0.17 (`pip install ziglang`) as `zig cc -target arm-linux-gnueabihf.2.21 -mcpu=cortex_a15`, and `zig c++` for linking.
- Link with `-Wl,-z,lazy`. Jibo's glibc 2.21 loader crashes on zig's default BIND_NOW layout as soon as a program uses a libc variable such as `stdout`.
- Build mbedTLS (`make -C library`), libconfig and popt as static libraries, and FFmpeg as `--enable-cross-compile --cc=zcc --arch=arm --target-os=linux --disable-asm --disable-programs --disable-everything --disable-autodetect --disable-network --enable-decoder=alac --disable-avdevice --disable-avfilter --disable-swscale --enable-static --disable-shared` (set `HAVE_SYSCTL 0` in its `config.h`; zig's glibc has no `sys/sysctl.h`), and drop `-latomic` from its `.pc` files. Take the ALSA (1.0.29) and avahi (0.6.31) headers from their source releases, and link against `libasound.so.2`, `libavahi-client.so.3` and `libavahi-common.so.3` copied from a Jibo.
- Configure: `autoreconf -fi`, then `./configure --host=arm-linux-gnueabihf --with-alsa --with-avahi --with-ssl=mbedtls --with-metadata --with-metadata-multicast --with-ffmpeg --without-libdaemon --sysconfdir=/etc` with `LIBS="-lmbedx509 -lmbedcrypto"`, `PKG_CONFIG_LIBDIR` at the static libraries' `.pc` files plus hand-written `alsa.pc` (no `.pc` ships for Jibo's ALSA), and `-L` to the Jibo `.so` copies in `LDFLAGS`. `--with-metadata-multicast` is what sends metadata to `airplay.js`'s UDP socket (127.0.0.1:18702); without it the player never opens. Strip with `arm-linux-gnueabihf-strip`. `-V` must say `5.8.2-FFmpeg-mbedTLS-Avahi-ALSA-metadata`.

## Licences

- shairport-sync: MIT.
- FFmpeg (libavcodec, libavutil, libavformat, libswresample): LGPL 2.1, linked statically; the steps above rebuild it from the unmodified FFmpeg 7.1.2 source.
- mbedTLS: Apache 2.0.
- popt: MIT.
- libconfig: LGPL 2.1. It is linked statically, and the steps above rebuild the binary from the unmodified libconfig 1.7.3 source.
