#include "PluginProcessor.h"
#include "PluginEditor.h"

const juce::StringArray VokoProcessor::bandChoices { "8", "12", "16", "20", "24", "32" };

namespace
{
    struct Preset
    {
        const char* name;
        int bandsIdx; float formant, attack, release, sib, width, gate; int wave;
    };

    // Presets only touch the sound, never the routing (carrier source / key).
    const Preset presets[] = {
        { "CLASSIC",   3,  0.0f,  4.0f,  60.0f, 0.35f, 0.30f, -70.0f, 0 },
        { "ROBOT",     1,  0.0f,  2.0f,  30.0f, 0.20f, 0.00f, -60.0f, 1 },
        { "CHOIR",     5,  0.0f,  8.0f, 140.0f, 0.30f, 0.80f, -70.0f, 2 },
        { "WHISPER",   4,  3.0f,  3.0f,  80.0f, 0.90f, 0.50f, -65.0f, 2 },
        { "DEEP",      3, -7.0f,  5.0f,  90.0f, 0.25f, 0.40f, -70.0f, 0 },
        { "CHIPMUNK",  2,  9.0f,  3.0f,  50.0f, 0.40f, 0.30f, -70.0f, 1 },
        { "SLOW PAD",  5,  0.0f, 30.0f, 400.0f, 0.15f, 1.00f, -75.0f, 2 },
    };
    constexpr int numPresets = (int) (sizeof (presets) / sizeof (presets[0]));

    float levelOf (const float* d, int n)
    {
        float m = 0.0f;
        for (int i = 0; i < n; ++i) m = std::max (m, std::abs (d[i]));
        return m;
    }
}

VokoProcessor::VokoProcessor()
    : AudioProcessor (BusesProperties()
                          .withInput  ("Voice",   juce::AudioChannelSet::stereo(), true)
                          .withOutput ("Output",  juce::AudioChannelSet::stereo(), true)
                          .withInput  ("Carrier", juce::AudioChannelSet::stereo(), true)),
      apvts (*this, nullptr, "VOKO", createLayout())
{
    pCarrier = apvts.getRawParameterValue (ParamIDs::carrier);
    pWave    = apvts.getRawParameterValue (ParamIDs::wave);
    pKey     = apvts.getRawParameterValue (ParamIDs::key);
    pBands   = apvts.getRawParameterValue (ParamIDs::bands);
    pFormant = apvts.getRawParameterValue (ParamIDs::formant);
    pAttack  = apvts.getRawParameterValue (ParamIDs::attack);
    pRelease = apvts.getRawParameterValue (ParamIDs::release);
    pSib     = apvts.getRawParameterValue (ParamIDs::sibilance);
    pWidth   = apvts.getRawParameterValue (ParamIDs::width);
    pGate    = apvts.getRawParameterValue (ParamIDs::gate);
    pMix     = apvts.getRawParameterValue (ParamIDs::mix);
    pOutput  = apvts.getRawParameterValue (ParamIDs::output);
}

