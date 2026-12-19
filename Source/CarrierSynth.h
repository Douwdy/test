#pragma once

// VOKO — built-in carrier synth.
// A small polyphonic, band-limited (polyBLEP) oscillator bank so the vocoder works
// out of the box: no second track, no sidechain routing needed.

#include <algorithm>
#include <array>
#include <cmath>

namespace voko
{

class CarrierSynth
{
public:
    enum Wave { Saw = 0, Square = 1, Super = 2 };
    static constexpr int kVoices = 8;

    void prepare (double sampleRate) noexcept
    {
        sr = sampleRate;
        attCoef = (float) std::exp (-1.0 / (0.003 * sr));
        relCoef = (float) std::exp (-1.0 / (0.080 * sr));
        allNotesOff (true);
    }

    void setWave (int w) noexcept { wave = std::clamp (w, 0, 2); }
    void setPitchBend (float semis) noexcept { bend = std::pow (2.0f, semis / 12.0f); }

    void noteOn (int note) noexcept
    {
        Voice* v = nullptr;
        for (auto& vc : voices)                       // retrigger same note
            if (vc.active && vc.note == note) { v = &vc; break; }
        if (v == nullptr)
            for (auto& vc : voices)                   // free voice
                if (! vc.active) { v = &vc; break; }
        if (v == nullptr)                             // steal oldest
        {
            v = &voices[0];
            for (auto& vc : voices)
                if (vc.age < v->age) v = &vc;
        }

        if (! v->active)
        {
            v->p0 = 0.0;
            v->p1 = 0.31;
            v->p2 = 0.67;
            v->env = 0.0f;
        }
        v->active = true;
        v->gate = true;
        v->note = note;
        v->age = ++ageCounter;
        v->freq = 440.0 * std::pow (2.0, (note - 69) / 12.0);
    }

    void noteOff (int note) noexcept
    {
        for (auto& v : voices)
            if (v.active && v.note == note) v.gate = false;
    }

    void allNotesOff (bool hard = false) noexcept
    {
        for (auto& v : voices)
        {
            v.gate = false;
            if (hard) { v.active = false; v.env = 0.0f; }
        }
    }

    bool isPlaying() const noexcept
    {
        for (auto& v : voices)
            if (v.active) return true;
        return false;
    }

    /** Adds into L / R. */
    void render (float* L, float* R, int numSamples) noexcept
    {
        constexpr double detune = 1.0069555500567189; // +12 cents
        for (auto& v : voices)
        {
            if (! v.active) continue;
            const double inc = v.freq * bend / sr;

            for (int n = 0; n < numSamples; ++n)
            {
                const float target = v.gate ? 1.0f : 0.0f;
                v.env = target + (v.gate ? attCoef : relCoef) * (v.env - target);

                float l = 0.0f, r = 0.0f;
                if (wave == Saw)
                {
                    l = r = saw (v.p0, inc);
                }
                else if (wave == Square)
                {
                    l = r = square (v.p0, inc);
                }
                else
                {
                    const float c  = saw (v.p0, inc);
                    const float up = saw (v.p1, inc * detune);
                    const float dn = saw (v.p2, inc / detune);
                    l = 0.6f * (c + 0.8f * dn);
                    r = 0.6f * (c + 0.8f * up);
                    advance (v.p1, inc * detune);
                    advance (v.p2, inc / detune);
                }
                advance (v.p0, inc);

                L[n] += 0.25f * v.env * l;
                R[n] += 0.25f * v.env * r;
            }

            if (! v.gate && v.env < 1.0e-4f)
                v.active = false;
        }
    }

private:
    struct Voice
    {
        bool active = false, gate = false;
        int note = 0;
        unsigned age = 0;
        double freq = 110.0, p0 = 0, p1 = 0, p2 = 0;
        float env = 0.0f;
    };

    static void advance (double& p, double inc) noexcept
    {
        p += inc;
        if (p >= 1.0) p -= 1.0;
    }

    static float polyBlep (double t, double dt) noexcept
    {
        if (t < dt)       { t /= dt;               return (float) (t + t - t * t - 1.0); }
        if (t > 1.0 - dt) { t = (t - 1.0) / dt;    return (float) (t * t + t + t + 1.0); }
        return 0.0f;
    }

    static float saw (double p, double dt) noexcept
    {
        return (float) (2.0 * p - 1.0) - polyBlep (p, dt);
    }

    static float square (double p, double dt) noexcept
    {
        float s = p < 0.5 ? 1.0f : -1.0f;
        s += polyBlep (p, dt);
        double q = p + 0.5;
        if (q >= 1.0) q -= 1.0;
        s -= polyBlep (q, dt);
        return s;
    }

    double sr = 44100.0;
    std::array<Voice, kVoices> voices {};
    unsigned ageCounter = 0;
    int wave = Saw;
    float bend = 1.0f, attCoef = 0.99f, relCoef = 0.999f;
};

} // namespace voko
