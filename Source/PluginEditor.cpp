#include "PluginEditor.h"

using namespace brutal;

// =================================================================== KnobCard
KnobCard::KnobCard (juce::AudioProcessorValueTreeState& s, const juce::String& paramId,
                    const juce::String& t, juce::Colour a, const juce::String& tip)
    : title (t), accent (a)
{
    slider.setSliderStyle (juce::Slider::RotaryHorizontalVerticalDrag);
    slider.setTextBoxStyle (juce::Slider::TextBoxBelow, false, 92, 22);
    slider.setColour (juce::Slider::rotarySliderFillColourId, col::ink);
    slider.setRotaryParameters (juce::degreesToRadians (225.0f), juce::degreesToRadians (495.0f), true);
    slider.setTooltip (tip);
    slider.setMouseDragSensitivity (220);
    addAndMakeVisible (slider);
    attachment = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (s, paramId, slider);
    // double-click resets to default
    if (auto* p = s.getParameter (paramId))
        slider.setDoubleClickReturnValue (true, p->convertFrom0to1 (p->getDefaultValue()));
}

void KnobCard::paint (juce::Graphics& g)
{
    box (g, getLocalBounds().toFloat(), accent);
    auto face = getLocalBounds().withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow);
    auto head = face.removeFromTop (28);
    g.setColour (col::ink);
    g.fillRect (head.withTrimmedTop (head.getHeight() - 3));
    g.setFont (font (15.0f));
    g.drawText (title, head.reduced (8, 0), juce::Justification::centredLeft);
}

void KnobCard::resized()
{
    auto face = getLocalBounds().withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow);
    face.removeFromTop (30);
    slider.setBounds (face.reduced (4, 2));
}

// =================================================================== Segmented
Segmented::Segmented (juce::RangedAudioParameter& p, const juce::StringArray& labels, juce::Colour onColour)
{
    for (int i = 0; i < labels.size(); ++i)
    {
        auto* b = buttons.add (new juce::TextButton (labels[i]));
        b->setColour (juce::TextButton::buttonOnColourId, onColour);
        b->setClickingTogglesState (false);
        b->onClick = [this, i] { if (attachment) attachment->setValueAsCompleteGesture ((float) i); };
        addAndMakeVisible (b);
    }
    attachment = std::make_unique<juce::ParameterAttachment> (p, [this] (float v) { setIndex (juce::roundToInt (v)); });
    attachment->sendInitialUpdate();
}

void Segmented::setIndex (int i)
{
    index = i;
    for (int b = 0; b < buttons.size(); ++b)
        buttons[b]->setToggleState (b == i, juce::dontSendNotification);
}

void Segmented::resized()
{
    auto r = getLocalBounds();
    const int gap = 8;
    const int w = (r.getWidth() - gap * (buttons.size() - 1)) / juce::jmax (1, buttons.size());
    for (auto* b : buttons)
    {
        b->setBounds (r.removeFromLeft (w));
        r.removeFromLeft (gap);
    }
}

