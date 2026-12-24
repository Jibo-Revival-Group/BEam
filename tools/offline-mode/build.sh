#!/bin/sh
# Builds offline-asr for Jibo (armv7, run through the bundled Ubuntu glibc loader) and for this host (tests).
# Needs arm-linux-gnueabihf-gcc and the Vosk 0.3.45 release zips unpacked (VOSK_ARM / VOSK_X86 point at them).
set -e
cd "$(dirname "$0")"
ARM=${VOSK_ARM:?unpack https://github.com/alphacep/vosk-api/releases/download/v0.3.45/vosk-linux-armv7l-0.3.45.zip and point VOSK_ARM at it}
X86=${VOSK_X86:?unpack vosk-linux-x86_64-0.3.45.zip (same release) and point VOSK_X86 at it}
mkdir -p build
arm-linux-gnueabihf-gcc -O2 -Wall -mcpu=cortex-a15 -mfpu=neon-vfpv4 -mfloat-abi=hard -I"$ARM" offline-asr.c \
    -L"$ARM" -lvosk -o build/offline-asr
gcc -O2 -Wall -I"$X86" offline-asr.c -L"$X86" -lvosk -Wl,-rpath="$X86" -o build/offline-asr-host
file build/offline-asr
