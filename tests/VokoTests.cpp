// Offline test runner for VOKO: DSP sanity, spectral tracking, CPU benchmark and
// optional UI snapshot (`VokoTests --snapshot out.png`).

#include <juce_audio_utils/juce_audio_utils.h>
#include <juce_dsp/juce_dsp.h>
#include "../Source/PluginProcessor.h"
#include "../Source/PluginEditor.h"
#include "SyntheticProd.h"
#include <chrono>
#include <cstdio>

namespace
{
    int failures = 0;

    void check (bool ok, const juce::String& what)
    {
        std::printf ("[%s] %s\n", ok ? " OK " : "FAIL", what.toRawUTF8());
        if (! ok) ++failures;
    }

    void setParam (VokoProcessor& p, const char* id, float value)
    {
        auto* param = p.apvts.getParameter (id);
        param->setValueNotifyingHost (param->convertTo0to1 (value));
    }

    /** Synthetic "voice": glottal pulse train through vowel formants, syllable AM, plus sibilant bursts. */
    juce::AudioBuffer<float> makeVoice (double sr, double seconds)
    {
        const int n = (int) (sr * seconds);
        juce::AudioBuffer<float> b (1, n);
        auto* d = b.getWritePointer (0);
        juce::dsp::IIR::Filter<float> f1, f2, f3, hp;
        f1.coefficients = juce::dsp::IIR::Coefficients<float>::makeBandPass (sr, 700.0, 6.0);
        f2.coefficients = juce::dsp::IIR::Coefficients<float>::makeBandPass (sr, 1220.0, 8.0);
        f3.coefficients = juce::dsp::IIR::Coefficients<float>::makeBandPass (sr, 2600.0, 10.0);
        hp.coefficients = juce::dsp::IIR::Coefficients<float>::makeHighPass (sr, 4500.0);
        juce::Random rng (42);
        double phase = 0.0;
        for (int i = 0; i < n; ++i)
        {
            const double t = i / sr;
            phase += 120.0 / sr;
            float pulse = 0.0f;
            if (phase >= 1.0) { phase -= 1.0; pulse = 1.0f; }
            const float voiced = f1.processSample (pulse) + 0.7f * f2.processSample (pulse) + 0.4f * f3.processSample (pulse);
            const float syll = (float) std::pow (std::max (0.0, std::sin (2.0 * juce::MathConstants<double>::pi * 3.0 * t)), 2.0);
            const bool sibilant = std::fmod (t, 1.0) > 0.85;
            const float s = hp.processSample (rng.nextFloat() * 2.0f - 1.0f) * (sibilant ? 0.3f : 0.0f);
            d[i] = 2.0f * voiced * syll * (sibilant ? 0.0f : 1.0f) + s;
        }
        b.applyGain (0.5f / std::max (1.0e-6f, b.getMagnitude (0, n)));
        return b;
    }

    struct Result { float rms = 0, peak = 0; bool finite = true; juce::AudioBuffer<float> out; };

    Result run (VokoProcessor& p, const juce::AudioBuffer<float>& voice, const juce::AudioBuffer<float>* side,
                bool sendNote, int block = 480, int noteOffAt = -1)
    {
        const int n = voice.getNumSamples();
        Result r;
        r.out.setSize (2, n);
        juce::AudioBuffer<float> io (4, block);
        bool noteSent = false;
        for (int pos = 0; pos < n; pos += block)
        {
            const int len = std::min (block, n - pos);
            io.setSize (4, len, false, false, true);
            io.clear();
            io.copyFrom (0, 0, voice, 0, pos, len);
            io.copyFrom (1, 0, voice, 0, pos, len);
            if (side)
            {
                io.copyFrom (2, 0, *side, 0, pos, len);
                io.copyFrom (3, 0, *side, 0, pos, len);
            }
            juce::MidiBuffer midi;
            if (sendNote && ! noteSent) { midi.addEvent (juce::MidiMessage::noteOn (1, 48, 0.8f), 10); noteSent = true; }
            if (noteOffAt >= pos && noteOffAt < pos + len) midi.addEvent (juce::MidiMessage::noteOff (1, 48), noteOffAt - pos);
            p.processBlock (io, midi);
            r.out.copyFrom (0, pos, io, 0, 0, len);
            r.out.copyFrom (1, pos, io, 1, 0, len);
        }
        double sum = 0;
        for (int c = 0; c < 2; ++c)
        {
            auto* d = r.out.getReadPointer (c);
            for (int i = 0; i < n; ++i)
            {
                if (! std::isfinite (d[i])) r.finite = false;
                sum += d[i] * d[i];
                r.peak = std::max (r.peak, std::abs (d[i]));
            }
        }
        r.rms = (float) std::sqrt (sum / (2.0 * n));
        return r;
    }

