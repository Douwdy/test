#pragma once

// Neo-brutalist look: flat loud colours, thick black outlines, hard offset shadows,
// heavy uppercase type, zero gradients, zero blur.

#include <juce_gui_basics/juce_gui_basics.h>

namespace brutal
{
    namespace col
    {
        const juce::Colour paper  { 0xfff3eee3 };
        const juce::Colour ink    { 0xff111111 };
        const juce::Colour white  { 0xffffffff };
        const juce::Colour yellow { 0xffffd400 };
        const juce::Colour pink   { 0xffff4f9a };
        const juce::Colour blue   { 0xff3d7bff };
        const juce::Colour green  { 0xff2bd97a };
        const juce::Colour orange { 0xffff7a1a };
        const juce::Colour lilac  { 0xffb69cff };
        const juce::Colour muted  { 0xffcfc9bc };
    }

    constexpr float stroke = 3.0f;
    constexpr float shadow = 5.0f;

    inline juce::Font font (float size, bool bold = true)
    {
        return juce::Font (juce::FontOptions (juce::Font::getDefaultSansSerifFontName(), size,
                                              bold ? juce::Font::bold : juce::Font::plain));
    }

    inline juce::Font mono (float size)
    {
        return juce::Font (juce::FontOptions (juce::Font::getDefaultMonospacedFontName(), size, juce::Font::bold));
    }

    /** Box with hard shadow. `pressed` moves the face onto the shadow. */
    inline void box (juce::Graphics& g, juce::Rectangle<float> r, juce::Colour fill,
                     bool pressed = false, float sh = shadow)
    {
        auto face = r.withTrimmedRight (sh).withTrimmedBottom (sh);
        if (pressed)
            face = face.translated (sh, sh);
        else
        {
            g.setColour (col::ink);
            g.fillRect (face.translated (sh, sh));
        }
        g.setColour (fill);
        g.fillRect (face);
        g.setColour (col::ink);
        g.drawRect (face, stroke);
    }

    class LookAndFeel : public juce::LookAndFeel_V4
    {
    public:
        LookAndFeel()
        {
            setColour (juce::ResizableWindow::backgroundColourId, col::paper);
            setColour (juce::Slider::textBoxTextColourId, col::white);
            setColour (juce::Slider::textBoxOutlineColourId, col::ink);
            setColour (juce::Slider::textBoxBackgroundColourId, col::ink);
            setColour (juce::Slider::textBoxHighlightColourId, col::yellow);
            setColour (juce::Label::textColourId, col::ink);
            setColour (juce::TextEditor::textColourId, col::ink);
            setColour (juce::TextEditor::highlightColourId, col::yellow);
            setColour (juce::TextEditor::highlightedTextColourId, col::ink);
            setColour (juce::CaretComponent::caretColourId, col::ink);
            setColour (juce::ComboBox::textColourId, col::ink);
            setColour (juce::PopupMenu::backgroundColourId, col::white);
            setColour (juce::PopupMenu::textColourId, col::ink);
            setColour (juce::PopupMenu::highlightedBackgroundColourId, col::yellow);
            setColour (juce::PopupMenu::highlightedTextColourId, col::ink);
            setColour (juce::TextButton::textColourOffId, col::ink);
            setColour (juce::TextButton::textColourOnId, col::ink);
        }

        // ---------------------------------------------------------------- knobs
        void drawRotarySlider (juce::Graphics& g, int x, int y, int w, int h, float pos,
                               float start, float end, juce::Slider& s) override
        {
            const auto accent = s.findColour (juce::Slider::rotarySliderFillColourId);
            const float size = (float) juce::jmin (w, h) - 10.0f;
            auto r = juce::Rectangle<float> (size, size).withCentre ({ x + w * 0.5f, y + h * 0.5f });
            const auto c = r.getCentre();
            const float rad = size * 0.5f;
            const float angle = start + pos * (end - start);

            // hard shadow
            g.setColour (col::ink);
            g.fillEllipse (r.translated (4.0f, 4.0f));

            // face
            g.setColour (s.isEnabled() ? col::white : col::muted);
            g.fillEllipse (r);

            // value track (thick ring)
            const float ringR = rad - 9.0f;
            juce::Path track, value;
            track.addCentredArc (c.x, c.y, ringR, ringR, 0.0f, start, end, true);
            value.addCentredArc (c.x, c.y, ringR, ringR, 0.0f, start, angle, true);
            g.setColour (col::muted);
            g.strokePath (track, juce::PathStrokeType (8.0f, juce::PathStrokeType::mitered, juce::PathStrokeType::butt));
            g.setColour (s.isEnabled() ? accent : col::ink.withAlpha (0.3f));
            g.strokePath (value, juce::PathStrokeType (8.0f, juce::PathStrokeType::mitered, juce::PathStrokeType::butt));

            // outline
            g.setColour (col::ink);
            g.drawEllipse (r, stroke);

            // pointer: a fat bar
            juce::Path p;
            p.addRectangle (-3.5f, -rad + 4.0f, 7.0f, rad * 0.62f);
            g.fillPath (p, juce::AffineTransform::rotation (angle).translated (c));
            g.fillEllipse (juce::Rectangle<float> (12.0f, 12.0f).withCentre (c));
        }

