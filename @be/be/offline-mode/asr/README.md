# Local mode's speech recognizer

What Jibo needs to understand speech without a server. Everything runs on the robot. How it is built and used: `tools/offline-mode/README.md`.

| Files | What | License |
| --- | --- | --- |
| `bin/offline-asr` | 5x1's recognizer, source `tools/offline-mode/offline-asr.c` | as BEam |
| `lib/libvosk.so` | Vosk 0.3.45 by Alpha Cephei, https://github.com/alphacep/vosk-api | Apache 2.0 |
| `model/` | vosk-model-small-en-us-0.15 by Alpha Cephei, https://alphacephei.com/vosk/models; the pauses in `conf/model.conf` are changed | Apache 2.0 |
| `lib/ld-linux-armhf.so.3`, `libc.so.6`, `libm.so.6` | GNU C Library 2.43, unchanged from Ubuntu's `libc6-armhf-cross` 2.43-2ubuntu2cross1, source https://launchpad.net/ubuntu/+source/glibc | LGPL 2.1 or later |
| `lib/libstdc++.so.6`, `libgcc_s.so.1`, `libatomic.so.1` | GCC 16 runtime, unchanged from Ubuntu's 16-20260322-1ubuntu1cross1, source https://launchpad.net/ubuntu/+source/gcc-16 | GPL 3 with the GCC Runtime Library Exception |
| `warm.raw` | a few computer-spoken questions (espeak-ng) heard at start-up | as BEam |

The license texts are in `licenses/`. Jibo's own C library is too old for Vosk, so it runs with the one here.
