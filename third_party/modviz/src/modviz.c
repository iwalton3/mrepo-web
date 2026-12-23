/* The wasm side of the web player: libxmp behind a flat API over one global context
 * (each JS instance plays or inspects one module at a time), plus sample_hash from
 * ../../xmplib.py so samples can be looked up in the canonical-names shards. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "xmp.h"
#include "md5.h"  /* libxmp's */
#include "common.h"  /* libxmp's internals, for the RNG in mv_seed */
#include "rng.h"

#define EXPORT(name) __attribute__((export_name(#name)))

static xmp_context ctx;
static struct xmp_module_info mi;
static struct xmp_frame_info fi;
static int playing;

/* Per channel after mv_play_frame: period, position, sample, instrument, volume, note. */
#define FIELDS 6
static int32_t state[XMP_MAX_CHANNELS * FIELDS];

EXPORT(mv_alloc) void *mv_alloc(size_t n) { return malloc(n); }
EXPORT(mv_free) void mv_free(void *p) { free(p); }

EXPORT(mv_unload) void mv_unload(void)
{
	if (!ctx)
		return;
	if (playing)
		xmp_end_player(ctx);
	xmp_free_context(ctx);  /* releases the module too */
	ctx = NULL;
	playing = 0;
}

/* 0 or a libxmp error code; the module bytes may be freed afterwards. */
EXPORT(mv_load) int mv_load(const void *buf, long len)
{
	int err;

	mv_unload();
	ctx = xmp_create_context();
	if (!ctx)
		return -XMP_ERROR_SYSTEM;
	err = xmp_load_module_from_memory(ctx, buf, len);
	if (err) {
		xmp_free_context(ctx);
		ctx = NULL;
		return err;
	}
	xmp_get_module_info(ctx, &mi);
	return 0;
}

EXPORT(mv_start) int mv_start(int rate)
{
	int err = xmp_start_player(ctx, rate, 0);
	playing = err == 0;
	return err;
}

EXPORT(mv_name) const char *mv_name(void) { return mi.mod->name; }
EXPORT(mv_type) const char *mv_type(void) { return mi.mod->type; }
EXPORT(mv_channels) int mv_channels(void) { return mi.mod->chn; }
EXPORT(mv_samples) int mv_samples(void) { return mi.mod->smp; }
EXPORT(mv_instruments) int mv_instruments(void) { return mi.mod->ins; }
EXPORT(mv_instrument_name) const char *mv_instrument_name(int i) { return mi.mod->xxi[i].name; }
EXPORT(mv_sample_name) const char *mv_sample_name(int i) { return mi.mod->xxs[i].name; }
EXPORT(mv_sample_len) int mv_sample_len(int i) { return mi.mod->xxs[i].data ? mi.mod->xxs[i].len : 0; }
EXPORT(mv_sample_flags) int mv_sample_flags(int i) { return mi.mod->xxs[i].flg; }
EXPORT(mv_sample_lps) int mv_sample_lps(int i) { return mi.mod->xxs[i].lps; }
EXPORT(mv_sample_lpe) int mv_sample_lpe(int i) { return mi.mod->xxs[i].lpe; }

static int frame_at(const struct xmp_sample *s, int k, int ch)
{
	int stereo = s->flg & XMP_SAMPLE_STEREO ? 2 : 1;
	if (s->flg & XMP_SAMPLE_16BIT)
		return ((const int16_t *)s->data)[k * stereo + ch];
	return ((const int8_t *)s->data)[k * stereo + ch] * 256;
}

/* Sample i as mono floats in [-1, 1) (stereo averaged), mv_sample_len(i) of them. */
EXPORT(mv_sample_wave) void mv_sample_wave(int i, float *out)
{
	const struct xmp_sample *s = &mi.mod->xxs[i];
	int k, n = mv_sample_len(i);

	for (k = 0; k < n; k++) {
		float v = frame_at(s, k, 0);
		if (s->flg & XMP_SAMPLE_STEREO)
			v = (v + frame_at(s, k, 1)) / 2;
		out[k] = v / 32768.0f;
	}
}

static void le16(uint8_t *p, unsigned v) { p[0] = v; p[1] = v >> 8; }
static void le32(uint8_t *p, unsigned v) { le16(p, v); le16(p + 2, v >> 16); }

/* xmplib.sample_hash, whose docstring has the why: MikMod's 16-bit mono (left) copy,
 * with the 16 frames after a loop end overwritten, as a 44-byte-header 22500 Hz WAV.
 * Writes 16 raw md5 bytes to out; returns 0, or -1 for an empty sample. */
