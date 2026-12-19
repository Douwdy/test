#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include "CarrierSynth.h"
#include "ChordTracker.h"
#include "VocoderEngine.h"

namespace ParamIDs
{
    inline constexpr const char* carrier   = "carrier";
    inline constexpr const char* wave      = "wave";
    inline constexpr const char* key       = "key";
    inline constexpr const char* bands     = "bands";
    inline constexpr const char* formant   = "formant";
    inline constexpr const char* attack    = "attack";
    inline constexpr const char* release   = "release";
    inline constexpr const char* sibilance = "sibilance";
    inline constexpr const char* width     = "width";
    inline constexpr const char* gate      = "gate";
    inline constexpr const char* mix       = "mix";
    inline constexpr const char* output    = "output";
}

class VokoProcessor : public juce::AudioProcessor, private juce::AsyncUpdater
{
public:
    enum CarrierMode { MidiSynth = 0, AutoChords = 1, Drone = 2, Sidechain = 3 };
    static const juce::StringArray bandChoices;
    /** AUTO mode delays the audio by the chord detector's lag and reports it as latency,
        so the DAW (or voko-render) compensates and chord changes land on the beat. */
    static constexpr double autoLookaheadSeconds = 0.35;

    VokoProcessor();
    ~VokoProcessor() override = default;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using AudioProcessor::processBlock;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return JucePlugin_Name; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0.5; }

    int getNumPrograms() override;
    int getCurrentProgram() override { return currentProgram; }
    void setCurrentProgram (int index) override;
    const juce::String getProgramName (int index) override;
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock& destData) override;
    void setStateInformation (const void* data, int sizeInBytes) override;

    juce::AudioProcessorValueTreeState apvts;

    // --- read by the UI
    const voko::VocoderEngine& getEngine() const noexcept { return engine; }
    std::atomic<float> inputLevel { 0.0f }, carrierLevel { 0.0f }, outputLevel { 0.0f };
    std::atomic<bool> synthPlaying { false };
    std::atomic<int> detectedChord { -1 };      // AUTO mode, see voko::ChordTracker::chordName
    std::atomic<float> limiterReduction { 0.0f }; // dB, for the UI

private:
    static juce::AudioProcessorValueTreeState::ParameterLayout createLayout();
    void updateDrone (int key);
    void setChordNotes (int chordId);
    void handleAsyncUpdate() override;
    int latencyFor (int mode) const noexcept { return mode == AutoChords ? lookahead : 0; }

    voko::VocoderEngine engine;
    voko::CarrierSynth synth;
    voko::ChordTracker chordTracker;
    std::array<int, 4> heldNotes { -1, -1, -1, -1 };
    int lastAutoChord = -1;
    float limGain = 1.0f, limRelease = 0.999f;
    juce::AudioBuffer<float> delayBuf;      // 0 = modulator, 1-2 = dry L/R
    int delayWrite = 0, lookahead = 0;
    std::atomic<int> pendingLatency { 0 };

    juce::AudioBuffer<float> modBuf, carBuf, wetBuf, dryBuf;
    juce::SmoothedValue<float> mixSmooth, gainSmooth;

    int lastCarrierMode = -1, lastDroneKey = -1;
    int currentProgram = 0;

    std::atomic<float>* pCarrier; std::atomic<float>* pWave;    std::atomic<float>* pKey;
    std::atomic<float>* pBands;   std::atomic<float>* pFormant; std::atomic<float>* pAttack;
    std::atomic<float>* pRelease; std::atomic<float>* pSib;     std::atomic<float>* pWidth;
    std::atomic<float>* pGate;    std::atomic<float>* pMix;     std::atomic<float>* pOutput;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (VokoProcessor)
};
