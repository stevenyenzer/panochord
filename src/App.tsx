import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import * as React from "react";
import { HarmonyEngine } from "./audio/HarmonyEngine";
import { DIATONIC_QUALITIES, type SuggestionInfo } from "./data/musicTheoryConstants";
import './App.css';

// Note frequencies moved to HarmonyEngine
/* Note frequencies moved to HarmonyEngine
const noteFrequencies: Record<string, number> = {
  C3: 130.81, "C#3": 138.59, D3: 146.83, "D#3": 155.56, E3: 164.81,
  F3: 174.61, "F#3": 185.0, G3: 196.0, "G#3": 207.65, A3: 220.0,
  "A#3": 233.08, B3: 246.94,
  C4: 261.63, "C#4": 277.18, D4: 293.66, "D#4": 311.13, E4: 329.63,
  F4: 349.23, "F#4": 369.99, G4: 392.0, "G#4": 415.3, A4: 440.0,
  "A#4": 466.16, B4: 493.88,
  C5: 523.25, "C#5": 554.37, D5: 587.33, "D#5": 622.25, E5: 659.25,
  F5: 698.46, "F#5": 739.99, G5: 783.99, "G#5": 830.61, A5: 880.0,
  "A#5": 932.33, B5: 987.77,
};
*/

// Dev-only logging helpers — stripped to no-ops in production builds
const isDev = import.meta.env.DEV;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const devLog = isDev ? (...args: any[]) => console.log(...args) : () => {};

const semitones = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const roots = [...semitones];

// ============ ENHARMONIC SPELLING (display layer only) ============
// The internal representation is sharp-only — every lookup table (semitones,
// chord voicings, note frequencies, the HarmonyEngine) depends on it. Respelling
// happens purely on the way to the screen.

// In a flat key, every sharp accidental is respelled as its flat equivalent.
const FLAT_SPELLINGS: Record<string, string> = {
  "C#": "Db",
  "D#": "Eb",
  "F#": "Gb",
  "G#": "Ab",
  "A#": "Bb"
};

// Keys notated with flats, by internal (sharp) name.
// F# is deliberately treated as a sharp key: F# major (6 sharps) is far more
// common in songwriting than Gb major, and spelling it flat would render Cb as
// a second B-named note.
const FLAT_KEYS = new Set(["F", "A#", "D#", "G#", "C#"]);

// How each key is labelled in the key selector. Users expect Eb, not D#.
const KEY_DISPLAY_NAMES: Record<string, string> = {
  "C#": "Db",
  "D#": "Eb",
  "G#": "Ab",
  "A#": "Bb"
};

// Split a chord symbol into its root and quality suffix.
function splitChordSymbol(chordSymbol: string): { root: string; quality: string } {
  const root = chordSymbol.length >= 2 && (chordSymbol[1] === '#' || chordSymbol[1] === 'b')
    ? chordSymbol.substring(0, 2)
    : chordSymbol[0];
  return { root, quality: chordSymbol.slice(root.length) };
}

// Get the proper enharmonic spelling for a note in a given key.
function getEnharmonicSpelling(note: string, keyRoot: string): string {
  if (!FLAT_KEYS.has(keyRoot)) return note;
  return FLAT_SPELLINGS[note] || note;
}

// Respell a whole chord symbol for display, e.g. ("A#min", "D#") -> "Bbmin".
function getChordSymbolInKey(chordSymbol: string, keyRoot: string): string {
  const { root, quality } = splitChordSymbol(chordSymbol);
  return getEnharmonicSpelling(root, keyRoot) + quality;
}

// Label for a key in the selector, e.g. "D#" -> "Eb".
function getKeyDisplayName(keyRoot: string): string {
  return KEY_DISPLAY_NAMES[keyRoot] || keyRoot;
}

// Helper function to check if a chord is diatonic (both root AND quality) in the current key.
// Reads the shared DIATONIC_QUALITIES table, the same one the suggestion engine
// uses, so "In Key" brightness and the engine's suggestions cannot disagree.
function isChordDiatonic(
  chordName: string,
  keyRoot: string,
  mode: "major" | "minor",
  scaleMode: "natural" | "harmonic"
): boolean {
  const { root: chordRoot, quality } = splitChordSymbol(chordName);

  // Get the appropriate scale based on mode
  const keyIndex = semitones.indexOf(keyRoot);
  const scale = mode === "major" ? majorScale :
                (scaleMode === "harmonic" ? harmonicMinorScale : minorScale);

  // Calculate chromatic distance from key root
  const chordIndex = semitones.indexOf(chordRoot);
  const chromaticDistance = (chordIndex - keyIndex + 12) % 12;

  // First check: is the root in the scale?
  const scaleDegreeIndex = scale.indexOf(chromaticDistance);
  if (scaleDegreeIndex === -1) return false; // Root not in scale

  // Second check: is the quality diatonic on that scale degree?
  const modeKey = mode === "major" ? "major" :
                  (scaleMode === "harmonic" ? "harmonic-minor" : "minor");

  return (DIATONIC_QUALITIES[modeKey]?.[scaleDegreeIndex + 1] || []).includes(quality);
}

// chord suffixes under each roman numeral
const chordTypes = ["", "min", "7", "maj7", "m7", "dim", "aug", "sus2", "sus4", "9"];

// roman numeral mappings
const romanNumeralsMajor = ["I", "ii", "iii", "IV", "V", "vi", "vii°"];
const romanNumeralsMinor = ["i", "ii°", "III", "iv", "v", "VI", "VII"];
// const romanNumeralsHarmonicMinor = ["i", "ii°", "III+", "iv", "V", "VI", "vii°"]; // Unused with chromatic integration

// scale degrees for major and natural minor
const majorScale = [0, 2, 4, 5, 7, 9, 11];
const minorScale = [0, 2, 3, 5, 7, 8, 10]; // Natural minor
const harmonicMinorScale = [0, 2, 3, 5, 7, 8, 11]; // Raised 7th

// chord voicings
const chordVoicings: Record<string, string[]> = {};

function buildChord(root: string, quality: string): string[] {
  const intervals: Record<string, number[]> = {
    "": [0, 4, 7],
    min: [0, 3, 7],
    "7": [0, 4, 7, 10],
    maj7: [0, 4, 7, 11],
    m7: [0, 3, 7, 10],
    dim: [0, 3, 6],
    aug: [0, 4, 8],
    sus2: [0, 2, 7],
    sus4: [0, 5, 7],
    "9": [0, 4, 7, 10, 14],
  };

  const rootIndex = semitones.indexOf(root);
  const steps = intervals[quality];
  if (!steps) return [];

  return steps.map((s) => {
    const pitchIndex = rootIndex + s;
    const octaveShift = Math.floor(pitchIndex / 12);
    const noteName = semitones[pitchIndex % 12];
    const octave = 3 + octaveShift;
    return noteName + octave;
  });
}

roots.forEach((root) => {
  chordTypes.forEach((suffix) => {
    const notes = buildChord(root, suffix);
    if (notes.length) {
      chordVoicings[root + (suffix === "" ? "" : suffix)] = notes;
    }
  });
});

// Define all 12 chromatic roots with their relationships to the key
interface ChromaticChordInfo {
  root: string;
  isDiatonic: boolean;
  scaleDegree?: number; // 1-7 for diatonic
  romanNumeral?: string; // Only for diatonic/borrowed
  borrowedFrom?: "parallel_minor" | "parallel_major" | "neapolitan";
  chromaticFunction?: "passing" | "approach" | "substitution" | "secondary_dominant";
  secondaryDominantOf?: number; // Scale degree this is a secondary dominant of (e.g., 5 for V/V)
}