// =================================================================== BandDisplay
void BandDisplay::paint (juce::Graphics& g)
{
    auto bounds = getLocalBounds().toFloat();
    box (g, bounds, col::ink);
    auto face = bounds.withTrimmedRight (shadow).withTrimmedBottom (shadow).reduced (stroke + 10.0f);

    // meters column on the right
    auto meters = face.removeFromRight (120.0f);
    face.removeFromRight (14.0f);

    auto& eng = proc.getEngine();
    const int nb = eng.getNumBands();

    auto labels = face.removeFromBottom (18.0f);
    auto bars = face;

    // grid
    g.setColour (juce::Colour (0xff2a2a2a));
    for (int i = 1; i < 4; ++i)
        g.fillRect (bars.getX(), bars.getY() + bars.getHeight() * i / 4.0f, bars.getWidth(), 2.0f);

    const float bw = bars.getWidth() / (float) nb;
    for (int i = 0; i < nb; ++i)
    {
        const float lv = eng.getBandLevel (i);
        hold[i] = juce::jmax (lv, hold[i] - 0.012f);
        auto col = juce::Rectangle<float> (bars.getX() + i * bw, bars.getY(), bw, bars.getHeight()).reduced (juce::jmin (3.0f, bw * 0.12f), 0.0f);

        const float hgt = lv * col.getHeight();
        g.setColour (col::yellow);
        g.fillRect (col.withTop (col.getBottom() - hgt));

        const float hy = col.getBottom() - hold[i] * col.getHeight();
        g.setColour (col::pink);
        g.fillRect (col.getX(), juce::jmin (hy, col.getBottom() - 4.0f), col.getWidth(), 4.0f);

        const int every = nb > 20 ? 4 : (nb > 12 ? 2 : 1);
        if (i % every == 0)
        {
            const float f = eng.getBandFrequency (i);
            const auto txt = f >= 1000.0f ? juce::String (f / 1000.0f, 1) + "k" : juce::String (juce::roundToInt (f));
            g.setColour (col::muted);
            g.setFont (mono (11.0f));
            g.drawText (txt, juce::Rectangle<float> (col.getX() - 10, labels.getY() + 2, col.getWidth() + 20, 14),
                        juce::Justification::centred, false);
        }
    }

    // meters
    struct M { const char* name; float v; juce::Colour c; };
    const M ms[] = { { "IN",  proc.inputLevel.load(),   col::green },
                     { "CAR", proc.carrierLevel.load(), col::blue },
                     { "OUT", proc.outputLevel.load(),  col::pink } };
    const float mw = (meters.getWidth() - 16.0f) / 3.0f;
    for (int i = 0; i < 3; ++i)
    {
        auto m = juce::Rectangle<float> (meters.getX() + i * (mw + 8.0f), meters.getY(), mw, meters.getHeight());
        auto lab = m.removeFromBottom (18.0f);
        g.setColour (juce::Colour (0xff2a2a2a));
        g.fillRect (m);
        const float db = juce::Decibels::gainToDecibels (ms[i].v, -60.0f);
        const float norm = juce::jlimit (0.0f, 1.0f, (db + 60.0f) / 60.0f);
        g.setColour (ms[i].v > 0.99f ? col::orange : ms[i].c);
        g.fillRect (m.withTop (m.getBottom() - norm * m.getHeight()));
        g.setColour (col::muted);
        g.setFont (mono (11.0f));
        g.drawText (ms[i].name, lab.translated (0, 2), juce::Justification::centred, false);
    }

    // detected chord badge (AUTO mode) — read straight from the processor
    const int mode = (int) proc.apvts.getRawParameterValue (ParamIDs::carrier)->load();
    const int chord = mode == VokoProcessor::AutoChords ? proc.detectedChord.load() : -2;
    if (chord > -2)
    {
        auto badge = juce::Rectangle<float> (bars.getX(), bars.getY(), 150.0f, 34.0f);
        box (g, badge, col::pink, false, 4.0f);
        g.setColour (col::ink);
        g.setFont (mono (16.0f));
        g.drawText ("CHORD " + voko::ChordTracker::chordName (chord),
                    badge.withTrimmedRight (4).withTrimmedBottom (4), juce::Justification::centred, false);
        g.setColour (col::muted);
        g.setFont (mono (11.0f));
        g.drawText ("LOOK-AHEAD " + juce::String (juce::roundToInt (VokoProcessor::autoLookaheadSeconds * 1000.0))
                        + " MS - COMPENSATED BY THE DAW",
                    badge.translated (162.0f, 0.0f).withWidth (360.0f), juce::Justification::centredLeft, false);
    }

    // limiter working
    if (proc.limiterReduction.load() < -0.5f)
    {
        g.setColour (col::orange);
        g.setFont (mono (11.0f));
        g.drawText ("LIMIT", meters.withHeight (14.0f).translated (0, -2), juce::Justification::centredRight, false);
    }

    // hint sticker
    if (hint.isNotEmpty())
    {
        g.setFont (font (17.0f));
        const float tw = juce::GlyphArrangement::getStringWidth (g.getCurrentFont(), hint) + 28.0f;
        auto sticker = juce::Rectangle<float> (tw, 40.0f).withCentre (bars.getCentre());
        box (g, sticker, col::yellow, false, 4.0f);
        g.setColour (col::ink);
        g.drawText (hint, sticker.withTrimmedRight (4).withTrimmedBottom (4), juce::Justification::centred, false);
    }
}