EXPORT(mv_sample_hash) int mv_sample_hash(int i, uint8_t *out)
{
	const struct xmp_sample *s = &mi.mod->xxs[i];
	int k, t, n = mv_sample_len(i);
	uint8_t *wav;
	int16_t *d;

	if (n <= 0)
		return -1;
	wav = malloc(44 + 2 * (size_t)n);
	if (!wav)
		return -1;
	memcpy(wav, "RIFF", 4);
	le32(wav + 4, 36 + 2 * n);
	memcpy(wav + 8, "WAVEfmt ", 8);
	le32(wav + 16, 16);
	le16(wav + 20, 1);      /* PCM */
	le16(wav + 22, 1);      /* mono */
	le32(wav + 24, 22500);
	le32(wav + 28, 45000);
	le16(wav + 32, 2);
	le16(wav + 34, 16);
	memcpy(wav + 36, "data", 4);
	le32(wav + 40, 2 * n);

	/* wasm32 is little-endian, so the int16s are already WAV byte order. */
	d = (int16_t *)(wav + 44);
	for (k = 0; k < n; k++)
		d[k] = frame_at(s, k, 0);
	if (s->flg & XMP_SAMPLE_LOOP && s->lpe < n) {
		/* In order: a short loop reads its own writes. */
		for (t = 0; t < 16 && s->lpe + t < n; t++) {
			int j = s->flg & XMP_SAMPLE_LOOP_BIDIR ? s->lpe - t - 1 : s->lps + t;
			d[s->lpe + t] = d[j < 0 ? j + n : j];  /* numpy's negative indexing */
		}
	}
	MD5_CTX m;
	MD5Init(&m);
	MD5Update(&m, wav, 44 + 2 * (size_t)n);
	MD5Final(out, &m);
	free(wav);
	return 0;
}

/* Renders one player frame. Returns its length in stereo int16 frames (audio at
 * mv_buffer()), or 0 when the song has ended (looped back or stopped). */
EXPORT(mv_play_frame) int mv_play_frame(void)
{
	int c;

	if (xmp_play_frame(ctx) != 0)
		return 0;
	xmp_get_frame_info(ctx, &fi);
	if (fi.loop_count > 0)
		return 0;
	for (c = 0; c < mi.mod->chn && c < XMP_MAX_CHANNELS; c++) {
		const struct xmp_channel_info *ci = &fi.channel_info[c];
		int32_t *st = &state[c * FIELDS];
		st[0] = ci->period;
		st[1] = ci->position;
		st[2] = ci->sample;
		st[3] = ci->instrument;
		st[4] = ci->volume;
		st[5] = ci->note;
	}
	return fi.buffer_size / 4;
}

/* The song's length from here in stereo int16 frames, as mv_play_frame would render it,
 * without mixing. Load the module again before playing it: a play-through changes more
 * than xmp_start_player resets (invert loop, EFx, rewrites sample data; the RNG moves on). */
extern int libxmp_count_only;
EXPORT(mv_count) double mv_count(void)
{
	double n = 0;
	int len;

	libxmp_count_only = 1;
	while ((len = mv_play_frame()) > 0)
		n += len;
	libxmp_count_only = 0;
	return n;
}

/* libxmp seeds its RNG from the clock when the context is made (mv_load); a fixed seed
 * after loading makes renders repeatable. */
EXPORT(mv_seed) void mv_seed(unsigned seed)
{
	libxmp_set_random(&((struct context_data *)ctx)->rng, seed);
}

EXPORT(mv_buffer) const void *mv_buffer(void) { return fi.buffer; }
EXPORT(mv_state) const int32_t *mv_state(void) { return state; }
EXPORT(mv_time) int mv_time(void) { return fi.time; }
EXPORT(mv_total_time) int mv_total_time(void) { return fi.total_time; }
EXPORT(mv_seek) int mv_seek(int ms) { return xmp_seek_time(ctx, ms); }
EXPORT(mv_set_tempo) int mv_set_tempo(double factor) { return xmp_set_tempo_factor(ctx, factor); }
/* 0..100 (libxmp allows up to 200); scales each voice before the mix, so unlike a gain
 * after it, turning a clipping module down also removes the clipping. */
EXPORT(mv_set_volume) int mv_set_volume(int vol) { return xmp_set_player(ctx, XMP_PLAYER_VOLUME, vol); }