// Helper to generate chromatic mapping for any key
function generateChromaticMapping(keyRoot: string, mode: "major" | "minor"): ChromaticChordInfo[] {
  const keyIndex = semitones.indexOf(keyRoot);
  const scale = mode === "major" ? majorScale : minorScale;

  return semitones.map((root, i) => {
    const chromaticDistance = (i - keyIndex + 12) % 12;
    const scaleDegreeIndex = scale.indexOf(chromaticDistance);
    const isDiatonic = scaleDegreeIndex !== -1;

    let borrowedFrom: ChromaticChordInfo["borrowedFrom"] = undefined;
    let chromaticFunction: ChromaticChordInfo["chromaticFunction"] = undefined;
    let secondaryDominantOf: number | undefined = undefined;

    if (!isDiatonic) {
      // Check for secondary dominants first (dominant 7th chords resolving to diatonic chords)
      // Secondary dominant is a perfect 5th above (7 semitones) a diatonic scale degree
      const targetDegree = (chromaticDistance + 7) % 12;
      const targetScaleDegreeIndex = scale.indexOf(targetDegree);
      if (targetScaleDegreeIndex !== -1 && targetScaleDegreeIndex !== 0) {
        // This is a potential secondary dominant (e.g., D7 in C major = V/V)
        chromaticFunction = "secondary_dominant";
        borrowedFrom = undefined; // Secondary dominants aren't technically borrowed
        secondaryDominantOf = targetScaleDegreeIndex + 1;
      }
      // Check if it's a common borrowed chord
      else if (mode === "major") {
        if (chromaticDistance === 1) borrowedFrom = "neapolitan"; // bII (Neapolitan sixth)
        else if (chromaticDistance === 3) borrowedFrom = "parallel_minor"; // bIII
        else if (chromaticDistance === 5) borrowedFrom = "parallel_minor"; // iv (minor subdominant)
        else if (chromaticDistance === 8) borrowedFrom = "parallel_minor"; // bVI
        else if (chromaticDistance === 10) borrowedFrom = "parallel_minor"; // bVII
        else chromaticFunction = "passing";
      } else {
        if (chromaticDistance === 2) borrowedFrom = "parallel_major"; // II (major supertonic)
        else if (chromaticDistance === 4) borrowedFrom = "parallel_major"; // III
        else if (chromaticDistance === 5) borrowedFrom = "parallel_major"; // IV (major subdominant)
        else if (chromaticDistance === 9) borrowedFrom = "parallel_major"; // VI (natural/major)
        else chromaticFunction = "passing";
      }
    }

    return {
      root,
      isDiatonic,
      scaleDegree: isDiatonic ? scaleDegreeIndex + 1 : undefined,
      romanNumeral: isDiatonic ?
        (mode === "major" ? romanNumeralsMajor[scaleDegreeIndex] : romanNumeralsMinor[scaleDegreeIndex])
        : undefined,
      borrowedFrom,
      chromaticFunction,
      secondaryDominantOf
    };
  });
}

// Helper function to get visible roots based on display mode
function getVisibleRoots(
  keyRoot: string,
  mode: "major" | "minor",
  scaleMode: "natural" | "harmonic",
  displayMode: "some" | "more" | "all"
): string[] {
  if (displayMode === "all") {
    return semitones; // All 12 roots
  }

  const keyIndex = semitones.indexOf(keyRoot);
  const scale = mode === "major" ? majorScale :
                (scaleMode === "harmonic" ? harmonicMinorScale : minorScale);

  // Get diatonic roots
  const diatonicRoots = scale.map(interval => {
    const noteIndex = (keyIndex + interval) % 12;
    return semitones[noteIndex];
  });

  if (displayMode === "some") {
    // "Some" mode - diatonic + essential borrowed (8-10 roots)
    const essentialBorrowed: string[] = [];

    if (mode === "major") {
      // ♭VII - rock/pop essential (e.g., C major gets Bb)
      essentialBorrowed.push(semitones[(keyIndex + 10) % 12]);
    } else {
      // For natural minor, add major V (dominant function from harmonic minor)
      if (scaleMode === "natural") {
        const dominantRoot = semitones[(keyIndex + 7) % 12];
        if (!diatonicRoots.includes(dominantRoot)) {
          essentialBorrowed.push(dominantRoot);
        }
      }

      // Major IV (borrowed from parallel major) - common in pop
      const fourthDegree = semitones[(keyIndex + 5) % 12];
      if (!diatonicRoots.includes(fourthDegree)) {
        essentialBorrowed.push(fourthDegree);
      }
    }

    const allRoots = [...new Set([...diatonicRoots, ...essentialBorrowed])];
    return allRoots.sort((a, b) => semitones.indexOf(a) - semitones.indexOf(b));
  } else {
    // "More" mode - diatonic + common borrowed chords (9-11 roots)
    const commonBorrowed: string[] = [];

    if (mode === "major") {
      // Add common borrowed chords from parallel minor
      commonBorrowed.push(semitones[(keyIndex + 10) % 12]); // ♭VII
      commonBorrowed.push(semitones[(keyIndex + 8) % 12]);  // ♭VI
      commonBorrowed.push(semitones[(keyIndex + 3) % 12]);  // ♭III
    } else {
      // Add common borrowed chords from parallel major
      if (scaleMode === "natural") {
        const dominantRoot = semitones[(keyIndex + 7) % 12];
        if (!diatonicRoots.includes(dominantRoot)) {
          commonBorrowed.push(dominantRoot); // V (major)
        }
      }
      commonBorrowed.push(semitones[(keyIndex + 5) % 12]);  // IV (major)
      commonBorrowed.push(semitones[(keyIndex + 9) % 12]);  // VI (major)
    }

    const allRoots = [...new Set([...diatonicRoots, ...commonBorrowed])];
    return allRoots.sort((a, b) => semitones.indexOf(a) - semitones.indexOf(b));
  }
}

// Audio context management moved to HarmonyEngine
/*
let audioContext: AudioContext | null = null;
let isAudioInitialized = false;
let contextCreationTime = 0;
let lastAudioPlayTime = 0;

const MAX_CONTEXT_AGE = 2 * 60 * 1000;
const MAX_SILENCE_TIME = 1.5 * 60 * 1000;
*/

// function shouldRecreateContext(): boolean { // moved to HarmonyEngine
/*
  if (!audioContext) return true;
  
  const now = Date.now();
  
  // Recreate if context is too old
  if (now - contextCreationTime > MAX_CONTEXT_AGE) {
    devLog('🔄 AudioContext is old, will recreate');
    return true;
  }
  
  // Recreate if too much time has passed since last audio play
  if (lastAudioPlayTime > 0 && now - lastAudioPlayTime > MAX_SILENCE_TIME) {
    devLog('🔄 AudioContext inactive too long, will recreate');
    return true;
  }
  
  // Recreate if context is in a bad state
  if (audioContext.state === 'closed') {
    devLog('🔄 AudioContext in bad state:', audioContext.state);
    return true;
  }
  
  return false;
}
*/

// async function getAudioContext(): Promise<AudioContext> { // moved to HarmonyEngine
/*
  if (shouldRecreateContext()) {
    // Clean up old context
    if (audioContext && audioContext.state !== 'closed') {
      try {
        await audioContext.close();
      } catch (e) {
        console.warn('⚠️ Error closing old context:', e);
      }
    }
    
    // Create fresh context
    devLog('🆕 Creating new AudioContext');
    audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    contextCreationTime = Date.now();
    isAudioInitialized = false;
  }
  
  return audioContext!;
}
*/

// initializeAudio function moved to HarmonyEngine

// Old playChord function removed - HarmonyEngine handles all audio playback

// Commented out for now - hiding these features
// Manual context refresh function
// async function refreshAudioContext() {
//   devLog('🔄 Manually refreshing audio context...');
//   audioContext = null;
//   isAudioInitialized = false;
//   await initializeAudio();
//   devLog('✅ Audio context refreshed');
// }

// Enhanced diagnostic function
// async function runAudioDiagnostics() {
//   devLog('🔍 === AUDIO DIAGNOSTICS ===');
//
//   try {
//     const ctx = await getAudioContext();
//     devLog('🔍 AudioContext state:', ctx.state);
//     devLog('🔍 AudioContext currentTime:', ctx.currentTime);
//     devLog('🔍 AudioContext sampleRate:', ctx.sampleRate);
//     devLog('🔍 AudioContext baseLatency:', ctx.baseLatency);
//     devLog('🔍 AudioContext outputLatency:', ctx.outputLatency);
//     devLog('🔍 Destination maxChannelCount:', ctx.destination.maxChannelCount);
//     devLog('🔍 Destination channelCount:', ctx.destination.channelCount);
//     devLog('🔍 Destination channelCountMode:', ctx.destination.channelCountMode);
//     devLog('🔍 Context age:', Date.now() - contextCreationTime, 'ms');
//     devLog('🔍 Last audio play:', lastAudioPlayTime > 0 ? Date.now() - lastAudioPlayTime + 'ms ago' : 'never');
//     devLog('🔍 Browser:', navigator.userAgent.includes('Safari') ? 'Safari' : 'Other');
//
//     // Test with an audible tone
//     devLog('🔍 Playing test tone...');
//     const testOsc = ctx.createOscillator();
//     const testGain = ctx.createGain();
//
//     testOsc.frequency.setValueAtTime(440, ctx.currentTime); // A4
//     testGain.gain.setValueAtTime(0.1, ctx.currentTime);
//     testGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1);
//
//     testOsc.connect(testGain).connect(ctx.destination);
//     testOsc.start(ctx.currentTime);
//     testOsc.stop(ctx.currentTime + 1);
//
//     devLog('🔍 Test tone should play for 1 second');
//     devLog('🔍 === END DIAGNOSTICS ===');
//
//   } catch (error) {
//     console.error('🔍 Diagnostics failed:', error);
//   }
// }

// Safari-specific visibility change handler
// Safari visibility handling moved to HarmonyEngine

// Keep audio playback octaves unchanged - create separate display voicing
function getDisplayVoicing(chord: string): string[] {
  const playbackNotes = chordVoicings[chord];
  if (!playbackNotes) return [];
  return playbackNotes.map(note => {
    const noteName = note.slice(0, -1);
    const octave = parseInt(note.slice(-1)) + 1; // Display one octave higher
    return noteName + octave;
  });
}

