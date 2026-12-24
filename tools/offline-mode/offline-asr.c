// offline-asr <model_dir> <commands.json> <yesno.json>: Jibo's resident local recognizer (Vosk, closed grammars, plus
// the model's whole vocabulary for free questions).
// Started by Be (resident while the recognizer files are installed). Loads the model once, keeps the mic (arecord on
// MediaIn, after echo cancellation) running into a ring buffer, and answers commands on stdin, one per line:
//   listen <commands|yesno> [file.raw|file.wav|mark]   decode with that grammar from the mic (from now, or
//                                                 from the last mark) or from a 16 kHz mono file
//   listen open again            decode the audio the last listen heard once more, with the whole vocabulary (slow: only
//                                for questions the command grammar can't spell; an older build answers this with FAILED)
//   mark                         remember this moment ("Hey Jibo" before a cloud turn), so a turn the cloud fails
//                                can be heard again from the recording
//   cancel                       stop the current listen (prints a result with "annotation":"CANCELED"; ignored when idle)
// stdout, one JSON object per line: {"event":"ready"} | {"event":"sos"} | {"event":"result","annotation":...,"vosk":{...}}
// annotation: "" (speech), "SOS_TIMEOUT" (nothing said), "MAX_SPEECH_TIMEOUT", "CANCELED".
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <time.h>
#include <unistd.h>
#include "vosk_api.h"

#define RATE 16000
#define RING (RATE * 2 * 20)         // 20 s of S16 mono: a cloud turn the local recognizer may have to hear again
#define SOS_TIMEOUT_S 5.0
#define WAKE_TAIL_S 0.45              // words over by then are the end of "Hey Jibo" ("bell"): no command is that quick
#define MAX_SPEECH_S 10.0

static unsigned char ring[RING];
static unsigned char heard[RING];    // what the last listen decoded, for "listen open again"
static size_t heard_len;
static long long written, marked;     // total bytes ever captured; the position at the last mark
static FILE *mic;

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

static void start_mic(void) {
    const char *dev = getenv("OFFLINE_ASR_DEVICE");
    char cmd[256];
    if (dev && strcmp(dev, "none") == 0) return;  // tests: files only
    snprintf(cmd, sizeof cmd, "exec arecord -q -D %s -f S16_LE -r 16000 -c 1 -t raw", dev && *dev ? dev : "MediaIn");
    mic = popen(cmd, "r");
    if (!mic) { perror("arecord"); exit(1); }
}

// Reads what the mic has (non-blocking via poll) into the ring. Returns bytes read, -1 if arecord died.
static int pump_mic(int timeout_ms) {
    if (!mic) { usleep(timeout_ms * 1000); return 0; }
    struct pollfd p = { fileno(mic), POLLIN, 0 };
    if (poll(&p, 1, timeout_ms) <= 0) return 0;
    unsigned char buf[3200];
    ssize_t n = read(fileno(mic), buf, sizeof buf);
    if (n <= 0) return -1;
    for (ssize_t i = 0; i < n; i++) ring[(written + i) % RING] = buf[i];
    written += n;
    return (int)n;
}

static void keep(const void *audio, size_t n) {
    if (n > sizeof heard - heard_len) n = sizeof heard - heard_len;
    memcpy(heard + heard_len, audio, n);
    heard_len += n;
}

static void emit_result(const char *annotation, const char *vosk_json) {
    printf("{\"event\":\"result\",\"annotation\":\"%s\",\"vosk\":", annotation);
    for (const char *c = vosk_json; *c; c++) if (*c != '\n') putchar(*c);
    printf("}\n"); fflush(stdout);
}

static int has_text(const char *json) {  // vosk partial/final: {"partial" : "..."} / {"text" : "..."}
    const char *q = strchr(json, ':');
    if (!q) return 0;
    q = strchr(q, '"');
    return q && q[1] != '"';
}

// Only the end of "Hey Jibo" or a hesitation ("bo", "um", "what"): a pause after it is not the end of the turn.
static int is_filler(const char *json) {
    static const char *const WORDS[] = { "gee", "bo", "um", "uh", "so", "okay", "what", "was", "the", "a", "[unk]" };
    const char *q = strrchr(json, ':');   // "text" is the last key, after the word list
    char text[512], *word, *rest = text;
    int hey = 0, others = 0;
    if (!q || !(q = strchr(q, '"'))) return 1;
    snprintf(text, sizeof text, "%.*s", (int)strcspn(q + 1, "\""), q + 1);
    while ((word = strsep(&rest, " "))) {
        size_t i = 0;
        if (!*word) continue;
        if (strcmp(word, "hey") == 0) { hey = 1; continue; }
        while (i < sizeof WORDS / sizeof *WORDS && strcmp(word, WORDS[i])) i++;
        if (i == sizeof WORDS / sizeof *WORDS) return 0;
        others = 1;
    }
    return !hey || others;   // "hey" alone is a greeting
}

