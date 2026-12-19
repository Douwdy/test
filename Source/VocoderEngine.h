#pragma once

// VOKO — channel vocoder engine.
//
// Classic analysis/synthesis filter bank (Dudley / Roland VSM-201 style):
//   modulator (voice) -> N log-spaced band-pass filters -> RMS envelope followers
//   carrier   (synth) -> N matching band-pass filters    -> carrier "flattening"
//   output    = sum_i  carrierBand_i / carrierRMS_i * voiceEnv_i
//
// Quality features (see docs/RESEARCH.md):
//   * 4th-order band-pass (two cascaded RBJ biquads) for clean band separation
//   * RMS (power) envelope followers with independent attack / release
//   * per-band carrier whitening (spectral flattening, max +20 dB per band) -> any carrier
//     (dull pad, bright saw, sidechain) gives the same intelligibility, while the carrier's
//     own dynamics (note releases, a stopped sidechain) are preserved
//   * unvoiced / sibilance path (high-passed voice + envelope-driven noise),
//     because a pitched carrier cannot reproduce "s", "t", "f", "ch"
//   * soft downward expander (gate) per band against background noise
//   * formant shift (synthesis bank moved vs. analysis bank)
//   * stereo spread: alternate bands panned left / right

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>

namespace voko
{

struct Biquad
{
    float b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
    float z1 = 0, z2 = 0;

    void setBandpass (double fs, double fc, double q) noexcept
    {
        const double w0 = 2.0 * 3.14159265358979323846 * fc / fs;
        const double cs = std::cos (w0), sn = std::sin (w0);
        const double alpha = sn / (2.0 * q);
        const double a0 = 1.0 + alpha;
        b0 = (float) (alpha / a0);
        b1 = 0.0f;
        b2 = (float) (-alpha / a0);
        a1 = (float) (-2.0 * cs / a0);
        a2 = (float) ((1.0 - alpha) / a0);
    }

    void setHighpass (double fs, double fc, double q) noexcept
    {
        const double w0 = 2.0 * 3.14159265358979323846 * fc / fs;
        const double cs = std::cos (w0), sn = std::sin (w0);
        const double alpha = sn / (2.0 * q);
        const double a0 = 1.0 + alpha;
        b0 = (float) ((1.0 + cs) * 0.5 / a0);
        b1 = (float) (-(1.0 + cs) / a0);
        b2 = b0;
        a1 = (float) (-2.0 * cs / a0);
        a2 = (float) ((1.0 - alpha) / a0);
    }

    inline float process (float x) noexcept
    {
        const float y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        return y;
    }

    void reset() noexcept { z1 = z2 = 0.0f; }
};

/** Two cascaded biquads = 4th-order section. */
struct Biquad4
{
    Biquad s1, s2;
    inline float process (float x) noexcept { return s2.process (s1.process (x)); }
    void reset() noexcept { s1.reset(); s2.reset(); }
};

struct VocoderParams
{
    int   numBands     = 20;    // 8..32
    float formantSemis = 0.0f;  // -12..+12
    float attackMs     = 4.0f;
    float releaseMs    = 60.0f;
    float sibilance    = 0.35f; // 0..1
    float width        = 0.3f;  // 0..1
    float gateDb       = -70.0f; // <= -90 : off
};

class VocoderEngine
{
public:
    static constexpr int kMaxBands = 32;

    void prepare (double sampleRate) noexcept
    {
        sr = sampleRate;
        noiseState = 0x12345678u;
        dirty = true;
        updateCoefficients();
        reset();
    }

    void reset() noexcept
    {
        for (int i = 0; i < kMaxBands; ++i)
        {
            modFilt[i].reset();
            carFiltL[i].reset();
            carFiltR[i].reset();
            modEnv[i] = 0.0f;
            carEnvL[i] = carEnvR[i] = 0.0f;
            bandLevel[(size_t) i].store (0.0f, std::memory_order_relaxed);
        }
        sibHp.reset();
        noiseHp.reset();
        sibEnv = 0.0f;
        noiseEnv = 1.0f / 3.0f;
        carAvg = carRef = 0.0f;
    }