// Function to convert note names to VexFlow format - no transposition
function noteToVexFlow(note: string): string {
  // Convert from our format (e.g., "C#4") to VexFlow format (e.g., "c#/4")
  const noteName = note.slice(0, -1).toLowerCase(); // Remove octave, make lowercase
  const octave = note.slice(-1); // No +1 here - use actual octave
  return `${noteName}/${octave}`;
}

// Function to create staff notation for a chord with dynamic import
async function createChordStaff(container: HTMLDivElement, chordNotes: string[]): Promise<void> {
  if (!container || chordNotes.length === 0) return;

  // Clear previous content and show loading
  while (container.firstChild) container.removeChild(container.firstChild);
  const loadingEl = document.createElement('div');
  loadingEl.style.cssText = 'padding: 8px; font-size: 12px; color: #666;';
  loadingEl.textContent = 'Loading notation...';
  container.appendChild(loadingEl);

  try {
    // Dynamically import VexFlow components
    const VexFlow = await import('vexflow');
    const { Renderer, Stave, StaveNote, Voice, Formatter } = VexFlow;

    // Clear loading message
    while (container.firstChild) container.removeChild(container.firstChild);

    // Create SVG renderer directly
    const renderer = new Renderer(container, Renderer.Backends.SVG);
    renderer.resize(150, 120);
    const context = renderer.getContext();

    // Create stave
    const stave = new Stave(10, 10, 130);
    stave.addClef('treble');
    stave.setContext(context).draw();

    // Convert chord notes to VexFlow format and create notes
    const vexFlowNotes = chordNotes.map(noteToVexFlow);

    // Create a chord (multiple notes at same time)
    const notes = [
      new StaveNote({
        keys: vexFlowNotes,
        duration: 'q'
      })
    ];

    // Create voice and add notes - VexFlow needs proper time signature handling
    const voice = new Voice({ numBeats: 1, beatValue: 4 });
    voice.addTickables(notes);

    // Tell VexFlow to ignore strict timing for single chord display
    voice.setStrict(false);

    // Format and draw
    new Formatter().joinVoices([voice]).format([voice], 100);
    voice.draw(context, stave);
  } catch (error) {
    console.error('Error creating chord staff notation:', error);
    console.error('Error details:', error);
    // Fallback to text display
    while (container.firstChild) container.removeChild(container.firstChild);
    const fallbackEl = document.createElement('div');
    fallbackEl.style.cssText = 'padding: 8px; font-size: 12px; color: #666;';
    fallbackEl.textContent = 'Staff notation unavailable';
    container.appendChild(fallbackEl);
  }
}

// React component for chord staff notation.
// `displayName` is the enharmonically respelled symbol used for the caption;
// `chordSymbol` stays sharp-spelled because it drives the voicing lookup.
function ChordStaffNotation({ chordSymbol, displayName, isVisible }: {
  chordSymbol: string;
  displayName?: string;
  isVisible: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isVisible && chordSymbol && chordVoicings[chordSymbol] && containerRef.current) {
      const notes = getDisplayVoicing(chordSymbol); // Use display voicing for correct octaves
      createChordStaff(containerRef.current, notes);
    }
  }, [chordSymbol, isVisible]);

  if (!isVisible) return null;

  return (
    <div className="absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 bg-white rounded-lg shadow-lg border border-gray-300 p-2 z-10">
      <div className="text-xs text-gray-600 mb-1 text-center">
        {getChordDisplayName(displayName || chordSymbol)}
      </div>
      <div ref={containerRef} className="chord-staff-container"></div>
    </div>
  );
}

// Function to get readable chord name
function getChordDisplayName(chordSymbol: string): string {
  const { root, quality: suffix } = splitChordSymbol(chordSymbol);

  // Map suffixes to readable names
  const suffixNames: Record<string, string> = {
    '': 'major',
    'min': 'minor',
    'm': 'minor',
    '7': 'dominant 7th',
    'maj7': 'major 7th',
    'M7': 'major 7th',
    'm7': 'minor 7th',
    'dim': 'diminished',
    'aug': 'augmented',
    'sus2': 'suspended 2nd',
    'sus4': 'suspended 4th',
    '9': 'dominant 9th'
  };

  const suffixName = suffixNames[suffix] || suffix;
  return `${root} ${suffixName}`;
}

// Performance: Pre-computed chord tone cache moved to HarmonyEngine
// const chordToneCache = new Map<string, string[]>();

// function getChordTones(chord: string): string[] { // moved to HarmonyEngine
/*
  if (chordToneCache.has(chord)) {
    return chordToneCache.get(chord)!;
  }

  const notes = chordVoicings[chord] || [];
  const tones = notes.map(note => note.slice(0, -1)); // Remove octave
  chordToneCache.set(chord, tones);
  return tones;
}

*/



// Remove unused function
// function getChordQuality(chord: string): string {
//   const root = getChordRoot(chord);
//   return chord.substring(root.length);
// }

// function getScaleDegree(chordRoot: string, keyRoot: string, scale: number[]): number { // moved to HarmonyEngine
/*
  const chromaticDistance = (semitones.indexOf(chordRoot) - semitones.indexOf(keyRoot) + 12) % 12;
  const scaleIndex = scale.indexOf(chromaticDistance);
  return scaleIndex !== -1 ? scaleIndex + 1 : -1;
}
*/

// Helper function moved to HarmonyEngine
// function getCommonTonesCount(chord1: string, chord2: string): number {
/*
  const tones1 = getChordTones(chord1);
  const tones2 = getChordTones(chord2);
  return tones1.filter(tone => tones2.includes(tone)).length;
}
*/

// Helper function moved to HarmonyEngine
// function countStepwiseVoiceMovements(chord1: string, chord2: string): number {
/*
  const notes1 = chordVoicings[chord1] || [];
  const notes2 = chordVoicings[chord2] || [];

  let stepwiseCount = 0;
  notes1.forEach(note1 => {
    const pitch1 = semitones.indexOf(note1.slice(0, -1));
    notes2.forEach(note2 => {
      const pitch2 = semitones.indexOf(note2.slice(0, -1));
      const interval = Math.abs(pitch2 - pitch1);
      if (interval === 1 || interval === 2) stepwiseCount++;
    });
  });

  return Math.min(stepwiseCount, 2); // Cap at 2 to avoid over-weighting
}
*/

// Calculate strength/priority of a chord suggestion
// function calculateSuggestionStrength( // moved to HarmonyEngine
/*
  chordName: string,
  suggestionType: string,
  lastChord: string,
  keyRoot: string,
  mode: "major" | "minor",
  scale: number[]
): { score: number; label: string } {
  const chordRoot = getChordRoot(chordName);
  const lastRoot = getChordRoot(lastChord);
  const currentDegree = getScaleDegree(chordRoot, keyRoot, scale);
  const lastDegree = getScaleDegree(lastRoot, keyRoot, scale);

  // Suppress unused parameter warning
  void mode;

  if (suggestionType === "functional") {
    // Primary functional relationships (strongest)
    if (lastDegree === 5 && currentDegree === 1) return { score: 100, label: "V→I" };
    if (lastDegree === 4 && currentDegree === 5) return { score: 95, label: "IV→V" };
    if (lastDegree === 2 && currentDegree === 5) return { score: 90, label: "ii→V" };
    if (lastDegree === 4 && currentDegree === 1) return { score: 85, label: "IV→I" };

    // Secondary functional relationships
    if (lastDegree === 1 && currentDegree === 5) return { score: 70, label: "I→V" };
    if (lastDegree === 1 && currentDegree === 4) return { score: 70, label: "I→IV" };
    if (lastDegree === 6 && currentDegree === 4) return { score: 65, label: "vi→IV" };
    if (lastDegree === 6 && currentDegree === 2) return { score: 65, label: "vi→ii" };
    if (lastDegree === 7 && currentDegree === 1) return { score: 60, label: "vii°→I" };
    if (lastDegree === 3 && currentDegree === 6) return { score: 55, label: "iii→vi" };

    // Default functional
    return { score: 50, label: "" };
  }

  if (suggestionType === "voice-leading") {
    const commonTones = getCommonTonesCount(lastChord, chordName);
    const stepwiseVoices = countStepwiseVoiceMovements(lastChord, chordName);

    // More common tones = higher score
    const baseScore = commonTones * 20;
    // Bonus for stepwise motion in other voices
    const stepwiseBonus = stepwiseVoices * 5;

    return {
      score: baseScore + stepwiseBonus,
      label: `${commonTones}CT`
    };
  }

  if (suggestionType === "chromatic") {
    // Chromatic approaches are moderate strength
    return { score: 40, label: "chr" };
  }

  if (suggestionType === "modal") {
    // Modal interchange is interesting but lower priority
    return { score: 35, label: "modal" };
  }

  return { score: 0, label: "" };
}
*/