// =================================================================== Editor
VokoEditor::VokoEditor (VokoProcessor& p) : AudioProcessorEditor (p), proc (p)
{
    setLookAndFeel (&lnf);
    content.setLookAndFeel (&lnf);
    addAndMakeVisible (content);

    auto& s = proc.apvts;

    carrierSel = std::make_unique<Segmented> (*s.getParameter (ParamIDs::carrier),
                                              juce::StringArray { "MIDI", "Auto", "Drone", "Sidechain" }, col::pink);
    waveSel = std::make_unique<Segmented> (*s.getParameter (ParamIDs::wave),
                                           juce::StringArray { "Saw", "Square", "Super" }, col::blue);
    content.addAndMakeVisible (*carrierSel);
    content.addAndMakeVisible (*waveSel);

    keyBox.addItemList ({ "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" }, 1);
    keyAttach = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment> (s, ParamIDs::key, keyBox);
    keyBox.setTooltip ("Root note of the drone chord (root + octave below + fifth).");
    content.addAndMakeVisible (keyBox);

    for (int i = 0; i < proc.getNumPrograms(); ++i)
        presetBox.addItem (proc.getProgramName (i), i + 1);
    presetBox.onChange = [this]
    {
        const int idx = presetBox.getSelectedId() - 1;
        if (idx >= 0 && idx != proc.getCurrentProgram())
        {
            proc.setCurrentProgram (idx);
            lastProgram = idx;
        }
    };
    prevBtn.onClick = [this]
    {
        const int n = proc.getNumPrograms();
        proc.setCurrentProgram ((proc.getCurrentProgram() + n - 1) % n);
        refreshPresetBox();
    };
    nextBtn.onClick = [this]
    {
        proc.setCurrentProgram ((proc.getCurrentProgram() + 1) % proc.getNumPrograms());
        refreshPresetBox();
    };
    content.addAndMakeVisible (presetBox);
    content.addAndMakeVisible (prevBtn);
    content.addAndMakeVisible (nextBtn);
    refreshPresetBox();

    content.addAndMakeVisible (display);

    struct K { const char* id; const char* name; juce::Colour c; const char* tip; };
    const K ks[] = {
        { ParamIDs::bands,     "BANDS",     col::pink,   "Number of filter bands. Fewer = robotic, more = intelligible." },
        { ParamIDs::formant,   "FORMANT",   col::pink,   "Shifts the vocal character down (bigger) or up (smaller) without changing pitch." },
        { ParamIDs::attack,    "ATTACK",    col::pink,   "How fast the vocoder follows the voice. Low = punchy consonants." },
        { ParamIDs::release,   "RELEASE",   col::pink,   "How long each band rings out. High = smooth, legato pad." },
        { ParamIDs::sibilance, "SIBILANCE", col::pink,   "Brings back S / T / F / CH sounds that a synth carrier can't make." },
        { ParamIDs::width,     "WIDTH",     col::lilac,  "Spreads alternating bands left / right." },
        { ParamIDs::gate,      "GATE",      col::lilac,  "Silences background noise / room hiss between words." },
        { ParamIDs::mix,       "MIX",       col::lilac,  "Blend of vocoded signal (100%) and dry voice (0%)." },
        { ParamIDs::output,    "OUTPUT",    col::lilac,  "Output level. Double-click any knob to reset it." },
    };
    for (auto& k : ks)
        content.addAndMakeVisible (knobs.add (new KnobCard (s, k.id, k.name, k.c, k.tip)));

    content.sendLookAndFeelChange();   // children were built before joining the styled tree

    setResizable (true, true);
    setResizeLimits (W * 6 / 10, H * 6 / 10, W * 2, H * 2);
    if (auto* c = getConstrainer())
        c->setFixedAspectRatio ((double) W / H);
    setSize (W, H);
    startTimerHz (30);
}

VokoEditor::~VokoEditor()
{
    stopTimer();
    content.setLookAndFeel (nullptr);
    setLookAndFeel (nullptr);
}

void VokoEditor::paint (juce::Graphics& g) { g.fillAll (col::paper); }

void VokoEditor::resized()
{
    const float scale = (float) getWidth() / (float) W;
    content.setBounds (0, 0, W, H);
    content.setTransform (juce::AffineTransform::scale (scale));
}

void VokoEditor::layoutContent()
{
    const int m = 24;
    headerArea = { m, 18, W - 2 * m, 86 };
    {
        auto r = headerArea.withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow).reduced (18, 16);
        nextBtn.setBounds (r.removeFromRight (50));
        r.removeFromRight (10);
        presetBox.setBounds (r.removeFromRight (230));
        r.removeFromRight (10);
        prevBtn.setBounds (r.removeFromRight (50));
    }

    const int rowY = 126, rowH = 108;
    carrierCard = { m, rowY, 520, rowH };
    waveCard    = { m + 536, rowY, 280, rowH };
    keyCard     = { m + 832, rowY, W - 2 * m - 832, rowH };
    auto inner = [] (juce::Rectangle<int> card)
    {
        return card.withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow)
                   .withTrimmedTop (32).reduced (14, 12);
    };
    carrierSel->setBounds (inner (carrierCard));
    waveSel->setBounds (inner (waveCard));
    keyBox.setBounds (inner (keyCard));

    display.setBounds (m, 256, W - 2 * m, 184);

    const int tagY = 456, knobY = 484, knobH = 160, gap = 8, groupGap = 22;
    const int unit = (W - 2 * m - groupGap - gap * 7) / 9;
    voiceGroup = { m, tagY, unit * 5 + gap * 4, 22 };
    outGroup   = { voiceGroup.getRight() + groupGap, tagY, unit * 4 + gap * 3, 22 };
    for (int i = 0; i < knobs.size(); ++i)
    {
        const int x = i < 5 ? m + i * (unit + gap)
                            : outGroup.getX() + (i - 5) * (unit + gap);
        knobs[i]->setBounds (x, knobY, unit, knobH);
    }
    footer = { m, H - 22, W - 2 * m, 18 };
}

