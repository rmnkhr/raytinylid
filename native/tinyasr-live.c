/* tinyasr-live: streaming speech recognition helper for the Raycast extension.
 *
 *   tinyasr-live <model.tzf> <silero_vad.onnx> <langs> <threads> <beam> <low_cpu>
 *
 * Reads raw 16 kHz mono float32 little-endian PCM from stdin. For every push that produced events it prints one
 * line: the JSON array of tinyasr events. At EOF it finishes the session, prints the last events and exits.
 * <langs>: comma-separated ISO codes ("en,uk"); each also matches the model's variants ("zh" -> "zh_hans").
 * No match (or empty): all of the model's languages.
 */
#include "tinyasr.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

static uint8_t *read_file(const char *path, size_t *n) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *b = malloc((size_t)len);
    if (!b || fread(b, 1, (size_t)len, f) != (size_t)len) {
        fclose(f);
        free(b);
        return NULL;
    }
    fclose(f);
    *n = (size_t)len;
    return b;
}

static int ieq(const char *a, const char *b, size_t n) {
    for (size_t i = 0; i < n; i++)
        if (tolower((unsigned char)a[i]) != tolower((unsigned char)b[i])) return 0;
    return 1;
}

/* Expands ISO codes to the model's own language codes. */
static void expand_langs(const tinyasr_models *m, const char *req, char *out, size_t cap) {
    out[0] = 0;
    char *copy = strdup(req);
    for (char *tok = strtok(copy, ","); tok; tok = strtok(NULL, ",")) {
        while (*tok == ' ') tok++;
        size_t tl = strlen(tok);
        while (tl && tok[tl - 1] == ' ') tl--;
        if (!tl) continue;
        for (uint32_t i = 0; i < tinyasr_lang_count(m); i++) {
            const char *l = tinyasr_lang(m, i);
            size_t ll = strlen(l);
            int match = ll == tl ? ieq(l, tok, tl) : (ll > tl && (l[tl] == '_' || l[tl] == '-') && ieq(l, tok, tl));
            if (match && strlen(out) + ll + 2 < cap) {
                if (out[0]) strcat(out, ",");
                strcat(out, l);
            }
        }
    }
    free(copy);
}

/* Prints a language event when the session's current language differs from the last one printed. */
static void report_lang(const tinyasr_session *s, char *last, size_t cap) {
    const char *l = tinyasr_session_lang(s);
    if (l && strcmp(l, last) != 0 && strlen(l) < cap) {
        strcpy(last, l);
        printf("[{\"type\":\"language\",\"lang\":\"%s\"}]\n", l);
        fflush(stdout);
    }
}

static void emit(const char *json) {
    if (json && strcmp(json, "[]") != 0) {
        fputs(json, stdout);
        fputc('\n', stdout);
        fflush(stdout);
    }
}

int main(int argc, char **argv) {
    if (argc < 7) {
        fprintf(stderr, "usage: %s model vad langs threads beam low_cpu\n", argv[0]);
        return 2;
    }
    size_t nm = 0, nv = 0;
    uint8_t *model = read_file(argv[1], &nm), *vad = read_file(argv[2], &nv);
    if (!model || !vad) {
        fprintf(stderr, "cannot read model files\n");
        return 2;
    }
    char err[256] = {0};
    tinyasr_models *m = tinyasr_load(model, nm, vad, nv, err, sizeof err);
    free(model);
    free(vad);
    if (!m) {
        fprintf(stderr, "cannot load model: %s\n", err);
        return 3;
    }
    int threads = atoi(argv[4]);
    if (threads > 1) tinyasr_set_threads(m, (uint32_t)threads);

    char langs[256];
    expand_langs(m, argv[3], langs, sizeof langs);
    tinyasr_session *s = tinyasr_session_new(m, langs, NULL, now, (uint32_t)atoi(argv[5]), atoi(argv[6]));
    if (!s) {
        fprintf(stderr, "cannot start session\n");
        return 3;
    }

    enum { PIECE = 1600 }; /* 100 ms */
    uint8_t raw[PIECE * 4 * 4];
    size_t have = 0;
    char last_lang[32] = "";
    for (;;) {
        ssize_t r = read(0, raw + have, sizeof raw - have);
        if (r <= 0) break;
        have += (size_t)r;
        size_t usable = have - have % 4;
        float samples[sizeof raw / 4];
        memcpy(samples, raw, usable);
        for (size_t i = 0; i < usable / 4; i += PIECE) {
            size_t k = usable / 4 - i < PIECE ? usable / 4 - i : PIECE;
            emit(tinyasr_session_push(s, samples + i, k));
            report_lang(s, last_lang, sizeof last_lang);
        }
        memmove(raw, raw + usable, have - usable);
        have -= usable;
    }
    emit(tinyasr_session_finish(s));
    report_lang(s, last_lang, sizeof last_lang);
    tinyasr_session_free(s);
    tinyasr_free(m);
    return 0;
}
