#pragma once

// A synthetic "full production" for testing: 120 BPM, Am - F - C - G (one bar each),
// kick / snare / hats / saw bass / pad (+ optional sung melody), mastered to ~-0.3 dBFS.
// Default = instrumental, no voice (the real use case: a finished beat / prod as a WAV).
// The chord ground truth is known, so chord-following accuracy can be measured.

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_dsp/juce_dsp.h>
#include <cmath>

namespace prod
{
    // chord ids as in voko::ChordTracker: root * 2 + minor
    inline const int progressions[3][4] = {
        { 9 * 2 + 1, 5 * 2, 0 * 2, 7 * 2 },        // Am  F  C  G
        { 4 * 2 + 1, 0 * 2, 7 * 2, 2 * 2 },        // Em  C  G  D
        { 2 * 2 + 1, 10 * 2, 5 * 2, 0 * 2 + 0 },   // Dm  A# F  C
    };
    inline const char* progressionNames[3] = { "Am-F-C-G", "Em-C-G-D", "Dm-A#-F-C" };
    inline int progressionIndex = 0;
    constexpr double bpm = 120.0, barSeconds = 4 * 60.0 / bpm;

    inline int chordAt (double t) { return progressions[progressionIndex][(int) std::floor (t / barSeconds) % 4]; }

    inline juce::AudioBuffer<float> make (double sr, double seconds, bool withVoice = false)
    {
        const int n = (int) (sr * seconds);
        juce::AudioBuffer<float> out (2, n);
        out.clear();
        juce::Random rng (1234);
        const double pi2 = juce::MathConstants<double>::twoPi;
        const double beat = 60.0 / bpm;

        using Coef = juce::dsp::IIR::Coefficients<float>;
        juce::dsp::IIR::Filter<float> snBp, hatHp, bassLp, padLpL, padLpR, v1, v2, v3;
        snBp.coefficients   = Coef::makeBandPass (sr, 1800.0, 1.2);
        hatHp.coefficients  = Coef::makeHighPass (sr, 8000.0);
        bassLp.coefficients = Coef::makeLowPass (sr, 500.0);
        padLpL.coefficients = Coef::makeLowPass (sr, 2200.0);
        padLpR.coefficients = Coef::makeLowPass (sr, 2400.0);
        v1.coefficients = Coef::makeBandPass (sr, 650.0, 5.0);
        v2.coefficients = Coef::makeBandPass (sr, 1100.0, 7.0);
        v3.coefficients = Coef::makeBandPass (sr, 2500.0, 9.0);

        double bassPh = 0, padPh[6] {}, vocPh = 0, kickPh = 0;
        auto saw = [] (double p) { return (float) (2.0 * (p - std::floor (p)) - 1.0); };
        auto mtof = [] (double m) { return 440.0 * std::pow (2.0, (m - 69.0) / 12.0); };

        for (int i = 0; i < n; ++i)
        {
            const double t = i / sr;
            const double tb = std::fmod (t, beat);          // time since beat
            const int beatIdx = (int) (t / beat);
            const double t8 = std::fmod (t, beat / 2);      // time since eighth
            const int chord = chordAt (t);
            const int root = chord / 2;
            const int third = (chord & 1) ? 3 : 4;

            // kick on every beat
            const double kf = 45.0 + 90.0 * std::exp (-tb * 30.0);
            kickPh += kf / sr;
            const float kick = 0.9f * (float) (std::sin (pi2 * kickPh) * std::exp (-tb * 9.0));
            // snare on 2 and 4
            float snare = 0.0f;
            if (beatIdx % 2 == 1)
                snare = 0.6f * (float) std::exp (-tb * 22.0) * (snBp.processSample (rng.nextFloat() * 2 - 1) * 2.0f
                                                             + 0.3f * (float) std::sin (pi2 * 185.0 * tb));
            else snBp.processSample (0.0f);
            // hats on eighths
            const float hat = 0.12f * (float) std::exp (-t8 * 60.0) * hatHp.processSample (rng.nextFloat() * 2 - 1);
            // bass: root, octave 2, eighth notes
            bassPh += mtof (36 + root) / sr;
            const float bass = 0.45f * bassLp.processSample (saw (bassPh)) * (float) (1.0 - 0.6 * t8 / (beat / 2));
            // pad: triad, octave 4, slightly detuned saws
            const int padNotes[3] = { 57 + ((root - 9 + 12) % 12), 57 + ((root - 9 + 12) % 12) + third, 57 + ((root - 9 + 12) % 12) + 7 };
            float pl = 0.0f, pr = 0.0f;
            for (int k = 0; k < 3; ++k)
            {
                padPh[k]     += mtof (padNotes[k] + 0.05) / sr;
                padPh[k + 3] += mtof (padNotes[k] - 0.05) / sr;
                pl += saw (padPh[k]);
                pr += saw (padPh[k + 3]);
            }
            pl = 0.07f * padLpL.processSample (pl);
            pr = 0.07f * padLpR.processSample (pr);
            // vocal melody: chord tones, one per beat, octave 4-5, vowel formants + syllable envelope
            const int melody[4] = { 0, third, 7, 12 };
            vocPh += mtof (60 + root + melody[beatIdx % 4]) * (1.0 + 0.004 * std::sin (pi2 * 5.5 * t)) / sr;
            float pulse = 0.0f;
            if (vocPh >= 1.0) { vocPh -= 1.0; pulse = 1.0f; }
            const float vEnv = (float) (std::min (1.0, tb / 0.03) * std::exp (-tb * 2.0));
            const float voc = 0.9f * vEnv * (v1.processSample (pulse) + 0.6f * v2.processSample (pulse) + 0.35f * v3.processSample (pulse));

            const float mono = kick + snare + bass + (withVoice ? voc : 0.0f);
            out.setSample (0, i, mono + hat * 0.8f + pl);
            out.setSample (1, i, mono + hat * 1.2f + pr);
        }

        // "master": bring the peak to -0.3 dBFS, like a finished track
        out.applyGain (0.966f / out.getMagnitude (0, n));
        return out;
    }
}