        juce::Label* createSliderTextBox (juce::Slider& s) override
        {
            auto* l = LookAndFeel_V4::createSliderTextBox (s);
            l->setFont (mono (14.0f));
            l->setJustificationType (juce::Justification::centred);
            l->setColour (juce::Label::outlineWhenEditingColourId, col::ink);
            l->setColour (juce::Label::backgroundWhenEditingColourId, col::white);
            return l;
        }

        // ---------------------------------------------------------------- buttons
        void drawButtonBackground (juce::Graphics& g, juce::Button& b, const juce::Colour&,
                                   bool over, bool down) override
        {
            const bool on = b.getToggleState();
            auto fill = on ? b.findColour (juce::TextButton::buttonOnColourId) : col::white;
            if (! b.isEnabled()) fill = col::muted;
            else if (over && ! on) fill = fill.overlaidWith (col::yellow.withAlpha (0.35f));
            box (g, b.getLocalBounds().toFloat(), fill, on || down, 4.0f);
        }

        void drawButtonText (juce::Graphics& g, juce::TextButton& b, bool, bool down) override
        {
            const bool pressed = b.getToggleState() || down;
            auto r = b.getLocalBounds().toFloat().withTrimmedRight (4.0f).withTrimmedBottom (4.0f);
            if (pressed) r = r.translated (4.0f, 4.0f);
            g.setColour (b.isEnabled() ? col::ink : col::ink.withAlpha (0.4f));
            auto f = font (juce::jmin (18.0f, r.getHeight() * 0.45f));
            const auto text = b.getButtonText().toUpperCase();
            const float tw = juce::GlyphArrangement::getStringWidth (f, text);
            if (tw > r.getWidth() - 12.0f)   // shrink to fit, never truncate
                f = f.withHeight (f.getHeight() * (r.getWidth() - 12.0f) / tw);
            g.setFont (f);
            g.drawText (b.getButtonText().toUpperCase(), r, juce::Justification::centred, false);
        }

        // ---------------------------------------------------------------- combo
        void drawComboBox (juce::Graphics& g, int w, int h, bool, int, int, int, int, juce::ComboBox& cb) override
        {
            auto r = juce::Rectangle<float> (0, 0, (float) w, (float) h);
            box (g, r, cb.isEnabled() ? col::white : col::muted, false, 4.0f);
            auto face = r.withTrimmedRight (4.0f).withTrimmedBottom (4.0f);
            auto arrowZone = face.removeFromRight (face.getHeight());
            g.setColour (col::ink);
            g.fillRect (arrowZone.getX(), arrowZone.getY(), stroke, arrowZone.getHeight());
            juce::Path tri;
            const auto c = arrowZone.getCentre();
            tri.addTriangle (c.x - 7, c.y - 4, c.x + 7, c.y - 4, c.x, c.y + 5);
            g.fillPath (tri);
        }

        juce::Font getComboBoxFont (juce::ComboBox&) override { return font (17.0f); }

        void positionComboBoxText (juce::ComboBox& cb, juce::Label& l) override
        {
            l.setBounds (10, 2, cb.getWidth() - cb.getHeight() - 14, cb.getHeight() - 8);
            l.setFont (getComboBoxFont (cb));
        }

        juce::Font getPopupMenuFont() override { return font (17.0f); }

        void drawPopupMenuBackground (juce::Graphics& g, int w, int h) override
        {
            g.fillAll (col::white);
            g.setColour (col::ink);
            g.drawRect (0, 0, w, h, 3);
        }
    };
}