    float db (float x) { return juce::Decibels::gainToDecibels (x, -150.0f); }

    /** Energy of `x` in a band, via a simple 4th-order band-pass. */
    float bandRms (const juce::AudioBuffer<float>& b, double sr, double f, int start)
    {
        juce::dsp::IIR::Filter<float> a, c;
        a.coefficients = c.coefficients = juce::dsp::IIR::Coefficients<float>::makeBandPass (sr, f, 4.0);
        double s = 0;
        auto* d = b.getReadPointer (0);
        for (int i = 0; i < b.getNumSamples(); ++i)
        {
            const float y = c.processSample (a.processSample (d[i]));
            if (i >= start) s += y * y;
        }
        return (float) std::sqrt (s / std::max (1, b.getNumSamples() - start));
    }

    void writeWav (const juce::AudioBuffer<float>& b, double sr, const juce::File& f)
    {
        f.deleteFile();
        juce::WavAudioFormat fmt;
        if (auto* os = f.createOutputStream().release())
            if (auto w = std::unique_ptr<juce::AudioFormatWriter> (fmt.createWriterFor (os, sr, (unsigned) b.getNumChannels(), 24, {}, 0)))
                w->writeFromAudioSampleBuffer (b, 0, b.getNumSamples());
    }
}

int main (int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI gui;
    const double sr = 48000.0;

    juce::String snapshotPath, wavDir;
    for (int i = 1; i + 1 < argc; ++i)
    {
        if (juce::String (argv[i]) == "--snapshot") snapshotPath = argv[i + 1];
        if (juce::String (argv[i]) == "--wav")      wavDir = argv[i + 1];
    }

    // Utility: write a synthetic instrumental prod as a 16-bit WAV, like a DAW export.
    //   VokoTests --make-prod out.wav <seconds> <rate>
    if (argc >= 5 && juce::String (argv[1]) == "--make-prod")
    {
        const double rate = juce::String (argv[4]).getDoubleValue();
        if (argc >= 6) prod::progressionIndex = juce::String (argv[5]).getIntValue();
        auto mix = prod::make (rate, juce::String (argv[3]).getDoubleValue());
        juce::File f = juce::File::getCurrentWorkingDirectory().getChildFile (argv[2]);
        f.deleteFile();
        juce::WavAudioFormat fmt;
        if (auto* os = f.createOutputStream().release())
            if (auto w = std::unique_ptr<juce::AudioFormatWriter> (fmt.createWriterFor (os, rate, 2, 16, {}, 0)))
                w->writeFromAudioSampleBuffer (mix, 0, mix.getNumSamples());
        return 0;
    }

    auto voice = makeVoice (sr, 3.0);

    // 1. MIDI synth carrier
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        auto r = run (p, voice, nullptr, true);
        check (r.finite, "MIDI mode: output is finite");
        check (db (r.rms) > -40.0f && db (r.rms) < 0.0f, "MIDI mode: sensible level (" + juce::String (db (r.rms), 1) + " dBFS RMS)");
        check (r.peak <= 1.0f, "MIDI mode: peak <= 0 dBFS (" + juce::String (db (r.peak), 1) + " dB)");
        if (wavDir.isNotEmpty())
        {
            writeWav (voice, sr, juce::File (wavDir).getChildFile ("voice_in.wav"));
            writeWav (r.out, sr, juce::File (wavDir).getChildFile ("voko_midi_classic.wav"));
        }
    }

    // 1b. Carrier dynamics are preserved: after note-off the output must die away
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        setParam (p, ParamIDs::sibilance, 0.0f);
        juce::AudioBuffer<float> steady (1, (int) sr * 2);
        for (int i = 0; i < steady.getNumSamples(); ++i)
            steady.setSample (0, i, 0.2f * (float) std::sin (2.0 * juce::MathConstants<double>::pi * 700.0 * i / sr));
        auto r = run (p, steady, nullptr, true, 480, (int) sr);
        auto rms = [&] (int a, int b)
        {
            double s = 0; for (int i = a; i < b; ++i) s += r.out.getSample (0, i) * r.out.getSample (0, i);
            return (float) std::sqrt (s / (b - a));
        };
        const float held = rms ((int) (sr * 0.5), (int) (sr * 0.95));
        const float tail = rms ((int) (sr * 1.5), (int) (sr * 1.9));
        check (db (held) - db (tail) > 40.0f, "Note release decays (held " + juce::String (db (held), 1)
               + " dB -> tail " + juce::String (db (tail), 1) + " dB)");
    }

    // 2. Every preset / band count stays stable
    {
        for (int prog = 0; prog < 8; ++prog)
        {
            VokoProcessor p;
            p.prepareToPlay (sr, 480);
            p.setCurrentProgram (prog);
            setParam (p, ParamIDs::carrier, 2.0f); // drone
            auto r = run (p, voice, nullptr, false, 333);
            check (r.finite && r.peak <= 1.0f && db (r.rms) > -45.0f,
                   "Preset " + p.getProgramName (prog) + " (drone): ok, " + juce::String (db (r.rms), 1) + " dBFS");
            if (wavDir.isNotEmpty())
                writeWav (r.out, sr, juce::File (wavDir).getChildFile ("voko_drone_" + p.getProgramName (prog).replace (" ", "_").toLowerCase() + ".wav"));
        }
    }

    // 3. Silence in -> (near) silence out, even with a carrier playing
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        setParam (p, ParamIDs::carrier, 2.0f);
        juce::AudioBuffer<float> silence (1, (int) sr);
        silence.clear();
        auto r = run (p, silence, nullptr, false);
        check (db (r.peak) < -80.0f, "Silent voice -> silent output (" + juce::String (db (r.peak), 1) + " dB)");
    }

    // 4. Spectral tracking: a 1 kHz sine voice must put energy near 1 kHz, not at 250 Hz / 4 kHz
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        setParam (p, ParamIDs::carrier, 2.0f);
        setParam (p, ParamIDs::sibilance, 0.0f);
        setParam (p, ParamIDs::width, 0.0f);
        setParam (p, ParamIDs::bands, 5.0f); // 32
        juce::AudioBuffer<float> sine (1, (int) sr * 2);
        for (int i = 0; i < sine.getNumSamples(); ++i)
            sine.setSample (0, i, 0.3f * (float) std::sin (2.0 * juce::MathConstants<double>::pi * 1000.0 * i / sr));
        auto r = run (p, sine, nullptr, false);
        const int skip = (int) sr / 2;
        const float at1k = bandRms (r.out, sr, 1000.0, skip);
        const float at250 = bandRms (r.out, sr, 250.0, skip);
        const float at4k = bandRms (r.out, sr, 4000.0, skip);
        check (db (at1k) - db (at250) > 20.0f && db (at1k) - db (at4k) > 20.0f,
               "Spectral tracking: 1k vs 250 Hz = " + juce::String (db (at1k) - db (at250), 1)
               + " dB, vs 4k = " + juce::String (db (at1k) - db (at4k), 1) + " dB");
    }

    // 5. Sidechain carrier (white noise -> whisper)
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        setParam (p, ParamIDs::carrier, 3.0f);
        juce::AudioBuffer<float> noise (1, voice.getNumSamples());
        juce::Random rng (7);
        for (int i = 0; i < noise.getNumSamples(); ++i) noise.setSample (0, i, 0.2f * (rng.nextFloat() * 2 - 1));
        auto r = run (p, voice, &noise, false);
        check (r.finite && db (r.rms) > -40.0f, "Sidechain mode: noise carrier works (" + juce::String (db (r.rms), 1) + " dBFS)");
        setParam (p, ParamIDs::sibilance, 0.0f);
        auto r2 = run (p, voice, nullptr, false);
        const float late = r2.out.getMagnitude ((int) (sr * 0.2), r2.out.getNumSamples() - (int) (sr * 0.2));
        check (db (late) < -80.0f, "Sidechain stops -> output stops within 200 ms (" + juce::String (db (late), 1) + " dB)");
    }

    // 6. Variable block sizes incl. 1-sample blocks and bigger-than-announced blocks
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 64);
        auto r1 = run (p, voice, nullptr, true, 1);
        auto r2 = run (p, voice, nullptr, true, 4096);
        check (r1.finite && r2.finite && r2.peak <= 1.0f, "Block sizes 1 and 4096 (prepared for 64) are safe");
    }

    // 7. State round-trip
    {
        VokoProcessor a, b;
        setParam (a, ParamIDs::formant, 5.0f);
        setParam (a, ParamIDs::carrier, 2.0f);
        juce::MemoryBlock mb;
        a.getStateInformation (mb);
        b.setStateInformation (mb.getData(), (int) mb.getSize());
        check (std::abs (b.apvts.getRawParameterValue (ParamIDs::formant)->load() - 5.0f) < 0.02f
               && (int) b.apvts.getRawParameterValue (ParamIDs::carrier)->load() == 2, "State save / restore");
    }

    // 8. CPU benchmark (worst case: 32 bands, super saw, full chord)
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 512);
        p.setCurrentProgram (2); // CHOIR = 32 bands, super
        setParam (p, ParamIDs::carrier, 2.0f);
        auto longVoice = makeVoice (sr, 10.0);
        const auto t0 = std::chrono::steady_clock::now();
        run (p, longVoice, nullptr, false, 512);
        const double secs = std::chrono::duration<double> (std::chrono::steady_clock::now() - t0).count();
        const double load = 100.0 * secs / 10.0;
        std::printf ("       CPU: 10 s of audio in %.3f s -> %.2f%% of one core (32 bands)\n", secs, load);
        check (load < 10.0, "CPU load under 10% of a core");
    }

    // 9. Full production (whole mastered mix on the input, AUTO chords), at 44.1 / 96 / 192 kHz
    struct Case { double rate; int prog; };
    for (auto cs : { Case { 44100.0, 0 }, Case { 96000.0, 0 }, Case { 192000.0, 0 }, Case { 44100.0, 1 }, Case { 48000.0, 2 } })
    {
        const double rate = cs.rate;
        prod::progressionIndex = cs.prog;
        const double seconds = rate > 100000.0 ? 16.0 : 32.0;
        auto mix = prod::make (rate, seconds);
        VokoProcessor p;
        p.setNonRealtime (true);
        setParam (p, ParamIDs::carrier, 1.0f);   // AUTO
        setParam (p, ParamIDs::mix, 1.0f);       // wet only: hardest case
        p.prepareToPlay (rate, 512);
        const double latency = p.getLatencySamples() / rate;
        if (rate == 44100.0 && cs.prog == 0)
            check (std::abs (latency - VokoProcessor::autoLookaheadSeconds) < 0.001,
                   "AUTO mode reports its look-ahead as latency (" + juce::String (latency * 1000.0, 0) + " ms)");

        const int n = mix.getNumSamples(), block = 512;
        juce::AudioBuffer<float> io (4, block), out (2, n);
        int good = 0, counted = 0, limitedBlocks = 0;
        float worstLimit = 0.0f;
        bool finite = true;
        const auto t0 = std::chrono::steady_clock::now();
        for (int pos = 0; pos < n; pos += block)
        {
            const int len = std::min (block, n - pos);
            io.setSize (4, len, false, false, true);
            io.clear();
            io.copyFrom (0, 0, mix, 0, pos, len);
            io.copyFrom (1, 0, mix, 1, pos, len);
            juce::MidiBuffer midi;
            p.processBlock (io, midi);
            out.copyFrom (0, pos, io, 0, 0, len);
            out.copyFrom (1, pos, io, 1, 0, len);
            worstLimit = std::min (worstLimit, p.limiterReduction.load());
            limitedBlocks += p.limiterReduction.load() < -0.1f ? 1 : 0;

            // chord accuracy on the OUTPUT timeline (latency removed, as the DAW does),
            // ignoring 0.15 s around each bar line
            const double t = (pos + len) / rate - latency;
            const double inBar = std::fmod (t, prod::barSeconds);
            if (inBar > 0.15 && inBar < prod::barSeconds - 0.15 && t > 1.0)
            {
                ++counted;
                if (p.detectedChord.load() == prod::chordAt (t)) ++good;
            }
        }
        const double secs = std::chrono::duration<double> (std::chrono::steady_clock::now() - t0).count();
        for (int c = 0; c < 2; ++c)
            for (int i = 0; i < n; ++i)
                if (! std::isfinite (out.getSample (c, i))) finite = false;

        const float peak = out.getMagnitude (0, n);
        const float rmsL = out.getRMSLevel (0, 0, n), inRms = mix.getRMSLevel (0, 0, n);
        const float acc = 100.0f * good / std::max (1, counted);
        const juce::String tag = "Full prod @ " + juce::String (rate / 1000.0, 1) + " kHz: ";
        check (finite, tag + "output finite");
        check (peak <= 0.967f, tag + "peak " + juce::String (db (peak), 2) + " dBFS (ceiling -0.3)");
        check (std::abs (db (rmsL) - db (inRms)) < 12.0f, tag + "level in " + juce::String (db (inRms), 1)
               + " dB RMS -> out " + juce::String (db (rmsL), 1) + " dB RMS");
        check (acc >= 95.0f, tag + "chords on time " + juce::String (acc, 1) + "% correct (" + prod::progressionNames[cs.prog] + ")");
        const float limitedPct = 100.0f * limitedBlocks * block / (float) n;
        check (worstLimit > -6.0f && limitedPct < 10.0f, tag + "safety limiter: max " + juce::String (worstLimit, 1)
               + " dB, active " + juce::String (limitedPct, 1) + "% of the time");
        std::printf ("       %.1f s of audio rendered in %.2f s (%.1fx real time)\n", seconds, secs, seconds / secs);

        if (wavDir.isNotEmpty() && rate == 44100.0 && cs.prog == 0)
        {
            writeWav (mix, rate, juce::File (wavDir).getChildFile ("prod_in.wav"));
            writeWav (out, rate, juce::File (wavDir).getChildFile ("prod_voko_auto.wav"));
        }
    }

    if (snapshotPath.isNotEmpty())
    {
        VokoProcessor p;
        p.prepareToPlay (sr, 480);
        setParam (p, ParamIDs::carrier, 1.0f);
        auto snapMix = prod::make (sr, 1.5);
        run (p, snapMix, nullptr, false);
        std::unique_ptr<juce::AudioProcessorEditor> ed (p.createEditor());
        ed->setSize (VokoEditor::W, VokoEditor::H);
        auto img = ed->createComponentSnapshot (ed->getLocalBounds(), true, 2.0f);
        juce::File f (snapshotPath);
        f.deleteFile();
        juce::FileOutputStream os (f);
        juce::PNGImageFormat png;
        check (os.openedOk() && png.writeImageToStream (img, os), "UI snapshot written to " + snapshotPath);
    }

    std::printf ("\n%s (%d failure%s)\n", failures == 0 ? "ALL TESTS PASSED" : "TESTS FAILED", failures, failures == 1 ? "" : "s");
    return failures == 0 ? 0 : 1;
}
