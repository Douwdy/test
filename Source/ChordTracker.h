#pragma once

// VOKO — real-time chord follower (for the AUTO carrier).
// Chroma / pitch-class-profile analysis (Fujishima 1999) on a ~170 ms FFT window,
// tonal-peak picking (rejects drums / noise), tuning-weighted bins, harmonic suppression,
// template matching against the 24 major / minor triads, a bass-note bias for the root
// and hysteresis so the chord doesn't flicker. No added latency to the audio path:
// only the carrier chord lags the music by ~1 analysis hop.

#include <juce_dsp/juce_dsp.h>
#include <array>
#include <atomic>
#include <cmath>
#include <vector>

namespace voko
{

class ChordTracker
{
public:
    /** Chord id: root * 2 + (minor ? 1 : 0), or -1 if none yet. */
    static juce::String chordName (int id)
    {
        static const char* names[] = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };
        if (id < 0) return "--";
        return juce::String (names[id / 2]) + ((id & 1) ? "m" : "");
    }

    void prepare (double sampleRate)
    {
        sr = sampleRate;
        order = juce::jlimit (11, 16, (int) std::ceil (std::log2 (sr * 0.17)));
        size = 1 << order;
        hop = size / 2;
        fft = std::make_unique<juce::dsp::FFT> (order);
        fifo.assign ((size_t) size, 0.0f);
        frame.assign ((size_t) size * 2, 0.0f);
        window.resize ((size_t) size);
        for (int i = 0; i < size; ++i)
            window[(size_t) i] = 0.5f - 0.5f * std::cos (2.0f * juce::MathConstants<float>::pi * (float) i / (float) size);

        binPc.assign ((size_t) size / 2, -1);
        binBass.assign ((size_t) size / 2, 0);
        binWeight.assign ((size_t) size / 2, 0.0f);
        for (int k = 1; k < size / 2; ++k)
        {
            const double f = k * sr / size;
            if (f < 50.0 || f > 2500.0) continue;       // bass .. below the hats
            const double m = 69.0 + 12.0 * std::log2 (f / 440.0);
            const int midi = (int) std::lround (m);
            const double dev = m - midi;                // -0.5 .. 0.5 semitone
            binPc[(size_t) k] = ((midi % 12) + 12) % 12;
            binBass[(size_t) k] = f < 250.0 ? 1 : 0;
            binWeight[(size_t) k] = (float) std::pow (std::cos (juce::MathConstants<double>::pi * dev), 2.0);
        }
        smoothCoef = (float) std::exp (-(hop / sr) / 0.25);
        reset();
    }

    void reset()
    {
        std::fill (fifo.begin(), fifo.end(), 0.0f);
        writePos = 0;
        counter = 0;
        chroma.fill (0.0f);
        bass.fill (0.0f);
        current = candidate = -1;
        candidateFrames = 0;
        chord.store (-1);
    }

    void process (const float* x, int n)
    {
        for (int i = 0; i < n; ++i)
        {
            fifo[(size_t) writePos] = x[i];
            if (++writePos == size) writePos = 0;
            if (++counter >= hop)
            {
                counter = 0;
                analyse();
            }
        }
    }