void VokoEditor::paintContent (juce::Graphics& g)
{
    g.fillAll (col::paper);

    // dotted paper texture, very brutal-print
    g.setColour (col::ink.withAlpha (0.07f));
    for (int y = 8; y < H; y += 16)
        for (int x = 8; x < W; x += 16)
            g.fillRect (x, y, 2, 2);

    // header
    box (g, headerArea.toFloat(), col::yellow);
    auto h = headerArea.withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow).reduced (22, 0);
    g.setColour (col::ink);
    g.setFont (font (62.0f));
    const juce::String logo ("VOKO");
    g.drawText (logo, h.removeFromLeft (200), juce::Justification::centredLeft, false);
    auto tag = juce::Rectangle<float> ((float) h.getX() - 20.0f, (float) h.getCentreY() - 16.0f, 150.0f, 32.0f);
    g.fillRect (tag);
    g.setColour (col::yellow);
    g.setFont (mono (15.0f));
    g.drawText ("VOCODER/1.0", tag, juce::Justification::centred, false);

    // routing cards
    auto card = [&g] (juce::Rectangle<int> r, const juce::String& title, const juce::String& sub)
    {
        box (g, r.toFloat(), col::white);
        auto f = r.withTrimmedRight ((int) shadow).withTrimmedBottom ((int) shadow);
        auto head = f.removeFromTop (30).reduced (14, 0);
        g.setColour (col::ink);
        g.setFont (font (15.0f));
        g.drawText (title, head, juce::Justification::centredLeft, false);
        g.setFont (mono (11.0f));
        g.setColour (col::ink.withAlpha (0.55f));
        g.drawText (sub, head, juce::Justification::centredRight, false);
    };
    card (carrierCard, "1. CARRIER", "what plays the notes");
    card (waveCard, "2. SYNTH WAVE", "synth modes");
    card (keyCard, "KEY", "drone");

    // group tags
    auto groupTag = [&g] (juce::Rectangle<int> r, const juce::String& t, juce::Colour c)
    {
        g.setColour (col::ink);
        g.fillRect (r.withWidth (130));
        g.setColour (c);
        g.setFont (mono (13.0f));
        g.drawText (t, r.withWidth (130), juce::Justification::centred, false);
        g.setColour (col::ink);
        g.fillRect (r.getX() + 130, r.getCentreY() - 1, r.getWidth() - 130, 3);
    };
    groupTag (voiceGroup, "3. VOICE", col::pink);
    groupTag (outGroup, "4. OUTPUT", col::lilac);

    g.setColour (col::ink.withAlpha (0.6f));
    g.setFont (mono (12.0f));
    g.drawText ("MAIN INPUT = VOICE OR WHOLE PROD   |   AUTO = SYNTH FOLLOWS THE CHORDS   |   DOUBLE-CLICK = RESET",
                footer, juce::Justification::centred, false);
}

void VokoEditor::refreshPresetBox()
{
    lastProgram = proc.getCurrentProgram();
    presetBox.setSelectedId (lastProgram + 1, juce::dontSendNotification);
}

void VokoEditor::timerCallback()
{
    if (proc.getCurrentProgram() != lastProgram)
        refreshPresetBox();

    const int mode = carrierSel->getIndex();
    waveSel->setEnabled (mode != VokoProcessor::Sidechain);
    keyBox.setEnabled (mode == VokoProcessor::Drone);

    juce::String hint;
    if (mode == VokoProcessor::MidiSynth && ! proc.synthPlaying.load())
        hint = "PLAY MIDI NOTES  -  OR PICK AUTO / DRONE";
    else if (mode == VokoProcessor::AutoChords && proc.detectedChord.load() < 0)
        hint = "LISTENING FOR CHORDS...";
    else if (mode == VokoProcessor::Sidechain && proc.carrierLevel.load() < 1.0e-4f)
        hint = "NO SIDECHAIN SIGNAL  -  ROUTE A SYNTH TO 'CARRIER'";
    else if (proc.inputLevel.load() < 1.0e-4f)
        hint = "WAITING FOR A VOICE ON THE MAIN INPUT";
    display.setHint (hint);
    display.repaint();
}