// Vosk's word times count from the first audio a recognizer ever got, across resets.
static double feed(VoskRecognizer *r, const void *audio, size_t n, int *endpoint) {
    static struct { VoskRecognizer *r; long long bytes; } fed[2];   // the two grammars; "open" needs no times
    int i = fed[0].r && fed[0].r != r;
    fed[i].r = r;
    fed[i].bytes += n;
    *endpoint = vosk_recognizer_accept_waveform(r, audio, (int)n);
    return fed[i].bytes / (RATE * 2.0);
}

static double last_word_end(const char *json) {
    double end = 0;
    for (const char *p = json; (p = strstr(p, "\"end\" :")); p += 7) end = atof(p + 7);
    return end;
}

static int stdin_says_cancel(void) {
    struct pollfd p = { 0, POLLIN, 0 };
    if (poll(&p, 1, 0) <= 0) return 0;
    char line[512];
    if (!fgets(line, sizeof line, stdin)) exit(0);  // Be closed the pipe
    return strncmp(line, "cancel", 6) == 0;
}

static void listen_file(VoskRecognizer *r, const char *path) {
    FILE *f = fopen(path, "rb");
    if (!f) { emit_result("FAILED", "{}"); return; }
    unsigned char buf[3200];
    size_t n = fread(buf, 1, 44, f);
    if (!(n == 44 && memcmp(buf, "RIFF", 4) == 0)) fseek(f, 0, SEEK_SET);  // shortcut: plain 44-byte WAV header or raw PCM
    vosk_recognizer_reset(r);
    while ((n = fread(buf, 1, sizeof buf, f)) > 0) { int endpoint; keep(buf, n); feed(r, buf, n, &endpoint); }
    fclose(f);
    const char *res = vosk_recognizer_final_result(r);
    emit_result(has_text(res) ? "" : "SOS_TIMEOUT", res);
}

static void listen_again(VoskRecognizer *r) {
    vosk_recognizer_reset(r);
    for (size_t pos = 0; pos < heard_len; pos += 3200) {
        if (stdin_says_cancel()) { vosk_recognizer_reset(r); emit_result("CANCELED", "{}"); return; }
        size_t n = heard_len - pos < 3200 ? heard_len - pos : 3200;
        vosk_recognizer_accept_waveform(r, (const char *)heard + pos, (int)n);
        if (mic) while (pump_mic(0) > 0) { }  // this can take seconds: the next "Hey Jibo" must not find a stalled mic
    }
    const char *res = vosk_recognizer_final_result(r);
    emit_result(has_text(res) ? "" : "SOS_TIMEOUT", res);
}

// The whole-vocabulary recognizer builds its graph as it hears words: the first question took 11 s on Jibo, later ones 2 s.
// So it hears a recording first, a tenth of a second at a time while nothing else is asked. Returns 0 when done.
static int warm_up(VoskRecognizer *r, FILE **f, const char *path) {
    char buf[3200];
    if (!*f && !(*f = fopen(path, "rb"))) return 0;   // no recording: only a slow first question
    size_t n = fread(buf, 1, sizeof buf, *f);
    if (n > 0) { vosk_recognizer_accept_waveform(r, buf, (int)n); return 1; }
    fclose(*f); *f = NULL;
    vosk_recognizer_reset(r);
    return 0;
}

