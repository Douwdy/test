#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include "CarrierSynth.h"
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

class VokoProcessor : public juce::AudioProcessor
{
public:
    enum CarrierMode { MidiSynth = 0, Drone = 1, Sidechain = 2 };
    static const juce::StringArray bandChoices;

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

private:
    static juce::AudioProcessorValueTreeState::ParameterLayout createLayout();
    void updateDrone (int key);

    voko::VocoderEngine engine;
    voko::CarrierSynth synth;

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