juce::AudioProcessorValueTreeState::ParameterLayout VokoProcessor::createLayout()
{
    using namespace juce;
    AudioProcessorValueTreeState::ParameterLayout l;

    auto pct = AudioParameterFloatAttributes().withStringFromValueFunction (
        [] (float v, int) { return String (juce::roundToInt (v * 100.0f)) + "%"; });
    auto ms = AudioParameterFloatAttributes().withStringFromValueFunction (
        [] (float v, int) { return v < 10.0f ? String (v, 1) + " ms" : String (juce::roundToInt (v)) + " ms"; });

    l.add (std::make_unique<AudioParameterChoice> (ParameterID { ParamIDs::carrier, 1 }, "Carrier",
                                                   StringArray { "MIDI Synth", "Drone", "Sidechain" }, 0));
    l.add (std::make_unique<AudioParameterChoice> (ParameterID { ParamIDs::wave, 1 }, "Wave",
                                                   StringArray { "Saw", "Square", "Super" }, 0));
    l.add (std::make_unique<AudioParameterChoice> (ParameterID { ParamIDs::key, 1 }, "Drone Key",
                                                   StringArray { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" }, 0));
    l.add (std::make_unique<AudioParameterChoice> (ParameterID { ParamIDs::bands, 1 }, "Bands", bandChoices, 3));

    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::formant, 1 }, "Formant",
            NormalisableRange<float> (-12.0f, 12.0f, 0.01f), 0.0f,
            AudioParameterFloatAttributes().withStringFromValueFunction ([] (float v, int)
            { return (v > 0.005f ? "+" : "") + String (v, 1) + " st"; })));

    NormalisableRange<float> attR (0.5f, 50.0f, 0.01f); attR.setSkewForCentre (5.0f);
    NormalisableRange<float> relR (5.0f, 500.0f, 0.1f); relR.setSkewForCentre (60.0f);
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::attack, 1 }, "Attack", attR, 4.0f, ms));
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::release, 1 }, "Release", relR, 60.0f, ms));

    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::sibilance, 1 }, "Sibilance",
            NormalisableRange<float> (0.0f, 1.0f), 0.35f, pct));
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::width, 1 }, "Width",
            NormalisableRange<float> (0.0f, 1.0f), 0.3f, pct));
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::gate, 1 }, "Gate",
            NormalisableRange<float> (-90.0f, -20.0f, 0.1f), -70.0f,
            AudioParameterFloatAttributes().withStringFromValueFunction ([] (float v, int)
            { return v <= -89.5f ? String ("OFF") : String (juce::roundToInt (v)) + " dB"; })));
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::mix, 1 }, "Mix",
            NormalisableRange<float> (0.0f, 1.0f), 1.0f, pct));
    l.add (std::make_unique<AudioParameterFloat> (ParameterID { ParamIDs::output, 1 }, "Output",
            NormalisableRange<float> (-24.0f, 12.0f, 0.1f), 0.0f,
            AudioParameterFloatAttributes().withStringFromValueFunction ([] (float v, int)
            { return (v > 0.05f ? "+" : "") + String (v, 1) + " dB"; })));
    return l;
}

bool VokoProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();
    if (out != juce::AudioChannelSet::stereo() && out != juce::AudioChannelSet::mono())
        return false;

    const auto in = layouts.getMainInputChannelSet();
    if (in != juce::AudioChannelSet::stereo() && in != juce::AudioChannelSet::mono())
        return false;

    if (layouts.inputBuses.size() > 1)
    {
        const auto sc = layouts.getChannelSet (true, 1);
        if (! sc.isDisabled() && sc != juce::AudioChannelSet::stereo() && sc != juce::AudioChannelSet::mono())
            return false;
    }
    return true;
}

void VokoProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    const int n = std::max (samplesPerBlock, 512);
    modBuf.setSize (1, n);
    carBuf.setSize (2, n);
    wetBuf.setSize (2, n);
    dryBuf.setSize (2, n);

    engine.prepare (sampleRate);
    synth.prepare (sampleRate);
    lastCarrierMode = -1;
    lastDroneKey = -1;

    mixSmooth.reset (sampleRate, 0.03);
    gainSmooth.reset (sampleRate, 0.03);
    mixSmooth.setCurrentAndTargetValue (pMix->load());
    gainSmooth.setCurrentAndTargetValue (juce::Decibels::decibelsToGain (pOutput->load()));
}

void VokoProcessor::updateDrone (int key)
{
    synth.allNotesOff (true);
    const int root = 48 + key;          // C3 .. B3 — robot-voice register
    synth.noteOn (root - 12);
    synth.noteOn (root);
    synth.noteOn (root + 7);
    lastDroneKey = key;
}

void VokoProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    juce::ScopedNoDenormals noDenormals;
    const int numSamples = buffer.getNumSamples();
    if (numSamples == 0) return;

    if (modBuf.getNumSamples() < numSamples)   // host exceeded the announced block size
    {
        modBuf.setSize (1, numSamples, false, false, true);
        carBuf.setSize (2, numSamples, false, false, true);
        wetBuf.setSize (2, numSamples, false, false, true);
        dryBuf.setSize (2, numSamples, false, false, true);
    }

    auto mainIn = getBusBuffer (buffer, true, 0);
    const int inCh = mainIn.getNumChannels();
    const int totalOut = getTotalNumOutputChannels();

    // ---- dry voice + mono modulator
    float* mod = modBuf.getWritePointer (0);
    if (inCh == 0)
    {
        juce::FloatVectorOperations::clear (mod, numSamples);
        dryBuf.clear();
    }
    else
    {
        for (int c = 0; c < 2; ++c)
            dryBuf.copyFrom (c, 0, mainIn, std::min (c, inCh - 1), 0, numSamples);
        juce::FloatVectorOperations::copy (mod, dryBuf.getReadPointer (0), numSamples);
        if (inCh > 1)
        {
            juce::FloatVectorOperations::add (mod, dryBuf.getReadPointer (1), numSamples);
            juce::FloatVectorOperations::multiply (mod, 0.5f, numSamples);
        }
    }

    // ---- carrier
    const int mode = (int) pCarrier->load();
    synth.setWave ((int) pWave->load());
    carBuf.clear (0, numSamples);
    float* cL = carBuf.getWritePointer (0);
    float* cR = carBuf.getWritePointer (1);

    if (mode != lastCarrierMode)
    {
        synth.allNotesOff (true);
        lastDroneKey = -1;
        lastCarrierMode = mode;
    }

    if (mode == Sidechain)
    {
        if (getBusCount (true) > 1 && getBus (true, 1)->isEnabled())
        {
            auto sc = getBusBuffer (buffer, true, 1);
            const int scCh = sc.getNumChannels();
            if (scCh > 0)
            {
                carBuf.copyFrom (0, 0, sc, 0, 0, numSamples);
                carBuf.copyFrom (1, 0, sc, std::min (1, scCh - 1), 0, numSamples);
            }
        }
    }
    else if (mode == Drone)
    {
        const int key = (int) pKey->load();
        if (key != lastDroneKey) updateDrone (key);
        synth.render (cL, cR, numSamples);
    }
    else // MIDI synth, sample-accurate event handling
    {
        int pos = 0;
        for (const auto meta : midi)
        {
            const int t = juce::jlimit (0, numSamples, meta.samplePosition);
            if (t > pos) { synth.render (cL + pos, cR + pos, t - pos); pos = t; }

            const auto msg = meta.getMessage();
            if (msg.isNoteOn())                      synth.noteOn (msg.getNoteNumber());
            else if (msg.isNoteOff())                synth.noteOff (msg.getNoteNumber());
            else if (msg.isAllNotesOff() || msg.isAllSoundOff()) synth.allNotesOff();
            else if (msg.isPitchWheel())
                synth.setPitchBend ((float) (msg.getPitchWheelValue() - 8192) / 8192.0f * 2.0f);
        }
        if (pos < numSamples) synth.render (cL + pos, cR + pos, numSamples - pos);
    }
    synthPlaying.store (synth.isPlaying(), std::memory_order_relaxed);

    // ---- vocoder
    voko::VocoderParams vp;
    vp.numBands     = bandChoices[(int) pBands->load()].getIntValue();
    vp.formantSemis = pFormant->load();
    vp.attackMs     = pAttack->load();
    vp.releaseMs    = pRelease->load();
    vp.sibilance    = pSib->load();
    vp.width        = pWidth->load();
    vp.gateDb       = pGate->load();
    engine.setParams (vp);

    float* wL = wetBuf.getWritePointer (0);
    float* wR = wetBuf.getWritePointer (1);
    engine.process (mod, cL, cR, wL, wR, numSamples);

    // ---- mix, output gain, soft safety ceiling
    mixSmooth.setTargetValue (pMix->load());
    gainSmooth.setTargetValue (juce::Decibels::decibelsToGain (pOutput->load()));

    const float* dL = dryBuf.getReadPointer (0);
    const float* dR = dryBuf.getReadPointer (1);
    float outPeak = 0.0f;

    auto soft = [] (float x)
    {
        const float a = std::abs (x);
        if (a <= 0.9f) return x;
        return std::copysign (0.9f + 0.1f * std::tanh ((a - 0.9f) * 10.0f), x);
    };

    for (int n = 0; n < numSamples; ++n)
    {
        const float m = mixSmooth.getNextValue();
        const float g = gainSmooth.getNextValue();
        wL[n] = soft (g * (m * wL[n] + (1.0f - m) * dL[n]));
        wR[n] = soft (g * (m * wR[n] + (1.0f - m) * dR[n]));
        outPeak = std::max (outPeak, std::max (std::abs (wL[n]), std::abs (wR[n])));
    }

    if (totalOut >= 2)
    {
        buffer.copyFrom (0, 0, wetBuf, 0, 0, numSamples);
        buffer.copyFrom (1, 0, wetBuf, 1, 0, numSamples);
    }
    else if (totalOut == 1)
    {
        buffer.copyFrom (0, 0, wetBuf, 0, 0, numSamples);
        buffer.addFrom  (0, 0, wetBuf, 1, 0, numSamples);
        buffer.applyGain (0, 0, numSamples, 0.5f);
    }
    for (int c = 2; c < buffer.getNumChannels(); ++c)
        buffer.clear (c, 0, numSamples);

    // ---- meters (peak, decaying)
    auto meter = [] (std::atomic<float>& a, float v)
    { a.store (std::max (v, a.load (std::memory_order_relaxed) * 0.9f), std::memory_order_relaxed); };
    meter (inputLevel, levelOf (mod, numSamples));
    meter (carrierLevel, std::max (levelOf (cL, numSamples), levelOf (cR, numSamples)));
    meter (outputLevel, outPeak);
}

