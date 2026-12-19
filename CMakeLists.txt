cmake_minimum_required(VERSION 3.22)
project(VOKO VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_OSX_DEPLOYMENT_TARGET "10.13" CACHE STRING "")

option(VOKO_BUILD_TESTS "Build the offline DSP test runner" ON)

# JUCE 8 (AGPLv3 / commercial). Pass -DFETCHCONTENT_SOURCE_DIR_JUCE=/path/to/JUCE to use a local copy.
include(FetchContent)
FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 8.0.4
    GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(JUCE)

set(VOKO_FORMATS VST3 Standalone)
if(APPLE)
    list(APPEND VOKO_FORMATS AU)
endif()

juce_add_plugin(Voko
    COMPANY_NAME "Voko Audio"
    BUNDLE_ID com.vokoaudio.voko
    PRODUCT_NAME "VOKO"
    PLUGIN_MANUFACTURER_CODE Vkoa
    PLUGIN_CODE Vko1
    FORMATS ${VOKO_FORMATS}
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS FALSE
    COPY_PLUGIN_AFTER_BUILD FALSE
    VST3_CATEGORIES Fx
    AU_MAIN_TYPE kAudioUnitType_MusicEffect)

target_sources(Voko PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp)

target_compile_definitions(Voko PUBLIC
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    JUCE_DISPLAY_SPLASH_SCREEN=0)

target_link_libraries(Voko
    PRIVATE
        juce::juce_audio_utils
        juce::juce_dsp
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags)

option(VOKO_BUILD_RENDER "Build the voko-render command-line tool" ON)
if(VOKO_BUILD_RENDER)
    juce_add_console_app(VokoRender PRODUCT_NAME "voko-render")
    target_sources(VokoRender PRIVATE tools/VokoRender.cpp)
    set_target_properties(VokoRender PROPERTIES OUTPUT_NAME "voko-render")
    target_compile_definitions(VokoRender PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0)
    target_link_libraries(VokoRender PRIVATE Voko juce::juce_audio_utils juce::juce_dsp juce::juce_recommended_config_flags)
endif()

if(VOKO_BUILD_TESTS)
    juce_add_console_app(VokoTests PRODUCT_NAME "VokoTests")
    target_sources(VokoTests PRIVATE tests/VokoTests.cpp)
    target_compile_definitions(VokoTests PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0)
    target_link_libraries(VokoTests PRIVATE Voko juce::juce_audio_utils juce::juce_dsp juce::juce_recommended_config_flags)
endif()