    void setParams (const VocoderParams& p) noexcept
    {
        const int nb = std::clamp (p.numBands, 4, kMaxBands);
        if (nb != params.numBands || std::abs (p.formantSemis - params.formantSemis) > 1.0e-4f)
            dirty = true;
        if (nb != params.numBands)
            needsReset = true;
        params = p;
        params.numBands = nb;
    }

    int getNumBands() const noexcept { return params.numBands; }

    /** Normalised (0..1) level of band i, for the UI. */
    float getBandLevel (int i) const noexcept { return bandLevel[(size_t) std::clamp (i, 0, kMaxBands - 1)].load (std::memory_order_relaxed); }
    float getBandFrequency (int i) const noexcept { return (float) bandFreq[(size_t) std::clamp (i, 0, kMaxBands - 1)]; }

    /** mod: mono voice. carL/carR: carrier. outL/outR: wet output (may NOT alias inputs). */
    void process (const float* mod, const float* carL, const float* carR,
                  float* outL, float* outR, int numSamples) noexcept
    {
        if (needsReset) { reset(); needsReset = false; }
        if (dirty) updateCoefficients();

        const int nb = params.numBands;

        // Envelope coefficients (power domain).
        // Followers run on power (x^2): halve the time so the *amplitude* matches the knob.
        const float att = coef (0.5f * params.attackMs);
        const float rel = coef (0.5f * params.releaseMs);
        const float carAtt = coef (10.0f), carRel = coef (40.0f);
        const float sibAtt = coef (1.0f),  sibRel = coef (35.0f);
        const float noiseCoef = coef (200.0f);

        // Gate: soft downward expander, threshold per band.
        const bool gateOn = params.gateDb > -89.5f;
        const float thr = gateOn ? std::pow (10.0f, params.gateDb / 20.0f) : 0.0f;
        const float thr2 = thr * thr;

        // Stereo spread gains.
        std::array<float, kMaxBands> gL {}, gR {};
        for (int i = 0; i < nb; ++i)
        {
            const float pan = params.width * ((i & 1) ? 1.0f : -1.0f);
            gL[(size_t) i] = std::min (1.0f, 1.0f - pan);
            gR[(size_t) i] = std::min (1.0f, 1.0f + pan);
        }

        const float sib = params.sibilance;
        constexpr float floor2 = 1.0e-10f;          // absolute floor (-100 dB)
        constexpr float relFloor = 0.01f;           // max +20 dB boost of a band vs. the average band
        const float refDecay = coef (1500.0f);      // slow reference of the carrier level
        const float invNb = 1.0f / (float) nb;

        std::array<float, kMaxBands> peak {};

        for (int n = 0; n < numSamples; ++n)
        {
            const float m = mod[n];
            const float cl = carL[n];
            const float cr = carR[n];
            float yl = 0.0f, yr = 0.0f;

            // Carrier dynamics: whitening must flatten the carrier's spectrum, not its envelope,
            // otherwise a fading note / stopped sidechain would be pumped back to full level.
            carRef = std::max (carAvg, refDecay * carRef);
            const float dyn = std::sqrt (carAvg / (carRef + 1.0e-20f));
            const float fl = relFloor * carAvg + floor2;
            float avgAcc = 0.0f;

            for (int i = 0; i < nb; ++i)
            {
                // --- analysis
                const float mb = modFilt[i].process (m);
                const float p = mb * mb;
                float& e = modEnv[i];
                e = p + (p > e ? att : rel) * (e - p);
                float env = std::sqrt (e);
                if (gateOn)
                    env *= e / (e + thr2);

                peak[(size_t) i] = std::max (peak[(size_t) i], env);

                // --- synthesis
                const float bl = carFiltL[i].process (cl);
                const float br = carFiltR[i].process (cr);
                const float pl = bl * bl, pr = br * br;
                carEnvL[i] = pl + (pl > carEnvL[i] ? carAtt : carRel) * (carEnvL[i] - pl);
                carEnvR[i] = pr + (pr > carEnvR[i] ? carAtt : carRel) * (carEnvR[i] - pr);
                avgAcc += carEnvL[i] + carEnvR[i];
                const float g = env * dyn;
                const float nl = g / std::sqrt (carEnvL[i] + fl);
                const float nr = g / std::sqrt (carEnvR[i] + fl);

                // At a note onset the band rises faster than its envelope follower, so the
                // whitening gain overshoots: cap each band at 2x its expected peak amplitude.
                const float cap = 2.0f * g;
                yl += std::clamp (bl * nl, -cap, cap) * gL[(size_t) i];
                yr += std::clamp (br * nr, -cap, cap) * gR[(size_t) i];
            }

            carAvg = 0.5f * invNb * avgAcc;

            // --- unvoiced / sibilance path
            if (sib > 0.0f)
            {
                const float hp = sibHp.process (m);
                const float hp2 = hp * hp;
                sibEnv = hp2 + (hp2 > sibEnv ? sibAtt : sibRel) * (sibEnv - hp2);

                const float wn = nextNoise();
                const float nz = noiseHp.process (wn);
                noiseEnv = nz * nz + noiseCoef * (noiseEnv - nz * nz);
                const float noise = nz * std::sqrt (sibEnv / (noiseEnv + 1.0e-12f));

                const float s = sib * (0.6f * hp + 0.8f * noise);
                yl += s;
                yr += s;
            }

            outL[n] = yl;
            outR[n] = yr;
        }

        // UI meters: map RMS to 0..1 over a 60 dB range.
        for (int i = 0; i < kMaxBands; ++i)
        {
            float v = 0.0f;
            if (i < nb && peak[(size_t) i] > 1.0e-6f)
                v = std::clamp ((20.0f * std::log10 (peak[(size_t) i]) + 60.0f) / 54.0f, 0.0f, 1.0f);
            const float old = bandLevel[(size_t) i].load (std::memory_order_relaxed);
            bandLevel[(size_t) i].store (std::max (v, old * 0.85f), std::memory_order_relaxed);
        }
    }

private:
    float coef (float ms) const noexcept
    {
        return (float) std::exp (-1.0 / (std::max (0.05, (double) ms) * 0.001 * sr));
    }

