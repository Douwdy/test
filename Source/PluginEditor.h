#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include "BrutalLookAndFeel.h"
#include "PluginProcessor.h"

/** Rotary knob inside a brutalist card. */
class KnobCard : public juce::Component
{
public:
    KnobCard (juce::AudioProcessorValueTreeState& s, const juce::String& paramId,
              const juce::String& title, juce::Colour accent, const juce::String& tip);
    void paint (juce::Graphics&) override;
    void resized() override;

private:
    juce::Slider slider;
    juce::String title;
    juce::Colour accent;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> attachment;
};

/** Row of radio buttons bound to a choice parameter. */
class Segmented : public juce::Component
{
public:
    Segmented (juce::RangedAudioParameter& p, const juce::StringArray& labels, juce::Colour onColour);
    void resized() override;
    int getIndex() const noexcept { return index; }

private:
    void setIndex (int i);
    juce::OwnedArray<juce::TextButton> buttons;
    std::unique_ptr<juce::ParameterAttachment> attachment;
    int index = 0;
};

/** Live band-envelope display (the "what's the vocoder hearing" screen). */
class BandDisplay : public juce::Component
{
public:
    explicit BandDisplay (VokoProcessor& p) : proc (p) {}
    void paint (juce::Graphics&) override;
    void setHint (const juce::String& h) { hint = h; }

private:
    VokoProcessor& proc;
    juce::String hint;
    float hold[voko::VocoderEngine::kMaxBands] {};
};

class VokoEditor : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    static constexpr int W = 1000, H = 670;

    explicit VokoEditor (VokoProcessor&);
    ~VokoEditor() override;

    void paint (juce::Graphics&) override;
    void resized() override;

private:
    class Content : public juce::Component
    {
    public:
        explicit Content (VokoEditor& e) : ed (e) {}
        void paint (juce::Graphics& g) override { ed.paintContent (g); }
        void resized() override { ed.layoutContent(); }
        VokoEditor& ed;
    };

    void paintContent (juce::Graphics&);
    void layoutContent();
    void timerCallback() override;
    void refreshPresetBox();

    VokoProcessor& proc;
    brutal::LookAndFeel lnf;
    Content content { *this };
    juce::TooltipWindow tooltips { &content, 500 };

    juce::ComboBox presetBox, keyBox;
    juce::TextButton prevBtn { "<" }, nextBtn { ">" };
    std::unique_ptr<Segmented> carrierSel, waveSel;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> keyAttach;
    BandDisplay display { proc };
    juce::OwnedArray<KnobCard> knobs;

    juce::Rectangle<int> headerArea, carrierCard, waveCard, keyCard, voiceGroup, outGroup, footer;
    int lastProgram = -1;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (VokoEditor)
};