    int getChord() const noexcept { return chord.load (std::memory_order_relaxed); }

private:
    void analyse()
    {
        for (int i = 0; i < size; ++i)
            frame[(size_t) i] = fifo[(size_t) ((writePos + i) % size)] * window[(size_t) i];
        std::fill (frame.begin() + size, frame.end(), 0.0f);
        fft->performFrequencyOnlyForwardTransform (frame.data(), true);

        // Harmonic suppression: the 5th and 7th harmonics of any note sound a major third and a
        // minor seventh above it (saw basses and pads are full of them) and would turn minor
        // chords into major ones. A peak with a louder peak at 1/5 or 1/7 of its frequency is
        // treated as a harmonic, not a played note.
        auto isHarmonic = [this] (int k, float mag)
        {
            for (int d : { 5, 7 })
            {
                const double centre = (double) k / d;
                const int a = std::max (1, (int) std::floor (centre * 0.98)), z = (int) std::ceil (centre * 1.02);
                for (int j = a; j <= z; ++j)
                    if (frame[(size_t) j] > mag) return true;
            }
            return false;
        };

        // Two registers: the BASS (< 250 Hz) gives the root, the CHORD register (250 Hz - 2.5 kHz)
        // gives the chord quality. Log-compressed magnitudes (Mueller's CLP chroma) so a quiet
        // pad third still counts next to a loud bass.
        float maxMag = 0.0f, total = 0.0f;
        for (int k = 1; k < size / 2 - 1; ++k)
            if (binPc[(size_t) k] >= 0)
            {
                maxMag = std::max (maxMag, frame[(size_t) k]);
                total += frame[(size_t) k] * frame[(size_t) k];
            }

        // Silence / no tonal content: keep the last chord (a pad shouldn't drop out on a break).
        if (total / (float) size < 1.0e-9f || maxMag <= 0.0f) return;

        std::array<float, 12> c {}, b {};
        const float inv = 100.0f / maxMag;
        for (int k = 1; k < size / 2 - 1; ++k)
        {
            const int pc = binPc[(size_t) k];
            if (pc < 0) continue;
            const float mag = frame[(size_t) k];
            // tonal peaks only: drums and noise are broadband and rarely form clean local maxima
            if (! (mag > frame[(size_t) k - 1] && mag >= frame[(size_t) k + 1])) continue;
            float v = std::log1p (mag * inv) * binWeight[(size_t) k];
            if (isHarmonic (k, mag))
                v *= 0.1f;
            if (binBass[(size_t) k]) b[(size_t) pc] += v;
            else                     c[(size_t) pc] += v;
        }

        auto normalise = [] (std::array<float, 12>& a)
        {
            float mx = 0.0f;
            for (auto v : a) mx = std::max (mx, v);
            if (mx > 0.0f) for (auto& v : a) v /= mx;
        };
        normalise (c);
        normalise (b);
        for (int i = 0; i < 12; ++i)
        {
            chroma[(size_t) i] = smoothCoef * chroma[(size_t) i] + (1.0f - smoothCoef) * c[(size_t) i];
            bass[(size_t) i]   = smoothCoef * bass[(size_t) i]   + (1.0f - smoothCoef) * b[(size_t) i];
        }

        int best = -1;
        float bestScore = -1.0e9f, currentScore = -1.0e9f;
        for (int id = 0; id < 24; ++id)
        {
            const float s = score (id);
            if (s > bestScore) { bestScore = s; best = id; }
            if (id == current) currentScore = s;
        }

        if (best == current) { candidateFrames = 0; return; }

        if (best == candidate) ++candidateFrames;
        else { candidate = best; candidateFrames = 1; }

        if (candidateFrames >= 2 && (current < 0 || bestScore > currentScore * 1.05f + 0.01f))
        {
            current = best;
            candidateFrames = 0;
            chord.store (current);
        }
    }

    float score (int id) const
    {
        const int root = id / 2;
        const int third = (id & 1) ? 3 : 4;
        const int notes[3] = { root, (root + third) % 12, (root + 7) % 12 };
        float in = 0.0f, all = 0.0f;
        for (auto v : chroma) all += v;
        for (int n : notes) in += chroma[(size_t) n];
        const float out = all - in;
        return in / 3.0f - 0.5f * out / 9.0f + 0.25f * bass[(size_t) root];
    }

    double sr = 44100.0;
    int order = 13, size = 8192, hop = 4096, writePos = 0, counter = 0;
    std::unique_ptr<juce::dsp::FFT> fft;
    std::vector<float> fifo, frame, window;
    std::vector<int> binPc;
    std::vector<char> binBass;
    std::vector<float> binWeight;
    std::array<float, 12> chroma {}, bass {};
    float smoothCoef = 0.6f;
    int current = -1, candidate = -1, candidateFrames = 0;
    std::atomic<int> chord { -1 };
};

} // namespace voko