// ------------------------------------------------------------------ programs
int VokoProcessor::getNumPrograms() { return numPresets; }

const juce::String VokoProcessor::getProgramName (int index)
{
    return juce::isPositiveAndBelow (index, numPresets) ? presets[index].name : "";
}

void VokoProcessor::setCurrentProgram (int index)
{
    if (! juce::isPositiveAndBelow (index, numPresets)) return;
    currentProgram = index;
    const auto& p = presets[index];

    auto set = [this] (const char* id, float value)
    {
        if (auto* param = apvts.getParameter (id))
        {
            param->beginChangeGesture();
            param->setValueNotifyingHost (param->convertTo0to1 (value));
            param->endChangeGesture();
        }
    };
    set (ParamIDs::bands, (float) p.bandsIdx);
    set (ParamIDs::formant, p.formant);
    set (ParamIDs::attack, p.attack);
    set (ParamIDs::release, p.release);
    set (ParamIDs::sibilance, p.sib);
    set (ParamIDs::width, p.width);
    set (ParamIDs::gate, p.gate);
    set (ParamIDs::wave, (float) p.wave);
    set (ParamIDs::mix, 1.0f);
}

// ------------------------------------------------------------------ state
void VokoProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    auto state = apvts.copyState();
    state.setProperty ("program", currentProgram, nullptr);
    if (auto xml = state.createXml())
        copyXmlToBinary (*xml, destData);
}

void VokoProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    if (auto xml = getXmlFromBinary (data, sizeInBytes))
        if (xml->hasTagName (apvts.state.getType()))
        {
            auto tree = juce::ValueTree::fromXml (*xml);
            currentProgram = tree.getProperty ("program", 0);
            apvts.replaceState (tree);
        }
}

juce::AudioProcessorEditor* VokoProcessor::createEditor() { return new VokoEditor (*this); }

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new VokoProcessor(); }