static void listen_mic(VoskRecognizer *r, long long from) {
    vosk_recognizer_reset(r);
    long long pos = from;   // "Hey Jibo" is detected before its last sound ends, so nothing before it is needed
    if (written - pos > RING) pos = written - RING;
    if (pos < 0) pos = 0;
    double t0 = now(), listened = 0;
    int spoke = 0;
    for (;;) {
        if (stdin_says_cancel()) { vosk_recognizer_reset(r); emit_result("CANCELED", "{}"); return; }
        while (pos < written) {
            unsigned char chunk[3200];
            int n = 0;
            while (pos < written && n < (int)sizeof chunk) chunk[n++] = ring[pos++ % RING];
            keep(chunk, n);
            int endpoint;
            double fed = feed(r, chunk, n, &endpoint);
            listened += n / (RATE * 2.0);
            if (!spoke && listened > WAKE_TAIL_S && !is_filler(vosk_recognizer_partial_result(r))) { spoke = 1; printf("{\"event\":\"sos\"}\n"); fflush(stdout); }
            if (endpoint) {
                const char *res = vosk_recognizer_result(r);
                if (!is_filler(res) && last_word_end(res) - (fed - listened) > WAKE_TAIL_S) { emit_result("", res); return; }
                spoke = 0;
                heard_len = 0;   // nor is it part of a question heard again
            }
        }
        double dt = now() - t0;
        if (!spoke && dt > SOS_TIMEOUT_S) { emit_result("SOS_TIMEOUT", vosk_recognizer_final_result(r)); return; }
        if (dt > MAX_SPEECH_S) {
            const char *res = vosk_recognizer_final_result(r);
            emit_result(!is_filler(res) ? "" : "MAX_SPEECH_TIMEOUT", res);
            return;
        }
        if (pump_mic(100) < 0) { emit_result("FAILED", "{}"); exit(1); }
        if (written - pos > RING) pos = written - RING;  // fell behind by more than the ring: skip ahead
    }
}

static VoskRecognizer *recognizer(VoskModel *m, const char *path) {
    FILE *g = fopen(path, "rb");
    if (!g) { perror(path); exit(1); }
    fseek(g, 0, SEEK_END); long gn = ftell(g); fseek(g, 0, SEEK_SET);
    char *grammar = malloc(gn + 1);
    if (!grammar || fread(grammar, 1, gn, g) != (size_t)gn) { fprintf(stderr, "grammar read failed\n"); exit(1); }
    grammar[gn] = 0; fclose(g);
    VoskRecognizer *r = vosk_recognizer_new_grm(m, RATE, grammar);
    if (!r) { fprintf(stderr, "recognizer failed\n"); exit(1); }
    vosk_recognizer_set_words(r, 1);
    free(grammar);
    return r;
}

int main(int argc, char **argv) {
    if (argc < 4) { fprintf(stderr, "usage: %s model_dir commands.json yesno.json\n", argv[0]); return 2; }
    prctl(PR_SET_PDEATHSIG, SIGTERM);  // exit with the Be renderer that started us
    signal(SIGPIPE, SIG_DFL);
    setvbuf(stdin, NULL, _IONBF, 0);  // fgets must not buffer lines past the one poll() woke us for
    vosk_set_log_level(-1);
    VoskModel *m = vosk_model_new(argv[1]);
    if (!m) { fprintf(stderr, "model load failed\n"); return 1; }
    VoskRecognizer *r = recognizer(m, argv[2]), *yesno = recognizer(m, argv[3]);
    VoskRecognizer *open = vosk_recognizer_new(m, RATE);
    int asked = 1, warming = open != NULL;
    FILE *speech = NULL;
    char warm[512];
    snprintf(warm, sizeof warm, "%s/../warm.raw", argv[1]);
    start_mic();
    printf("{\"event\":\"ready\"}\n"); fflush(stdout);
    char line[512];
    for (;;) {
        struct pollfd p[2] = { { 0, POLLIN, 0 }, { mic ? fileno(mic) : -1, POLLIN, 0 } };
        if (poll(p, 2, warming ? 0 : 1000) < 0 && errno != EINTR) return 1;
        if (p[1].revents) { if (pump_mic(0) < 0) { fprintf(stderr, "arecord stopped\n"); return 1; } }
        if (!p[0].revents) { if (warming) warming = warm_up(open, &speech, warm); continue; }
        if (!fgets(line, sizeof line, stdin)) return 0;  // Be closed the pipe: offline mode is off
        line[strcspn(line, "\r\n")] = 0;
        if (strncmp(line, "listen ", 7) == 0) {
            char *which = line + 7, *file = strchr(which, ' ');
            if (file) *file++ = 0;
            VoskRecognizer *use = strcmp(which, "yesno") == 0 ? yesno : r;
            if (strcmp(which, "open") == 0) {
                // Kept between questions, since the graph it has built so far makes the next ones ~4x faster, but that grows
                // (+60 MB after 20 questions, +190 MB after 600): start afresh now and then.
                if (open) listen_again(open); else emit_result("FAILED", "{}");
                if (open && asked++ % 20 == 0) { vosk_recognizer_free(open); open = vosk_recognizer_new(m, RATE); warming = open != NULL; }
                continue;
            }
            heard_len = 0;
            if (file && strcmp(file, "mark") == 0) listen_mic(use, marked);
            else if (file && *file) listen_file(use, file); else listen_mic(use, written);
        } else if (strcmp(line, "mark") == 0) {
            marked = written;
        }
    }
}
