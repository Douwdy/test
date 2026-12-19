// voko-render — run a whole WAV / AIFF / FLAC file through VOKO offline, no DAW needed.
//
//   voko-render in.wav out.wav [options]
//
//   --preset NAME         CLASSIC, ROBOT, CHOIR, WHISPER, DEEP, CHIPMUNK, SLOW PAD, FULL MIX
//   --carrier MODE        auto (default) | drone | midi | sidechain
//   --key NOTE            drone key: C, C#, D ... B
//   --midi FILE.mid       play the carrier synth from a MIDI file (implies --carrier midi)
//   --carrier-wav FILE    external carrier (implies --carrier sidechain); with --carrier auto
//                         it is used as the harmony source instead
//   --set ID=VALUE        any parameter, e.g. --set bands=32 --set formant=-3 --set mix=0.6
//                         (ids: bands formant attack release sibilance width gate mix output wave)
//   --float               write 32-bit float instead of 24-bit
//
// The output has the input's sample rate and length (+0.5 s tail).

#include <juce_audio_utils/juce_audio_utils.h>
#include "../Source/PluginProcessor.h"
#include <chrono>
#include <cstdio>

namespace
{
    int fail (const juce::String& msg)
    {
        std::fprintf (stderr, "voko-render: %s\n", msg.toRawUTF8());
        return 1;
    }

    bool setParam (VokoProcessor& p, const juce::String& id, const juce::String& text)
    {
        auto* param = p.apvts.getParameter (id);
        if (param == nullptr) return false;
        float norm;
        if (auto* choice = dynamic_cast<juce::AudioParameterChoice*> (param);
            choice != nullptr && choice->choices.contains (text, true))      // e.g. bands=32, key=C#
            norm = choice->convertTo0to1 ((float) choice->choices.indexOf (text, true));
        else if (text.containsOnly ("-+.0123456789"))
            norm = param->convertTo0to1 (text.getFloatValue());
        else
            norm = param->getValueForText (text);
        param->setValueNotifyingHost (juce::jlimit (0.0f, 1.0f, norm));
        return true;
    }

    void usage()
    {
        std::printf ("usage: voko-render in.wav out.wav [--preset NAME] [--carrier auto|drone|midi|sidechain]\n"
                     "                   [--key C#] [--midi file.mid] [--carrier-wav file.wav]\n"
                     "                   [--set id=value ...] [--float]\n");
    }
}