    float nextNoise() noexcept
    {
        noiseState ^= noiseState << 13;
        noiseState ^= noiseState >> 17;
        noiseState ^= noiseState << 5;
        return (float) (int32_t) noiseState * (1.0f / 2147483648.0f);
    }

    void updateCoefficients() noexcept
    {
        dirty = false;
        const int nb = params.numBands;
        const double lo = 120.0;
        const double hi = std::min (8000.0, 0.42 * sr);
        const double ratio = std::pow (hi / lo, 1.0 / (nb - 1));
        // Bandwidth of one band (octaves) widened because two cascaded sections narrow it.
        const double bwOct = std::log2 (ratio) * 1.45;
        const double r = std::pow (2.0, bwOct);
        const double q = std::clamp (std::sqrt (r) / (r - 1.0), 0.7, 40.0);
        const double shift = std::pow (2.0, params.formantSemis / 12.0);

        for (int i = 0; i < nb; ++i)
        {
            const double f = lo * std::pow (ratio, i);
            bandFreq[(size_t) i] = f;
            modFilt[i].s1.setBandpass (sr, f, q);
            modFilt[i].s2.setBandpass (sr, f, q);

            const double fs = std::clamp (f * shift, 30.0, 0.45 * sr);
            for (auto* bank : { &carFiltL[i], &carFiltR[i] })
            {
                bank->s1.setBandpass (sr, fs, q);
                bank->s2.setBandpass (sr, fs, q);
            }
        }

        const double sibF = std::min (5000.0, 0.4 * sr);
        sibHp.s1.setHighpass (sr, sibF, 0.7071);
        sibHp.s2.setHighpass (sr, sibF, 0.7071);
        noiseHp.setHighpass (sr, std::min (6000.0, 0.4 * sr), 0.7071);
    }

    double sr = 44100.0;
    VocoderParams params;
    bool dirty = true, needsReset = false;

    Biquad4 modFilt[kMaxBands], carFiltL[kMaxBands], carFiltR[kMaxBands];
    float modEnv[kMaxBands] {}, carEnvL[kMaxBands] {}, carEnvR[kMaxBands] {};
    std::array<double, kMaxBands> bandFreq {};
    std::array<std::atomic<float>, kMaxBands> bandLevel {};

    Biquad4 sibHp;
    Biquad noiseHp;
    float sibEnv = 0.0f, noiseEnv = 1.0f / 3.0f;
    float carAvg = 0.0f, carRef = 0.0f;
    uint32_t noiseState = 0x12345678u;
};

} // namespace voko