// Performance: Pre-compute functional relationships from music theory
// These are the most common and strong harmonic progressions in major and minor keys
// const functionalRelationships = { // moved to HarmonyEngine
/*
  major: [
    [5, 1], [4, 1], [1, 4], [1, 5], [6, 4], [2, 5], // Strong moves: V→I, IV→I, I→IV, I→V, vi→IV, ii→V
    [7, 1], [7, 3], // Leading tone moves: vii°→I, vii°→iii
    [1, 6], [4, 5], [5, 6], [3, 6], [2, 3] // Secondary moves: I→vi, IV→V, V→vi, iii→vi, ii→iii
  ],
  minor: [
    [5, 1], [4, 1], [7, 1], [1, 4], [6, 4], // Strong moves: v→i, iv→i, VII→i, i→iv, VI→iv
    [2, 5], [7, 3], // Additional moves: ii°→v, VII→III
    [1, 6], [1, 7], [4, 5], [1, 3] // Secondary moves: i→VI, i→VII, iv→v, i→III
  ]
} as const;
*/

// function analyzeChordSuggestions( // moved to HarmonyEngine
/*
  recentChords: string[],
  keyRoot: string,
  mode: "major" | "minor",
  scale: number[],
  suggestionCacheRef: React.MutableRefObject<Map<string, Record<string, SuggestionInfo>>>,
  commonTonesCacheRef: React.MutableRefObject<Map<string, number>>
): Record<string, SuggestionInfo> {
  if (recentChords.length === 0) return {};

  devLog('🎯 ANALYZING SUGGESTIONS for:', recentChords, 'in', keyRoot, mode);

  // Create cache key for memoization
  const cacheKey = `${recentChords.join(',')}|${keyRoot}|${mode}`;

  if (suggestionCacheRef.current.has(cacheKey)) {
    const cached = suggestionCacheRef.current.get(cacheKey)!;
    devLog('📋 Using cached suggestions:', cached);
    return cached;
  }

  const lastChord = recentChords[recentChords.length - 1];
  const keyIndex = semitones.indexOf(keyRoot);
  const lastScaleDegree = getScaleDegree(getChordRoot(lastChord), keyRoot, scale);

  devLog('🎼 Last chord:', lastChord, 'Scale degree:', lastScaleDegree);

  // Collect all potential suggestions with scores
  const allSuggestions: Array<{
    chord: string;
    type: string;
    score: number;
    label: string;
  }> = [];

  // Use pre-computed relationships
  const relationships = functionalRelationships[mode];

  // Helper function to check for chromatic approach
  function isChromaticApproach(fromChord: string, toChord: string): boolean {
    const fromRoot = getChordRoot(fromChord);
    const toRoot = getChordRoot(toChord);
    const fromIndex = semitones.indexOf(fromRoot);
    const toIndex = semitones.indexOf(toRoot);
    const distance = Math.abs((toIndex - fromIndex + 12) % 12);
    return distance === 1 || distance === 11;
  }

  // Helper function for common tones (memoized)
  function hasCommonTones(chord1: string, chord2: string): number {
    const key = `${chord1}|${chord2}`;
    if (commonTonesCacheRef.current.has(key)) {
      return commonTonesCacheRef.current.get(key)!;
    }
    const tones1 = getChordTones(chord1);
    const tones2 = getChordTones(chord2);
    const commonCount = tones1.filter(tone => tones2.includes(tone)).length;
    if (commonTonesCacheRef.current.size > 500) {
      commonTonesCacheRef.current.clear();
    }
    commonTonesCacheRef.current.set(key, commonCount);
    return commonCount;
  }

  // Analyze all possible chord roots
  semitones.forEach((root) => {
    chordTypes.forEach((suffix) => {
      const chordName = root + (suffix === "" ? "" : suffix);
      if (!chordVoicings[chordName]) return;

      let suggestionType = "";
      const currentScaleDegree = getScaleDegree(root, keyRoot, scale);
      const isInScale = currentScaleDegree !== -1;

      if (isInScale) {
        // Check functional relationships
        const isStrongFunctional = relationships.some(
          ([from, to]) => lastScaleDegree === from && currentScaleDegree === to
        );

        if (isStrongFunctional) {
          suggestionType = "functional";
        } else {
          // Check voice-leading
          const commonTones = hasCommonTones(lastChord, chordName);
          if (commonTones >= 2) {
            suggestionType = "voice-leading";
          }
        }
      } else {
        // Non-diatonic chords
        if (isChromaticApproach(lastChord, chordName)) {
          suggestionType = "chromatic";
        } else {
          // Check modal interchange
          const chromaticDistance = (semitones.indexOf(root) - keyIndex + 12) % 12;
          let isCommonBorrowed = false;
          if (mode === "major") {
            isCommonBorrowed = [1, 3, 5, 8, 10].includes(chromaticDistance);
          } else {
            isCommonBorrowed = [2, 4, 9, 11].includes(chromaticDistance);
          }
          if (isCommonBorrowed) {
            suggestionType = "modal";
          }
        }
      }

      if (suggestionType) {
        const { score, label } = calculateSuggestionStrength(
          chordName,
          suggestionType,
          lastChord,
          keyRoot,
          mode,
          scale
        );

        allSuggestions.push({
          chord: chordName,
          type: suggestionType,
          score,
          label
        });
      }
    });
  });

  // Sort by score and limit by type
  const functionalSuggestions = allSuggestions
    .filter(s => s.type === "functional")
    .sort((a, b) => b.score - a.score)
    .slice(0, 4); // Top 4 functional

  const voiceLeadingSuggestions = allSuggestions
    .filter(s => s.type === "voice-leading")
    .sort((a, b) => b.score - a.score)
    .slice(0, 4); // Top 4 voice-leading

  const chromaticSuggestions = allSuggestions
    .filter(s => s.type === "chromatic")
    .sort((a, b) => b.score - a.score)
    .slice(0, 2); // Top 2 chromatic

  const modalSuggestions = allSuggestions
    .filter(s => s.type === "modal")
    .sort((a, b) => b.score - a.score)
    .slice(0, 2); // Top 2 modal

  devLog('📊 SUGGESTION COUNTS:');
  devLog('🔴 Functional:', functionalSuggestions.length);
  devLog('🔵 Voice-leading:', voiceLeadingSuggestions.length);
  devLog('🟡 Chromatic:', chromaticSuggestions.length);
  devLog('🟣 Modal:', modalSuggestions.length);

  // Combine into final suggestions object
  const suggestions: Record<string, SuggestionInfo> = {};

  [...functionalSuggestions, ...voiceLeadingSuggestions, ...chromaticSuggestions, ...modalSuggestions]
    .forEach(({ chord, type, score, label }) => {
      suggestions[chord] = {
        type,
        score,
        label,
        priority: score >= 80 ? 'primary' : score >= 50 ? 'secondary' : 'tertiary'
      };
    });

  // Cache and return
  if (suggestionCacheRef.current.size > 100) {
    suggestionCacheRef.current.clear();
  }
  suggestionCacheRef.current.set(cacheKey, suggestions);

  return suggestions;
}
*/

// debouncedUpdateSuggestions function removed - HarmonyEngine handles all suggestions

// Performance: Memoized chord button styling function
function getChordButtonStyle(
  chordName: string,
  suggestions: Record<string, SuggestionInfo>,
  suggestionsEnabled: boolean,
  isDiatonic: boolean = true
): string {
  if (!suggestionsEnabled) {
    return "bg-gray-700 hover:bg-gray-600";
  }

  const suggestion = suggestions[chordName];

  // Use opacity to indicate diatonic status: 100% for diatonic, 50% for non-diatonic
  const opacityClass = isDiatonic ? "" : "opacity-50";

  if (!suggestion) {
    // Non-suggested chords: use opacity to show diatonic vs non-diatonic
    return `bg-gray-700 hover:bg-gray-600 ${opacityClass}`;
  }

  const { type, priority } = suggestion;

  // Suggestions are shown as coloured *outlines* at three brightness levels, and
  // the fill stays gray for every button. Recolouring the fill fought the
  // gray-fill + opacity-for-diatonic system: a coloured fill at 50% opacity read
  // as a different colour rather than as "out of key".
  const suggestionRings = {
    functional: {
      primary: "ring-2 ring-red-400",
      secondary: "ring-2 ring-red-600",
      tertiary: "ring-2 ring-red-800"
    },
    "voice-leading": {
      primary: "ring-2 ring-blue-400",
      secondary: "ring-2 ring-blue-600",
      tertiary: "ring-2 ring-blue-800"
    },
    chromatic: {
      primary: "ring-2 ring-yellow-400",
      secondary: "ring-2 ring-yellow-600",
      tertiary: "ring-2 ring-yellow-800"
    },
    modal: {
      primary: "ring-2 ring-purple-400",
      secondary: "ring-2 ring-purple-600",
      tertiary: "ring-2 ring-purple-800"
    }
  };

  const ringStyle = suggestionRings[type]?.[priority] || "";

  return `bg-gray-700 hover:bg-gray-600 ${ringStyle} ${opacityClass}`;
}