int main (int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI juceInit;

    juce::StringArray args;
    for (int i = 1; i < argc; ++i) args.add (argv[i]);
    if (args.size() < 2 || args.contains ("-h") || args.contains ("--help")) { usage(); return args.size() < 2 ? 1 : 0; }

    const juce::File inFile  = juce::File::getCurrentWorkingDirectory().getChildFile (args[0]);
    const juce::File outFile = juce::File::getCurrentWorkingDirectory().getChildFile (args[1]);

    juce::AudioFormatManager formats;
    formats.registerBasicFormats();

    std::unique_ptr<juce::AudioFormatReader> reader (formats.createReaderFor (inFile));
    if (reader == nullptr) return fail ("cannot read " + inFile.getFullPathName());
    const double sr = reader->sampleRate;
    const auto length = reader->lengthInSamples;

    VokoProcessor proc;
    proc.setNonRealtime (true);
    constexpr int block = 512;
    proc.setRateAndBufferSizeDetails (sr, block);

    juce::String carrierMode = "auto", presetName, keyName, midiPath, carrierWavPath;
    juce::StringArray sets;
    bool asFloat = false, carrierGiven = false;

    for (int i = 2; i < args.size(); ++i)
    {
        const auto a = args[i];
        auto next = [&] { return i + 1 < args.size() ? args[++i] : juce::String(); };
        if      (a == "--preset")      presetName = next();
        else if (a == "--carrier")     { carrierMode = next().toLowerCase(); carrierGiven = true; }
        else if (a == "--key")         keyName = next();
        else if (a == "--midi")        midiPath = next();
        else if (a == "--carrier-wav") carrierWavPath = next();
        else if (a == "--set")         sets.add (next());
        else if (a == "--float")       asFloat = true;
        else return fail ("unknown option " + a);
    }

    if (presetName.isNotEmpty())
    {
        int found = -1;
        for (int p = 0; p < proc.getNumPrograms(); ++p)
            if (proc.getProgramName (p).equalsIgnoreCase (presetName)) found = p;
        if (found < 0) return fail ("unknown preset " + presetName);
        proc.setCurrentProgram (found);
    }

    if (! carrierGiven)
    {
        if (midiPath.isNotEmpty()) carrierMode = "midi";
        else if (carrierWavPath.isNotEmpty()) carrierMode = "sidechain";
    }
    const juce::StringArray modes { "midi", "auto", "drone", "sidechain" };
    if (! modes.contains (carrierMode)) return fail ("unknown carrier " + carrierMode);
    setParam (proc, ParamIDs::carrier, juce::String (modes.indexOf (carrierMode)));
    if (keyName.isNotEmpty() && ! setParam (proc, ParamIDs::key, keyName.toUpperCase()))
        return fail ("bad key " + keyName);

    for (auto& s : sets)
    {
        const auto id = s.upToFirstOccurrenceOf ("=", false, false).trim();
        const auto value = s.fromFirstOccurrenceOf ("=", false, false).trim();
        if (! setParam (proc, id, value)) return fail ("unknown parameter " + id);
    }

    // Optional carrier file
    std::unique_ptr<juce::AudioFormatReader> carrierReader;
    if (carrierWavPath.isNotEmpty())
    {
        carrierReader.reset (formats.createReaderFor (juce::File::getCurrentWorkingDirectory().getChildFile (carrierWavPath)));
        if (carrierReader == nullptr) return fail ("cannot read " + carrierWavPath);
        if (std::abs (carrierReader->sampleRate - sr) > 0.5)
            return fail ("carrier sample rate (" + juce::String (carrierReader->sampleRate) + ") differs from input ("
                         + juce::String (sr) + ")");
    }

    // Optional MIDI file
    juce::MidiMessageSequence midiSeq;
    if (midiPath.isNotEmpty())
    {
        juce::FileInputStream in (juce::File::getCurrentWorkingDirectory().getChildFile (midiPath));
        juce::MidiFile mf;
        if (! in.openedOk() || ! mf.readFrom (in)) return fail ("cannot read MIDI " + midiPath);
        mf.convertTimestampTicksToSeconds();
        for (int t = 0; t < mf.getNumTracks(); ++t)
            midiSeq.addSequence (*mf.getTrack (t), 0.0);
        midiSeq.updateMatchedPairs();
    }

    proc.prepareToPlay (sr, block);

    outFile.deleteFile();
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatWriter> writer;
    if (auto os = outFile.createOutputStream())
    {
        writer.reset (wav.createWriterFor (os.get(), sr, 2, asFloat ? 32 : 24, {}, 0));
        if (writer != nullptr) os.release();
    }
    if (writer == nullptr) return fail ("cannot write " + outFile.getFullPathName());

    // AUTO mode has look-ahead latency: render it extra, then drop it from the start so the
    // output stays sample-aligned with the input file.
    const int latency = proc.getLatencySamples();
    const juce::int64 tail = (juce::int64) (sr * 0.5);
    const juce::int64 total = length + tail + latency;
    juce::int64 toSkip = latency;
    juce::AudioBuffer<float> io (4, block), tmp (2, block);
    int midiIndex = 0;
    float peak = 0.0f, worstLimit = 0.0f;
    double sumSq = 0.0;
    int lastPct = -1;
    const auto t0 = std::chrono::steady_clock::now();

    for (juce::int64 pos = 0; pos < total; pos += block)
    {
        const int len = (int) std::min<juce::int64> (block, total - pos);
        io.setSize (4, len, false, false, true);
        io.clear();

        if (pos < length)
        {
            const int avail = (int) std::min<juce::int64> (len, length - pos);
            tmp.setSize (2, avail, false, false, true);
            reader->read (&tmp, 0, avail, pos, true, true);   // mono files are duplicated
            io.copyFrom (0, 0, tmp, 0, 0, avail);
            io.copyFrom (1, 0, tmp, reader->numChannels > 1 ? 1 : 0, 0, avail);
        }
        if (carrierReader != nullptr && pos < carrierReader->lengthInSamples)
        {
            const int avail = (int) std::min<juce::int64> (len, carrierReader->lengthInSamples - pos);
            tmp.setSize (2, avail, false, false, true);
            carrierReader->read (&tmp, 0, avail, pos, true, true);
            io.copyFrom (2, 0, tmp, 0, 0, avail);
            io.copyFrom (3, 0, tmp, carrierReader->numChannels > 1 ? 1 : 0, 0, avail);
        }

        juce::MidiBuffer midi;
        const double endSec = (double) (pos + len) / sr;
        while (midiIndex < midiSeq.getNumEvents() && midiSeq.getEventPointer (midiIndex)->message.getTimeStamp() < endSec)
        {
            const auto& m = midiSeq.getEventPointer (midiIndex)->message;
            const int offset = juce::jlimit (0, len - 1, (int) (m.getTimeStamp() * sr - (double) pos));
            midi.addEvent (m, offset);
            ++midiIndex;
        }

        proc.processBlock (io, midi);
        const int skip = (int) std::min<juce::int64> (toSkip, len);
        toSkip -= skip;
        if (len > skip)
        {
            juce::AudioBuffer<float> outView (io.getArrayOfWritePointers(), 2, skip, len - skip);
            writer->writeFromAudioSampleBuffer (outView, 0, len - skip);   // channels 0-1 = output
        }

        worstLimit = std::min (worstLimit, proc.limiterReduction.load());
        for (int c = 0; c < 2; ++c)
        {
            peak = std::max (peak, io.getMagnitude (c, 0, len));
            const float r = io.getRMSLevel (c, 0, len);
            sumSq += (double) r * r * len;
        }

        const int pct = (int) (100 * (pos + len) / total);
        if (pct / 10 != lastPct / 10) { std::printf ("\r  rendering... %3d%%", pct); std::fflush (stdout); lastPct = pct; }
    }
    writer.reset();

    const double secs = std::chrono::duration<double> (std::chrono::steady_clock::now() - t0).count();
    const double dur = (double) (total - latency) / sr;
    std::printf ("\r  done: %s\n", outFile.getFullPathName().toRawUTF8());
    std::printf ("  %.1f s @ %.0f Hz rendered in %.1f s (%.0fx real time)\n", dur, sr, secs, dur / secs);
    std::printf ("  output peak %.2f dBFS, RMS %.1f dBFS, safety limiter max %.1f dB\n",
                 juce::Decibels::gainToDecibels (peak, -150.0f),
                 juce::Decibels::gainToDecibels ((float) std::sqrt (sumSq / (2.0 * (double) total)), -150.0f), worstLimit);
    return 0;
}