// Plain-language explanation of a suggestion, shown as the badge's tooltip.
// The short badge codes (I→IV, ~2, ½, bVII) are compact by necessity; this is
// where they get spelled out for a songwriter who doesn't read theory shorthand.
function getSuggestionTooltip(suggestion: SuggestionInfo): string {
  switch (suggestion.type) {
    case 'functional':
      return `${suggestion.label} — a standard chord progression`;
    case 'voice-leading':
      return `shares ${suggestion.commonTones ?? 2} notes with the previous chord`;
    case 'chromatic':
      return 'half-step approach — a step above or below the last chord';
    case 'modal':
      return `${suggestion.label} — borrowed from a parallel scale`;
    default:
      return 'musical suggestion';
  }
}

// Performance: Memoized chord components to prevent unnecessary re-renders
// Helper function to determine emotional animation for a chord suggestion
function getEmotionalAnimation(suggestion: SuggestionInfo | undefined): {
  animationClass: string;
  icon?: string
} {
  if (!suggestion) {
    devLog('🔍 No suggestion provided to getEmotionalAnimation');
    return { animationClass: '' };
  }

  devLog('🎭 getEmotionalAnimation called with:', {
    type: suggestion.type,
    label: suggestion.label,
    priority: suggestion.priority
  });

  // Map suggestion types and labels to animations
  if (suggestion.type === 'functional') {
    // Strong resolutions - V→I, VII°→I
    if (suggestion.label?.includes('→I')) {
      return {
        animationClass: 'emotion-resolution',
        icon: '🏠' // Coming home
      };
    }
    // Tension builders - anything going to V
    if (suggestion.label?.includes('→V')) {
      return {
        animationClass: 'emotion-tension',
        icon: '⚡' // Building energy
      };
    }
    // Movement/progression - I going somewhere
    if (suggestion.label?.startsWith('I→')) {
      return {
        animationClass: 'emotion-movement',
        icon: '→' // Moving forward
      };
    }
    // Deceptive/mood changes - V→vi, iii→vi
    if (suggestion.label === 'V→vi' || suggestion.label?.includes('→vi')) {
      return {
        animationClass: 'emotion-mood-shift',
        icon: '◗' // Shift/turn
      };
    }
  }

  if (suggestion.type === 'voice-leading') {
    // Smooth voice leading with common tones
    if ((suggestion.commonTones ?? 0) >= 2) {
      return {
        animationClass: 'emotion-smooth',
        icon: '~' // Flowing
      };
    }
  }

  if (suggestion.type === 'chromatic') {
    return {
      animationClass: 'emotion-surprise',
      icon: '!' // Surprise
    };
  }

  if (suggestion.type === 'modal') {
    return {
      animationClass: 'emotion-mood-shift',
      icon: '◐' // Different shade
    };
  }

  return { animationClass: '' };
}

// Helper to get human-readable emotional feeling
function getEmotionalFeeling(suggestion: SuggestionInfo | undefined): string {
  if (!suggestion) return '';

  if (suggestion.type === 'functional') {
    if (suggestion.label?.includes('→I')) return 'Coming Home';
    if (suggestion.label?.includes('→V')) return 'Building Energy';
    if (suggestion.label?.startsWith('I→')) return 'Moving Forward';
    if (suggestion.label?.includes('→vi')) return 'Mood Shift';
  }

  if (suggestion.type === 'voice-leading') {
    if ((suggestion.commonTones ?? 0) >= 2) return 'Smooth Connection';
  }

  if (suggestion.type === 'chromatic') return 'Surprise Turn';
  if (suggestion.type === 'modal') return 'Different Atmosphere';

  return 'Musical Suggestion';
}

const ChordButton = React.memo(({
  chordName,
  displayName,
  isActive,
  suggestions,
  suggestionsEnabled,
  showChordNames,
  hoveredChord,
  onPlay,
  onMouseEnter,
  onMouseLeave,
  customClassName,
  chromaticInfo,
  showAnimations
}: {
  chordName: string;
  displayName?: string;
  isActive: boolean;
  suggestions: Record<string, SuggestionInfo>;
  suggestionsEnabled: boolean;
  showChordNames: boolean;
  hoveredChord: string | null;
  onPlay: (chord: string) => void;
  onMouseEnter: (chord: string) => void;
  onMouseLeave: () => void;
  customClassName?: string;
  chromaticInfo?: ChromaticChordInfo;
  showAnimations?: boolean;
}) => {
  const handleClick = React.useCallback(() => onPlay(chordName), [onPlay, chordName]);
  const handleMouseEnter = React.useCallback(() => onMouseEnter(chordName), [onMouseEnter, chordName]);

  const buttonStyle = customClassName ||
    getChordButtonStyle(chordName, suggestions, suggestionsEnabled);
  const suggestion = suggestions[chordName];
  const { animationClass, icon } = getEmotionalAnimation(suggestion);

  // Debug logging for animation application
  React.useEffect(() => {
    if (suggestion && suggestionsEnabled && showAnimations) {
      devLog(`🎬 ChordButton "${chordName}" animation state:`, {
        hasSuggestion: !!suggestion,
        suggestionsEnabled,
        showAnimations,
        animationClass,
        icon,
        suggestionType: suggestion?.type,
        suggestionLabel: suggestion?.label,
        finalClassName: suggestionsEnabled && showAnimations ? animationClass : 'none'
      });
    }
  }, [chordName, suggestion, suggestionsEnabled, showAnimations, animationClass, icon]);

  return (
    <div className="relative">
      {/* onClick only — wiring onTouchStart as well made every tap on a touch
          device fire twice (touchstart plus the synthesized click), which played
          the chord twice, double-entered the history and recalculated
          suggestions twice. HarmonyEngine creates/resumes its AudioContext
          synchronously inside playChord and separately listens for touchend to
          unlock audio, so onClick alone satisfies iOS Safari's gesture rules. */}
      <button
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={onMouseLeave}
        className={(() => {
          const classes = `px-3 py-2 rounded-lg text-base font-semibold border border-transparent relative ${
            suggestionsEnabled && showAnimations && animationClass ? '' : 'transition'
          } ${
            isActive
              ? "bg-blue-500 scale-95"
              : buttonStyle
          } ${suggestionsEnabled && showAnimations && animationClass ? animationClass : ''}`;

          // Log the final className for buttons with animations
          if (suggestionsEnabled && showAnimations && animationClass) {
            devLog(`🎨 Final className for "${chordName}":`, {
              animationClass,
              fullClassName: classes,
              hasAnimation: classes.includes(animationClass)
            });
          }

          return classes;
        })()}
        title={
          showChordNames && !hoveredChord
            ? `${getChordDisplayName(displayName || chordName)}${
                chromaticInfo?.chromaticFunction === 'secondary_dominant' && chromaticInfo?.secondaryDominantOf
                  ? ` (V/${['', 'I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'][chromaticInfo.secondaryDominantOf] || chromaticInfo.secondaryDominantOf})`
                  : chromaticInfo?.borrowedFrom
                  ? ` (borrowed from ${chromaticInfo.borrowedFrom.replace('_', ' ')})`
                  : ''
              }`
            : undefined
        }
      >
        {/* Direction arrow on the left - no color, just white/gray */}
        {/* Arrows disabled per user request
        {suggestionsEnabled && suggestion && suggestion.arrows && (
          <span className="absolute left-1 top-1/2 -translate-y-1/2 text-xs font-bold text-white opacity-70">
            {suggestion.arrows}
          </span>
        )}
        */}

        {/* Emotional icon in top-left corner */}
        {suggestionsEnabled && showAnimations && icon ? (
          <span className="absolute -top-1 -left-1 text-sm opacity-80" title={`Emotional feeling: ${getEmotionalFeeling(suggestion)}`}>
            {icon}
          </span>
        ) : null}

        {/* Chord name - no left padding needed since arrows are disabled */}
        <span className="">
          {displayName || chordName}
        </span>

        {/* Function label on top-right, with a plain-language tooltip */}
        {suggestionsEnabled && suggestion && suggestion.label && (
          <span
            title={getSuggestionTooltip(suggestion)}
            className={`
            absolute -top-2 -right-1 text-xs px-1 rounded
            ${suggestion.type === 'functional' ? 'bg-red-900 text-red-200' :
              suggestion.type === 'voice-leading' ? 'bg-blue-900 text-blue-200' :
              suggestion.type === 'chromatic' ? 'bg-yellow-900 text-yellow-200' :
              'bg-purple-900 text-purple-200'}
          `}>
            {suggestion.label}
          </span>
        )}
      </button>
      <ChordStaffNotation
        chordSymbol={chordName}
        displayName={displayName}
        isVisible={showChordNames && hoveredChord === chordName}
      />
    </div>
  );
});

ChordButton.displayName = 'ChordButton';

interface ChordHistoryEntry {
  chord: string;
  timestamp: number;
  id: string;
  /** Key the chord was played in, so its spelling stays correct if the key changes. */
  keyRoot: string;
}

// Legend component to explain color coding
// Toggle Switch Component (2-way) - Currently unused, kept for future use
/*
function ToggleSwitch({
  checked,
  onChange,
  leftLabel,
  rightLabel
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  leftLabel: string;
  rightLabel: string;
}) {
  return (
    <div className="flex items-center justify-between text-xs">
      <span className={checked ? "text-gray-500" : "text-white"}>
        {leftLabel}
      </span>
      <button
        onClick={() => onChange(!checked)}
        className={`
          relative inline-flex h-6 w-11 items-center rounded-full
          transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500
          ${checked ? 'bg-gray-600' : 'bg-blue-600'}
        `}
      >
        <span
          className={`
            inline-block h-4 w-4 transform rounded-full bg-white transition-transform
            ${checked ? 'translate-x-6' : 'translate-x-1'}
          `}
        />
      </button>
      <span className={checked ? "text-white" : "text-gray-500"}>
        {rightLabel}
      </span>
    </div>
  );
}
*/

// 3-Way Toggle Component
function ThreeWayToggle({
  value,
  onChange,
  options
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex items-center justify-between text-xs gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => onChange(option.value)}
          className={`
            flex-1 px-2 py-1.5 rounded transition-colors text-xs font-medium
            ${value === option.value
              ? 'bg-blue-600 text-white'
              : 'bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200'
            }
          `}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SuggestionLegend({ visible }: { visible: boolean }) {
  if (!visible) return null;

  return (
    <div className="space-y-1.5 text-xs text-gray-400">
      {/* Diatonic/Non-diatonic explanation with opacity */}
      <div className="mb-2 pb-2 border-b border-gray-600">
        <div className="font-semibold text-gray-300 mb-1">Brightness:</div>
        <div className="flex items-center gap-1.5 mb-0.5">
          <div className="w-2.5 h-2.5 rounded flex-shrink-0 bg-gray-700"></div>
          <span className="text-xs">In Key (100%)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-2.5 h-2.5 rounded flex-shrink-0 bg-gray-700 opacity-50"></div>
          <span className="text-xs">Out of Key (50%)</span>
        </div>
      </div>

      {/* Color legend - swatches mirror the button rendering: gray fill,
          coloured outline. */}
      <div className="space-y-1.5">
        <div className="font-semibold text-gray-300 mb-1">Suggestions:</div>
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 bg-gray-700 rounded ring-2 ring-red-400 flex-shrink-0"></div>
          <span className="text-xs">Functional</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 bg-gray-700 rounded ring-2 ring-blue-400 flex-shrink-0"></div>
          <span className="text-xs">Voice Lead</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 bg-gray-700 rounded ring-2 ring-yellow-400 flex-shrink-0"></div>
          <span className="text-xs">Chromatic</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 bg-gray-700 rounded ring-2 ring-purple-400 flex-shrink-0"></div>
          <span className="text-xs">Modal</span>
        </div>
        <div className="text-xs text-gray-500 pt-1">
          Brighter outline = stronger suggestion. Hover a badge for what it means.
        </div>
      </div>
    </div>
  );
}

export default function App() {
  // Create HarmonyEngine once - this handles all audio and harmonic analysis
  const harmonyEngine = useMemo(() => new HarmonyEngine(), []);

  // UI-only state - engine handles the heavy lifting
  const [activeChord, setActiveChord] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("C");
  const [mode, setMode] = useState<"major" | "minor">("major");
  const [scaleMode, setScaleMode] = useState<"natural" | "harmonic">("natural"); // For minor scale variants
  const [chordHistory, setChordHistory] = useState<ChordHistoryEntry[]>([]);
  const [showChordNames, setShowChordNames] = useState<boolean>(false);
  const [hoveredChord, setHoveredChord] = useState<string | null>(null);
  const [hoveredHistoryId, setHoveredHistoryId] = useState<string | null>(null);

  // Add chord suggestion state variables
  const [makeSuggestions, setMakeSuggestions] = useState<boolean>(false); // Default OFF for beginners
  const [chordSuggestions, setChordSuggestions] = useState<Record<string, SuggestionInfo>>({});
  const [showAnimations] = useState<boolean>(false); // Hidden for now - to be refined
  const [chordDisplayMode, setChordDisplayMode] = useState<"some" | "more" | "all">("some"); // Default to "some" for beginners
  const [octaveOffset, setOctaveOffset] = useState<number>(0); // -2 to +2 octave offset

  // Mobile detection
  const isMobile = useMemo(() => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent), []);

  // Debounce hover on mobile to improve performance
  const debouncedSetHoveredChord = useMemo(() => {
    if (isMobile) {
      let timeoutId: ReturnType<typeof setTimeout>;
      return (chord: string | null) => {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => setHoveredChord(chord), 100);
      };
    }
    return setHoveredChord;
  }, [isMobile]);

  // Filter chord types based on display mode
  const activeChordTypes = useMemo(() => {
    const basicChords = ["", "min", "7", "maj7", "m7", "dim"];
    const extendedChords = ["aug", "sus2", "sus4", "9"];

    if (chordDisplayMode === "some") {
      return basicChords; // Some = basic chords only
    } else if (chordDisplayMode === "more") {
      return [...basicChords, ...extendedChords]; // More = basic + extended
    } else {
      return [...basicChords, ...extendedChords]; // All = everything
    }
  }, [chordDisplayMode]);

  // Connect HarmonyEngine events to React state
  useEffect(() => {
    const handleChordPlayed = ({ chord, timestamp }: { chord: string; timestamp: number }) => {
      devLog('🎵 React received chord played event:', chord);
      setActiveChord(chord);
      setTimeout(() => setActiveChord(null), 250);

      // Add to chord history. Capture the key from the engine rather than React
      // state so the spelling is right even if the key changes later.
      const newEntry: ChordHistoryEntry = {
        chord,
        timestamp,
        id: crypto.randomUUID(),
        keyRoot: harmonyEngine.getCurrentKey().key
      };

      setChordHistory(prev => [...prev, newEntry].slice(-10)); // Limit history size
    };

    const handleSuggestionsUpdated = ({ suggestions }: { suggestions: Record<string, SuggestionInfo> }) => {
      devLog('🎯 React received suggestions update:', Object.keys(suggestions).length, 'suggestions');

      // Debug: Log detailed suggestion info
      const suggestionsWithAnimations = Object.entries(suggestions).filter(([_, s]) => {
        const { animationClass } = getEmotionalAnimation(s);
        return animationClass !== '';
      });

      devLog('🎬 Suggestions that should animate:', {
        total: Object.keys(suggestions).length,
        withAnimations: suggestionsWithAnimations.length,
        details: suggestionsWithAnimations.map(([chord, s]) => ({
          chord,
          type: s.type,
          label: s.label,
          animation: getEmotionalAnimation(s).animationClass,
          icon: getEmotionalAnimation(s).icon
        }))
      });

      // DEBUG: Check specifically for Amin V→vi
      if (suggestions['Amin']) {
        devLog('✅ Amin suggestion found:', suggestions['Amin']);
      }

      // Performance monitoring: Log cache stats periodically
      if (Math.random() < 0.1) { // 10% chance to log stats
        const stats = harmonyEngine.getCacheStats();
        devLog('📊 HarmonyEngine cache stats:', stats);
      }

      setChordSuggestions(suggestions);
    };

    const handleKeyChanged = ({ key, mode }: { key: string; mode: 'major' | 'minor' | 'harmonic-minor' }) => {
      devLog('🔑 React received key change:', key, mode);
      setSelectedKey(key);
      if (mode === 'harmonic-minor') {
        setMode('minor');
        setScaleMode('harmonic');
      } else {
        setMode(mode);
        setScaleMode('natural');
      }
    };

    // Register event listeners
    harmonyEngine.on<{ chord: string; timestamp: number }>('chord-played', handleChordPlayed);
    harmonyEngine.on<{ suggestions: Record<string, SuggestionInfo> }>('suggestions-updated', handleSuggestionsUpdated);
    harmonyEngine.on<{ key: string; mode: 'major' | 'minor' | 'harmonic-minor' }>('key-changed', handleKeyChanged);

    // Cleanup on unmount
    return () => {
      devLog('🧹 Cleaning up HarmonyEngine event listeners');
      harmonyEngine.off<{ chord: string; timestamp: number }>('chord-played', handleChordPlayed);
      harmonyEngine.off<{ suggestions: Record<string, SuggestionInfo> }>('suggestions-updated', handleSuggestionsUpdated);
      harmonyEngine.off<{ key: string; mode: 'major' | 'minor' | 'harmonic-minor' }>('key-changed', handleKeyChanged);
      harmonyEngine.destroy();
    };
  }, [harmonyEngine]);

  // HarmonyEngine handles all suggestion updates via events

  // Initialize HarmonyEngine on first user interaction
  const handlePlay = useCallback((chord: string) => {
    devLog('🎵 App handlePlay called for:', chord);

    // DON'T await - call playChord directly to preserve user gesture for Safari
    harmonyEngine.playChord(chord).catch(error => {
      console.error('❌ Failed to play chord:', error);
    });

    // Note: Don't use async/await here - it breaks Safari!
  }, [harmonyEngine]);

  // HarmonyEngine handles all cleanup

  // Commented out for now - hiding these buttons
  // const handleRefreshAudio = async () => {
  //   try {
  //     await refreshAudioContext();
  //     setAudioReady(true);
  //   } catch (error) {
  //     console.error('Failed to refresh audio:', error);
  //   }
  // };

  // const handleDiagnostics = async () => {
  //   await runAudioDiagnostics();
  // };

  const clearHistory = () => {
    setChordHistory([]);
    // Clear the harmony engine history and start fresh progression calculation
    harmonyEngine.clearHistory();
    // Clear current suggestions since we're starting fresh
    setChordSuggestions({});
  };

  // Simplified suggestion toggle - HarmonyEngine handles everything
  const handleSuggestionsToggle = useCallback(() => {
    const newState = !makeSuggestions;
    setMakeSuggestions(newState);

    if (!newState) {
      // Clear suggestions when disabled
      setChordSuggestions({});
    }
  }, [makeSuggestions]);

  const handleOctaveChange = useCallback((delta: number) => {
    const newOffset = octaveOffset + delta;
    // Clamp to -2 to +2
    const clampedOffset = Math.max(-2, Math.min(2, newOffset));
    setOctaveOffset(clampedOffset);
    harmonyEngine.setOctave(clampedOffset);
  }, [octaveOffset, harmonyEngine]);

  // HarmonyEngine handles key/mode changes via events

  // Note: romanNumerals and degreeRoots no longer needed with chromatic integration

  // Memoize chromatic mapping to avoid recalculation on every render
  const chromaticMapping = useMemo(
    () => {
      const mapping = generateChromaticMapping(selectedKey, mode);
      // Rotate the mapping so the selected key is at index 0 (I chord at top)
      const keyIndex = semitones.indexOf(selectedKey);
      return [...mapping.slice(keyIndex), ...mapping.slice(0, keyIndex)];
    },
    [selectedKey, mode]
  );

  // Roots referenced by the current suggestions.
  const suggestedRoots = useMemo(() => {
    if (!makeSuggestions) return [];
    return [...new Set(Object.keys(chordSuggestions).map(name => splitChordSymbol(name).root))];
  }, [makeSuggestions, chordSuggestions]);

  // Memoize visible roots computation.
  // When suggestions are on, the suggested roots are unioned into the visible set
  // so every suggestion the engine emits is actually on screen and clickable.
  // Chromatic (half-step) and modal (borrowed) suggestions land on non-diatonic
  // roots that "Some"/"More" would otherwise hide, which meant the legend
  // advertised colours the user could never encounter. Added roots keep the
  // existing 50%-opacity out-of-key treatment.
  const visibleRoots = useMemo(() => {
    const baseRoots = getVisibleRoots(selectedKey, mode, scaleMode, chordDisplayMode);
    if (suggestedRoots.length === 0) return baseRoots;
    return [...new Set([...baseRoots, ...suggestedRoots])]
      .sort((a, b) => semitones.indexOf(a) - semitones.indexOf(b));
  }, [selectedKey, mode, scaleMode, chordDisplayMode, suggestedRoots]);

  // Filter chromatic mapping based on display mode
  const filteredChromaticMapping = useMemo(
    () => chromaticMapping.filter(info => chordDisplayMode === "all" || visibleRoots.includes(info.root)),
    [chromaticMapping, chordDisplayMode, visibleRoots]
  );

  // Memoize grouped chord rows computation
  const groupedChordRows = useMemo(() => {
    const rows: Array<{
      primary: ChromaticChordInfo;
      chromatic: ChromaticChordInfo[];
    }> = [];

    if (chordDisplayMode === "some" || chordDisplayMode === "more") {
      // Some/More mode: just create one group per visible root (no chromatic neighbors shown)
      filteredChromaticMapping.forEach(info => {
        rows.push({
          primary: info,
          chromatic: []
        });
      });
    } else {
      // "All" mode: group diatonic with chromatic neighbors
      for (let i = 0; i < 12; i++) {
        const current = chromaticMapping[i];
        const nextIndex = (i + 1) % 12;
        const next = chromaticMapping[nextIndex];

        // Group diatonic with its chromatic neighbors
        if (current.isDiatonic) {
          const group = {
            primary: current,
            chromatic: [] as ChromaticChordInfo[]
          };

          // Add sharp/flat chromatic neighbors if they exist and aren't diatonic
          const flatIndex = (i - 1 + 12) % 12;
          const flat = chromaticMapping[flatIndex];
          if (!flat.isDiatonic && !rows.some(g =>
            g.chromatic.some(c => c.root === flat.root))) {
            group.chromatic.push(flat);
          }

          if (!next.isDiatonic) {
            group.chromatic.push(next);
          }

          rows.push(group);
        }
      }
    }

    return rows;
  }, [filteredChromaticMapping, chordDisplayMode, chromaticMapping]);

  return (
    <div className="flex min-h-screen bg-gray-900 text-white">
      {/* Main content */}
      <div className="flex-1 flex flex-col items-center p-4 pt-8 min-w-0">

        {/* Chromatic integration - all 12 roots with visual hierarchy */}
        {(() => {
          // Helper function for chord button styling
          function getChordButtonClass(
            chordName: string,
            suggestions?: Record<string, SuggestionInfo>,
            suggestionsEnabled?: boolean,
            isDiatonic: boolean = true
          ): string {

            // If suggestions are enabled and this chord has a suggestion, use that styling
            if (suggestionsEnabled && suggestions?.[chordName]) {
              return getChordButtonStyle(chordName, suggestions, true, isDiatonic);
            }

            // If suggestions are enabled but this chord has no suggestion
            if (suggestionsEnabled) {
              // Use opacity to distinguish diatonic (100%) vs non-diatonic (50%)
              return isDiatonic
                ? "bg-gray-700 hover:bg-gray-600"
                : "bg-gray-700 hover:bg-gray-600 opacity-50";
            }

            // Suggestions disabled - all chords look the same
            return "bg-gray-700 hover:bg-gray-600";
          }

          // Helper function to render chord buttons for a given root
          function renderChordButtons(root: string) {
            const chordInfo = filteredChromaticMapping.find(c => c.root === root);
            // Get proper enharmonic spelling for display
            const displayRoot = getEnharmonicSpelling(root, selectedKey);

            // Companion to the visibleRoots union above: a suggestion can also
            // name a *quality* the current display mode hides (e.g. the
            // augmented III+ in harmonic minor). Add just those buttons on just
            // this root, rather than a whole extra column for every root.
            const extraSuggestedTypes = makeSuggestions
              ? [...new Set(
                  Object.keys(chordSuggestions)
                    .map(name => splitChordSymbol(name))
                    .filter(parsed => parsed.root === root)
                    .map(parsed => parsed.quality)
                    .filter(quality => !activeChordTypes.includes(quality))
                )]
              : [];

            return [...activeChordTypes, ...extraSuggestedTypes].map((suffix) => {
              const chordName = root + (suffix === "" ? "" : suffix);
              const displayChordName = displayRoot + (suffix === "" ? "" : suffix);
              if (!chordVoicings[chordName]) return null;

              // Check if this chord's root is diatonic to the current key
              const isDiatonic = isChordDiatonic(chordName, selectedKey, mode, scaleMode);

              const className = getChordButtonClass(
                chordName,
                chordSuggestions,
                makeSuggestions,
                isDiatonic  // Pass the diatonic flag
              );

              // Debug log for first few chord buttons to see props
              if (Math.random() < 0.01) { // Log 1% of buttons to avoid spam
                devLog('🔧 ChordButton props:', {
                  chordName,
                  hasSuggestion: !!chordSuggestions[chordName],
                  makeSuggestions,
                  showAnimations,
                  isDiatonic,  // Add to debug log
                  suggestionDetails: chordSuggestions[chordName]
                });
              }

              return (
                <ChordButton
                  key={chordName}
                  chordName={chordName}
                  displayName={displayChordName}
                  isActive={activeChord === chordName}
                  suggestions={chordSuggestions}
                  suggestionsEnabled={makeSuggestions}
                  showChordNames={showChordNames}
                  hoveredChord={hoveredChord}
                  onPlay={handlePlay}
                  onMouseEnter={debouncedSetHoveredChord}
                  onMouseLeave={() => setHoveredChord(null)}
                  customClassName={className}
                  chromaticInfo={chordInfo}
                  showAnimations={showAnimations}
                />
              );
            });
          }

          // Use memoized groupedChordRows from above
          return (
            <div className="space-y-4 max-w-6xl flex flex-col items-center">
              {groupedChordRows.map((group, i) => (
                <div key={i} className="text-center w-full">
                  <h2 className="text-lg font-semibold mb-2 text-gray-300">
                    {group.primary.romanNumeral}
                    {group.chromatic.some(c => c.borrowedFrom === "neapolitan") && " / bII"}
                    {group.chromatic.some(c => c.borrowedFrom === "parallel_minor" && c.root === semitones[(semitones.indexOf(group.primary.root) - 1 + 12) % 12]) && " / bIII"}
                  </h2>
                  <div className="flex flex-wrap gap-2 justify-center items-center">
                    {/* Render all chromatic neighbors first */}
                    {group.chromatic.filter(c => semitones.indexOf(c.root) < semitones.indexOf(group.primary.root))
                      .map(chromatic =>
                        renderChordButtons(chromatic.root)
                      )}

                    {/* Render primary diatonic chord buttons */}
                    {renderChordButtons(group.primary.root)}

                    {/* Render remaining chromatic neighbors */}
                    {group.chromatic.filter(c => semitones.indexOf(c.root) > semitones.indexOf(group.primary.root))
                      .map(chromatic =>
                        renderChordButtons(chromatic.root)
                      )}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </div>

      {/* Chord History Sidebar */}
      <div className="w-48 min-w-48 max-w-48 bg-gray-800 border-l border-gray-700 p-4 overflow-y-auto flex-shrink-0">
        {/* Panochord Title */}
        <h1 className="text-base font-bold mb-4 text-center rainbow-shimmer">Panochord</h1>

        {/* Settings at top of sidebar */}
        <div className="mb-4 space-y-2">
          {/* Key and mode selectors */}
          <div className="space-y-2">
            <select
              value={selectedKey}
              onChange={(e) => {
                const newKey = e.target.value;
                devLog('🔑 Key changed to:', newKey);

                // Convert scaleMode back to engine format
                const engineMode = mode === 'major' ? 'major' :
                                  (scaleMode === 'harmonic' ? 'harmonic-minor' : 'minor');

                // Update engine - this will trigger key-changed event
                harmonyEngine.setKey(newKey, engineMode);
              }}
              className="w-full px-2 py-1 text-sm rounded bg-gray-700 border border-gray-600"
            >
              {/* Value stays the internal sharp name; the label is the spelling
                  a musician expects (Eb rather than D#). */}
              {roots.map((r) => (
                <option key={r} value={r}>
                  {getKeyDisplayName(r)}
                </option>
              ))}
            </select>

            <select
              value={mode}
              onChange={(e) => {
                const newMode = e.target.value as "major" | "minor";
                devLog('🎵 Mode changed to:', newMode);

                // Convert scaleMode to engine format
                const engineMode = newMode === 'major' ? 'major' :
                                  (scaleMode === 'harmonic' ? 'harmonic-minor' : 'minor');

                // Update engine - this will trigger key-changed event
                harmonyEngine.setKey(selectedKey, engineMode);
              }}
              className="w-full px-2 py-1 text-sm rounded bg-gray-700 border border-gray-600"
            >
              <option value="major">Major</option>
              <option value="minor">Minor</option>
            </select>

            {/* Scale mode selector for minor keys */}
            {mode === "minor" && (
              <select
                value={scaleMode}
                onChange={(e) => {
                  const newScaleMode = e.target.value as "natural" | "harmonic";
                  devLog('🎵 Scale mode changed to:', newScaleMode);

                  // Convert to engine format
                  const engineMode = newScaleMode === 'harmonic' ? 'harmonic-minor' : 'minor';

                  // Update engine - this will trigger key-changed event
                  harmonyEngine.setKey(selectedKey, engineMode);
                }}
                className="w-full px-2 py-1 text-sm rounded bg-gray-700 border border-gray-600"
              >
                <option value="natural">Natural</option>
                <option value="harmonic">Harmonic</option>
              </select>
            )}
          </div>

          {/* Main chord display toggle with 3-way switch */}
          <div className="p-2 bg-gray-700 rounded">
            <ThreeWayToggle
              value={chordDisplayMode}
              onChange={(value) => setChordDisplayMode(value as "some" | "more" | "all")}
              options={[
                { value: "some", label: "Some" },
                { value: "more", label: "More" },
                { value: "all", label: "All" }
              ]}
            />
            <div className="text-xs text-gray-400 mt-1 text-center">
              {chordDisplayMode === "some" && "8-10 roots, basic chords"}
              {chordDisplayMode === "more" && "9-11 roots, + extended"}
              {chordDisplayMode === "all" && "12 roots, + extended"}
            </div>
          </div>

          {/* Octave control */}
          <div className="p-2 bg-gray-700 rounded">
            <div className="flex items-center justify-between gap-2">
              <button
                onClick={() => handleOctaveChange(-1)}
                disabled={octaveOffset <= -2}
                className={`px-2 py-1 rounded text-xs font-bold transition ${
                  octaveOffset <= -2
                    ? 'bg-gray-600 text-gray-500 cursor-not-allowed'
                    : 'bg-gray-600 hover:bg-gray-500 text-white'
                }`}
                title="Lower octave"
              >
                -
              </button>
              <div className="text-xs text-center flex-1">
                <div className="font-medium text-white">
                  Octave {octaveOffset === 0 ? '' : (octaveOffset > 0 ? '+' : '')}{octaveOffset || ''}
                </div>
              </div>
              <button
                onClick={() => handleOctaveChange(1)}
                disabled={octaveOffset >= 2}
                className={`px-2 py-1 rounded text-xs font-bold transition ${
                  octaveOffset >= 2
                    ? 'bg-gray-600 text-gray-500 cursor-not-allowed'
                    : 'bg-gray-600 hover:bg-gray-500 text-white'
                }`}
                title="Raise octave"
              >
                +
              </button>
            </div>
          </div>

          {/* Other toggle buttons */}
          <button
            onClick={() => setShowChordNames(!showChordNames)}
            className={`w-full px-2 py-1 rounded text-xs transition ${
              showChordNames
                ? "bg-green-600 hover:bg-green-500"
                : "bg-gray-600 hover:bg-gray-500"
            }`}
            title="Toggle musical notation tooltips on hover"
          >
            <span className="inline-block min-w-[7rem]">
              {showChordNames ? "🎵 Notation On" : "🎵 Notation Off"}
            </span>
          </button>

          <button
            onClick={handleSuggestionsToggle}
            className={`w-full px-2 py-1 rounded text-xs transition ${
              makeSuggestions
                ? "bg-purple-600 hover:bg-purple-500"
                : "bg-gray-600 hover:bg-gray-500"
            }`}
            title="Color-code chords based on harmonic relationships"
          >
            <span className="inline-block min-w-[7rem]">
              {makeSuggestions ? "🎯 Suggest On" : "🎯 Suggest Off"}
            </span>
          </button>

          {/* Animation toggle hidden for now - to be refined
          <button
            onClick={() => setShowAnimations(!showAnimations)}
            className={`w-full px-2 py-1 rounded text-xs transition ${
              showAnimations
                ? "bg-orange-600 hover:bg-orange-500"
                : "bg-gray-600 hover:bg-gray-500"
            }`}
            title="Toggle chord button animations"
          >
            <span className="inline-block min-w-[7rem]">
              {showAnimations ? "✨ Animate On" : "✨ Animate Off"}
            </span>
          </button>
          */}
        </div>

        {/* Color Key / Legend */}
        <div className="mb-4 pb-4 border-b border-gray-700">
          <SuggestionLegend visible={makeSuggestions} />
        </div>

        {/* History section */}
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-300">History</h3>
          {chordHistory.length > 0 && (
            <button
              onClick={clearHistory}
              className="text-xs text-gray-400 hover:text-gray-200 px-2 py-1 rounded hover:bg-gray-700 transition"
              title="Clear history"
            >
              Clear
            </button>
          )}
        </div>
        <div className="relative">
          {chordHistory.length === 0 ? (
            <p className="text-gray-500 text-sm">No chords played yet</p>
          ) : (
            <div className="space-y-2">
              {chordHistory.map((entry, index) => {
                // Calculate opacity based on position from end (newest = 1, oldest = 0.1)
                const reverseIndex = chordHistory.length - 1 - index;
                const opacity = Math.max(0.1, 1 - (reverseIndex * 0.12));
                const isNewest = index === chordHistory.length - 1;
                const entryDisplayName = getChordSymbolInKey(entry.chord, entry.keyRoot);

                return (
                  <div key={entry.id} className="relative">
                    <div
                      className={`
                        p-2 rounded bg-gray-700 text-center text-sm font-medium
                        transform transition-all duration-300 ease-out
                        ${isNewest ? 'animate-[slideUp_0.3s_ease-out]' : ''}
                      `}
                      style={{
                        opacity,
                        transform: `translateY(${reverseIndex * 2}px)` // Slight stagger effect
                      }}
                      title={showChordNames && !hoveredHistoryId ? getChordDisplayName(entryDisplayName) : undefined}
                      onMouseEnter={() => setHoveredHistoryId(entry.id)}
                      onMouseLeave={() => setHoveredHistoryId(null)}
                    >
                      {entryDisplayName}
                    </div>
                    <ChordStaffNotation
                      chordSymbol={entry.chord}
                      displayName={entryDisplayName}
                      isVisible={showChordNames && hoveredHistoryId === entry.id}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}