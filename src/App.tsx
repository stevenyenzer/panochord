import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import * as React from "react";
import { createPortal } from "react-dom";
import { HarmonyEngine, type ChordPlayedEvent } from "./audio/HarmonyEngine";
import { DIATONIC_QUALITIES, type SuggestionInfo } from "./data/musicTheoryConstants";
import './App.css';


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

// The flat equivalent of each sharp name. Naturals are absent and never change.
const FLAT_SPELLINGS: Record<string, string> = {
  "C#": "Db",
  "D#": "Eb",
  "F#": "Gb",
  "G#": "Ab",
  "A#": "Bb"
};

// Chromatic distances (in semitones from the key root) whose conventional
// spelling is a *lowered* degree, and therefore takes a flat, in a major key:
// bII, bIII, bVI, bVII. Distance 6 is deliberately absent — it is #IV, a raised
// degree, and stays sharp.
//
// Minor keys need no equivalent set. Their non-diatonic roots are borrowed from
// the parallel major and so are *raised* degrees (C# in A minor is the borrowed
// III, not Db), which the sharp default already spells correctly. This is the
// case a uniform per-key note table gets wrong.
const LOWERED_CHROMATIC_DEGREES = new Set([1, 3, 8, 10]);

// Split a chord symbol into its root and quality suffix.
function splitChordSymbol(chordSymbol: string): { root: string; quality: string } {
  const root = chordSymbol.length >= 2 && (chordSymbol[1] === '#' || chordSymbol[1] === 'b')
    ? chordSymbol.substring(0, 2)
    : chordSymbol[0];
  return { root, quality: chordSymbol.slice(root.length) };
}

// Whether a key's signature is written with flats, derived from the circle of
// fifths rather than listed. Root index = (7 * position) mod 12, and 7 is its own
// inverse mod 12, so position = (7 * root) mod 12. Positions 1-6 are sharp keys,
// 7-11 are flat keys. Minor keys take their relative major's signature.
//
// Position 6 resolves to sharps, making F# major and D# minor sharp keys: Gb
// major has to spell its 4th degree Cb, a second B-named note, whereas F# major's
// only wart is E# rendering as F.
function keyUsesFlats(keyRoot: string, mode: "major" | "minor"): boolean {
  const rootIndex = semitones.indexOf(keyRoot);
  const relativeMajor = mode === "major" ? rootIndex : (rootIndex + 3) % 12;
  return ((relativeMajor * 7) % 12) > 6;
}

// Get the proper enharmonic spelling for a note in a given key.
// Spelling is derived from the note's function, not from a per-key note table:
// a diatonic root follows the key signature, while a non-diatonic root follows
// whether its degree is lowered or raised. One rule covers all twenty-four keys.
function getEnharmonicSpelling(note: string, keyRoot: string, mode: "major" | "minor"): string {
  const flatName = FLAT_SPELLINGS[note];
  if (!flatName) return note; // A natural note has nothing to respell

  const distance = (semitones.indexOf(note) - semitones.indexOf(keyRoot) + 12) % 12;

  // A minor key's signature is its *natural* minor scale — harmonic minor's
  // raised 7th is an accidental outside the signature, which is why G# stays
  // sharp in A harmonic minor while Bb still reads as Bb in C harmonic minor.
  const signatureScale = mode === "major" ? majorScale : minorScale;

  if (signatureScale.includes(distance)) {
    return keyUsesFlats(keyRoot, mode) ? flatName : note;
  }

  return mode === "major" && LOWERED_CHROMATIC_DEGREES.has(distance) ? flatName : note;
}

// Respell a whole chord symbol for display, e.g. ("A#min", "C") -> "Bbmin".
function getChordSymbolInKey(
  chordSymbol: string,
  keyRoot: string,
  mode: "major" | "minor"
): string {
  const { root, quality } = splitChordSymbol(chordSymbol);
  return getEnharmonicSpelling(root, keyRoot, mode) + quality;
}

// Label for a key in the selector, e.g. "D#" -> "Eb" in major, "D#" in minor.
// The key root sits at distance 0, so this is just the key-signature branch.
function getKeyDisplayName(keyRoot: string, mode: "major" | "minor"): string {
  return getEnharmonicSpelling(keyRoot, keyRoot, mode);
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
const romanNumeralsHarmonicMinor = ["i", "ii°", "III+", "iv", "V", "VI", "vii°"];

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
function generateChromaticMapping(
  keyRoot: string,
  mode: "major" | "minor",
  scaleMode: "natural" | "harmonic"
): ChromaticChordInfo[] {
  const keyIndex = semitones.indexOf(keyRoot);
  const isHarmonic = scaleMode === "harmonic";
  const scale = mode === "major" ? majorScale : (isHarmonic ? harmonicMinorScale : minorScale);
  const numerals = mode === "major" ? romanNumeralsMajor :
                   (isHarmonic ? romanNumeralsHarmonicMinor : romanNumeralsMinor);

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
      romanNumeral: isDiatonic ? numerals[scaleDegreeIndex] : undefined,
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

// Keep audio playback octaves unchanged - create separate display voicing
// (shown one octave higher so it sits readably on the treble staff)
function raiseOneOctave(notes: string[]): string[] {
  return notes.map(note => {
    const noteName = note.slice(0, -1);
    const octave = parseInt(note.slice(-1)) + 1;
    return noteName + octave;
  });
}

function getDisplayVoicing(chord: string): string[] {
  return raiseOneOctave(chordVoicings[chord] ?? []);
}

const NOTE_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];

// Letters above the root for each interval in semitones: a minor or major third
// is always two letters up, any fifth is four, any seventh is six.
const LETTER_STEPS: Record<number, number> = {
  0: 0, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 4, 10: 6, 11: 6
};

// Spell a chord tone for the staff from its role in the chord, so G minor reads
// G Bb D rather than G A# D. Takes a sharp-spelled note (e.g. "A#4") and the
// root as displayed; returns a VexFlow key (e.g. "bb/4") and its accidental.
function spellChordNote(note: string, displayRoot: string): { key: string; accidental: string } {
  const pitchClass = semitones.indexOf(note.slice(0, -1));
  const pitch = parseInt(note.slice(-1)) * 12 + pitchClass;

  const rootOffset = displayRoot[1] === "#" ? 1 : displayRoot[1] === "b" ? -1 : 0;
  const rootPitchClass = semitones.indexOf(displayRoot[0]) + rootOffset;
  const interval = (pitchClass - rootPitchClass + 12) % 12;

  const letterIndex = NOTE_LETTERS.indexOf(displayRoot[0]) + LETTER_STEPS[interval];
  const letter = NOTE_LETTERS[letterIndex % 7];

  // Signed distance from the natural letter: -2 (double flat) to 2 (double sharp)
  const alteration = (pitchClass - semitones.indexOf(letter) + 18) % 12 - 6;
  const accidental = (alteration < 0 ? "b" : "#").repeat(Math.abs(alteration));

  // Octave belongs to the letter, not the sound: B#3 is the same pitch as C4
  const octave = Math.floor((pitch - alteration) / 12);
  return { key: `${letter.toLowerCase()}${accidental}/${octave}`, accidental };
}

// Function to create staff notation for a chord with dynamic import
async function createChordStaff(
  container: HTMLDivElement,
  chordNotes: string[],
  displayRoot: string
): Promise<void> {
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
    const { Accidental, Renderer, Stave, StaveNote, Voice, Formatter } = VexFlow;

    // Layout measures glyphs, so wait for the music font or the clef and notes overlap
    await document.fonts.ready;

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
    const spelledNotes = chordNotes.map(note => spellChordNote(note, displayRoot));

    // Create a chord (multiple notes at same time)
    const staveNote = new StaveNote({
      keys: spelledNotes.map(note => note.key),
      duration: 'q'
    });
    // VexFlow only draws accidentals that are added explicitly
    spelledNotes.forEach(({ accidental }, index) => {
      if (accidental) staveNote.addModifier(new Accidental(accidental), index);
    });
    const notes = [staveNote];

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
// `getVoicing` supplies the engine's prospective (voice-led) voicing;
// `voicingContext` is the last played chord, included in the effect deps so an
// open tooltip re-renders when the voicing context changes underneath it.
// `voicing` is an exact set of notes to show instead (used by the history).
function ChordStaffNotation({ chordSymbol, displayName, isVisible, getVoicing, voicingContext, voicing }: {
  chordSymbol: string;
  displayName?: string;
  isVisible: boolean;
  getVoicing?: (chord: string) => string[];
  voicingContext?: string | null;
  voicing?: string[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  // Place the popup above its chord, or below when there is no room above, and
  // keep it inside the window.
  useLayoutEffect(() => {
    const anchor = anchorRef.current?.parentElement;
    const popup = popupRef.current;
    if (!isVisible || !anchor || !popup) return;

    const margin = 8;
    const chordRect = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = popup;

    const above = chordRect.top - height - margin;
    const top = above >= margin
      ? above
      : Math.min(chordRect.bottom + margin, window.innerHeight - height - margin);
    const centered = chordRect.left + chordRect.width / 2 - width / 2;
    const left = Math.max(margin, Math.min(centered, window.innerWidth - width - margin));

    popup.style.top = `${top}px`;
    popup.style.left = `${left}px`;
  }, [isVisible]);

  useEffect(() => {
    if (isVisible && chordSymbol && chordVoicings[chordSymbol] && containerRef.current) {
      const sounded = voicing ?? getVoicing?.(chordSymbol);
      const notes = sounded ? raiseOneOctave(sounded) : getDisplayVoicing(chordSymbol);
      createChordStaff(containerRef.current, notes, splitChordSymbol(displayName || chordSymbol).root);
    }
  }, [chordSymbol, displayName, isVisible, getVoicing, voicingContext, voicing]);

  if (!isVisible) return null;

  return (
    <>
      <span ref={anchorRef} hidden />
      {/* Rendered on <body> so no scrolling panel can clip it */}
      {createPortal(
        <div
          ref={popupRef}
          className="fixed top-0 left-0 z-50 pointer-events-none bg-white rounded-lg shadow-lg border border-gray-300 p-2"
        >
          <div className="text-xs text-gray-600 mb-1 text-center">
            {getChordDisplayName(displayName || chordSymbol)}
          </div>
          <div ref={containerRef} className="chord-staff-container w-[150px] h-[120px]"></div>
        </div>,
        document.body
      )}
    </>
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
    return { animationClass: '' };
  }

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
  showAnimations,
  getVoicing,
  voicingContext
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
  getVoicing?: (chord: string) => string[];
  voicingContext?: string | null;
}) => {
  const handleClick = React.useCallback(() => onPlay(chordName), [onPlay, chordName]);
  const handleMouseEnter = React.useCallback(() => onMouseEnter(chordName), [onMouseEnter, chordName]);

  const buttonStyle = customClassName ||
    getChordButtonStyle(chordName, suggestions, suggestionsEnabled);
  const suggestion = suggestions[chordName];
  const { animationClass, icon } = getEmotionalAnimation(suggestion);
  const useAnimation = Boolean(suggestionsEnabled && showAnimations && animationClass);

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
        className={`w-full min-h-11 px-0.5 text-[13px] md:w-auto md:min-h-0 md:px-3 md:text-base py-2 rounded-lg font-semibold border border-transparent relative ${
          useAnimation ? animationClass : 'transition'
        } ${isActive ? "bg-blue-500 scale-95" : buttonStyle}`}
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
        getVoicing={getVoicing}
        voicingContext={voicingContext}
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
  /** Mode it was played in — spelling depends on it (Eb major vs D# minor). */
  keyMode: "major" | "minor";
  /** The notes that were actually played, so notation matches the sound. */
  voicing: string[];
}

// Legend component to explain color coding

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
            flex-1 px-2 py-3 md:py-1.5 rounded transition-colors text-xs font-medium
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
  const [smoothVoicing, setSmoothVoicing] = useState<boolean>(true); // Voice-led voicings; matches engine default

  const [showControls, setShowControls] = useState<boolean>(false); // Phones only: the controls panel starts closed
  const historyListRef = useRef<HTMLDivElement>(null);

  // Keep the newest chord in view: at the bottom of the sidebar list, or at the
  // left of the strip on phones.
  useEffect(() => {
    historyListRef.current?.scrollTo({ top: historyListRef.current.scrollHeight, left: 0 });
  }, [chordHistory, makeSuggestions]); // Suggest shows the legend, which resizes the list

  // The notation popup is fixed in place, so close it when anything scrolls.
  useEffect(() => {
    if (!hoveredChord && !hoveredHistoryId) return;
    const closePopups = (event: Event) => {
      // Playing a chord scrolls the history list by itself; that isn't the user moving away
      if (event.target === historyListRef.current) return;
      setHoveredChord(null);
      setHoveredHistoryId(null);
    };
    window.addEventListener('scroll', closePopups, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', closePopups, { capture: true });
  }, [hoveredChord, hoveredHistoryId]);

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
    const handleChordPlayed = ({ chord, timestamp, voicing }: ChordPlayedEvent) => {
      devLog('🎵 React received chord played event:', chord);
      setActiveChord(chord);
      setTimeout(() => setActiveChord(null), 250);

      // Add to chord history. Capture the key from the engine rather than React
      // state so the spelling is right even if the key changes later.
      const newEntry: ChordHistoryEntry = {
        chord,
        timestamp,
        id: crypto.randomUUID(),
        keyRoot: harmonyEngine.getCurrentKey().key,
        keyMode: harmonyEngine.getCurrentKey().mode === 'major' ? 'major' : 'minor',
        voicing
      };

      setChordHistory(prev => [...prev, newEntry].slice(-10)); // Limit history size
    };

    const handleSuggestionsUpdated = ({ suggestions }: { suggestions: Record<string, SuggestionInfo> }) => {
      devLog('🎯 React received suggestions update:', Object.keys(suggestions).length, 'suggestions');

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
    harmonyEngine.on<ChordPlayedEvent>('chord-played', handleChordPlayed);
    harmonyEngine.on<{ suggestions: Record<string, SuggestionInfo> }>('suggestions-updated', handleSuggestionsUpdated);
    harmonyEngine.on<{ key: string; mode: 'major' | 'minor' | 'harmonic-minor' }>('key-changed', handleKeyChanged);

    // Cleanup on unmount
    return () => {
      devLog('🧹 Cleaning up HarmonyEngine event listeners');
      harmonyEngine.off<ChordPlayedEvent>('chord-played', handleChordPlayed);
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
    // Suggestions are only hidden while off, not cleared, so turning them back on
    // shows them for the last chord right away.
    setMakeSuggestions(prev => !prev);
  }, []);

  const handleOctaveChange = useCallback((delta: number) => {
    const newOffset = octaveOffset + delta;
    // Clamp to -2 to +2
    const clampedOffset = Math.max(-2, Math.min(2, newOffset));
    setOctaveOffset(clampedOffset);
    harmonyEngine.setOctave(clampedOffset);
  }, [octaveOffset, harmonyEngine]);

  const handleSmoothVoicingToggle = useCallback(() => {
    const newState = !smoothVoicing;
    setSmoothVoicing(newState);
    harmonyEngine.setVoiceLeading(newState);
  }, [smoothVoicing, harmonyEngine]);

  // Stable callback so the notation tooltip can show the voicing a chord
  // would actually play with, given the previous chord.
  const getProspectiveVoicing = useCallback(
    (chord: string) => harmonyEngine.getProspectiveVoicing(chord),
    [harmonyEngine]
  );

  // Last played chord — lets open notation tooltips refresh when it changes.
  const lastPlayedChord = chordHistory.length > 0 ? chordHistory[chordHistory.length - 1].chord : null;

  // HarmonyEngine handles key/mode changes via events

  // Note: romanNumerals and degreeRoots no longer needed with chromatic integration

  // Memoize chromatic mapping to avoid recalculation on every render
  const chromaticMapping = useMemo(
    () => {
      const mapping = generateChromaticMapping(selectedKey, mode, scaleMode);
      // Rotate the mapping so the selected key is at index 0 (I chord at top)
      const keyIndex = semitones.indexOf(selectedKey);
      return [...mapping.slice(keyIndex), ...mapping.slice(0, keyIndex)];
    },
    [selectedKey, mode, scaleMode]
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
    <div className="flex flex-col md:flex-row min-h-screen bg-gray-900 text-white">
      {/* Main content */}
      <div className="flex-1 flex flex-col items-center p-2 pt-4 md:p-4 md:pt-8 min-w-0">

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
            const displayRoot = getEnharmonicSpelling(root, selectedKey, mode);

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
                  getVoicing={getProspectiveVoicing}
                  voicingContext={lastPlayedChord}
                />
              );
            });
          }

          // Use memoized groupedChordRows from above
          return (
            <div className="space-y-4 w-full md:w-auto max-w-6xl flex flex-col items-center">
              {groupedChordRows.map((group, i) => (
                <div key={i} className="text-center w-full">
                  <h2 className="text-lg font-semibold mb-2 text-gray-300">
                    {group.primary.romanNumeral}
                    {group.chromatic.some(c => c.borrowedFrom === "neapolitan") && " / bII"}
                    {group.chromatic.some(c => c.borrowedFrom === "parallel_minor" && c.root === semitones[(semitones.indexOf(group.primary.root) - 1 + 12) % 12]) && " / bIII"}
                  </h2>
                  <div className={`grid ${
                    chordDisplayMode === "some" ? "grid-cols-3" : "grid-cols-5"
                  } gap-x-1.5 gap-y-2.5 md:flex md:flex-wrap md:gap-2 md:justify-center md:items-center`}>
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

      {/* Controls and history: a bar pinned to the top on phones, a sidebar that
          stays in view from the md breakpoint up */}
      <div className="order-first md:order-none sticky top-0 z-20 w-full max-h-[85dvh] md:w-48 md:h-dvh md:max-h-none md:flex md:flex-col bg-gray-800 border-b md:border-b-0 md:border-l border-gray-700 px-3 py-2 md:p-4 overflow-y-auto flex-shrink-0">
        {/* Panochord Title */}
        <div className="flex items-center justify-between mb-2 md:block md:mb-4">
          <h1 className="text-2xl font-bold text-center rainbow-shimmer">Panochord</h1>
          <button
            onClick={() => setShowControls(!showControls)}
            aria-expanded={showControls}
            aria-controls="panochord-controls"
            className="md:hidden min-h-11 px-4 rounded text-sm bg-gray-700 hover:bg-gray-600"
          >
            {showControls ? "Done" : "Controls"}
          </button>
        </div>

        {/* Settings at top of sidebar */}
        <div className="mb-2 md:mb-4 space-y-2">
          {/* Key and mode selectors */}
          <div className="flex gap-2 md:block md:space-y-2">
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
              className="w-full min-w-0 min-h-11 md:min-h-0 px-2 py-1 text-base md:text-sm rounded bg-gray-700 border border-gray-600"
            >
              {/* Value stays the internal sharp name; the label is the spelling
                  a musician expects (Eb rather than D#). */}
              {roots.map((r) => (
                <option key={r} value={r}>
                  {getKeyDisplayName(r, mode)}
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
              className="w-full min-w-0 min-h-11 md:min-h-0 px-2 py-1 text-base md:text-sm rounded bg-gray-700 border border-gray-600"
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
                className="w-full min-w-0 min-h-11 md:min-h-0 px-2 py-1 text-base md:text-sm rounded bg-gray-700 border border-gray-600"
              >
                <option value="natural">Natural</option>
                <option value="harmonic">Harmonic</option>
              </select>
            )}
          </div>

          <div id="panochord-controls" className={`${showControls ? '' : 'hidden'} md:block space-y-2`}>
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
                className={`min-w-11 min-h-11 md:min-w-0 md:min-h-0 px-2 py-1 rounded text-xs font-bold transition ${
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
                className={`min-w-11 min-h-11 md:min-w-0 md:min-h-0 px-2 py-1 rounded text-xs font-bold transition ${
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
            className={`w-full min-h-11 md:min-h-0 px-2 py-1 rounded text-sm md:text-xs transition ${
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
            onClick={handleSmoothVoicingToggle}
            className={`w-full min-h-11 md:min-h-0 px-2 py-1 rounded text-sm md:text-xs transition ${
              smoothVoicing
                ? "bg-teal-600 hover:bg-teal-500"
                : "bg-gray-600 hover:bg-gray-500"
            }`}
            title="Voice each chord close to the previous one (common tones held, other voices moving minimally) instead of always root position"
          >
            <span className="inline-block min-w-[7rem]">
              {smoothVoicing ? "🎼 Voicing Smooth" : "🎼 Voicing Fixed"}
            </span>
          </button>

          <button
            onClick={handleSuggestionsToggle}
            className={`w-full min-h-11 md:min-h-0 px-2 py-1 rounded text-sm md:text-xs transition ${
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

          {/* Color Key / Legend */}
          <SuggestionLegend visible={makeSuggestions} />
          </div>
        </div>

        {/* History section: one scrolling line on phones, newest first */}
        <div className="flex items-center gap-2 md:contents">
        <div className="flex items-center flex-shrink-0 md:justify-between md:mb-2 md:pt-4 md:border-t border-gray-700">
          <h3 className="text-sm md:text-lg font-semibold text-gray-300">History</h3>
          {chordHistory.length > 0 && (
            <button
              onClick={clearHistory}
              className="text-xs text-gray-400 hover:text-gray-200 px-2 min-h-11 md:min-h-0 md:py-1 rounded hover:bg-gray-700 transition"
              title="Clear history"
            >
              Clear
            </button>
          )}
        </div>
        <div ref={historyListRef} className="relative flex-1 min-w-0 overflow-x-auto md:min-h-28 md:overflow-x-hidden md:overflow-y-auto">
          {chordHistory.length === 0 ? (
            <p className="text-gray-400 text-sm py-3 md:py-0 text-left md:text-center">No chords played yet</p>
          ) : (
            <div className="flex flex-row-reverse justify-end gap-2 md:block md:space-y-2 md:pb-5">
              {chordHistory.map((entry, index) => {
                // Calculate opacity based on position from end (newest = 1, oldest = 0.1)
                const reverseIndex = chordHistory.length - 1 - index;
                const opacity = Math.max(0.1, 1 - (reverseIndex * 0.12));
                const isNewest = index === chordHistory.length - 1;
                const entryDisplayName = getChordSymbolInKey(entry.chord, entry.keyRoot, entry.keyMode);

                return (
                  <div key={entry.id} className="relative">
                    <div
                      className={`
                        px-3 py-2 md:p-2 rounded bg-gray-700 text-center text-sm font-medium whitespace-nowrap
                        md:translate-y-[var(--stagger)] transition-all duration-300 ease-out
                        ${isNewest ? 'animate-[slideUp_0.3s_ease-out]' : ''}
                      `}
                      style={{
                        opacity,
                        '--stagger': `${reverseIndex * 2}px` // Slight stagger effect
                      } as React.CSSProperties}
                      title={showChordNames && !hoveredHistoryId ? getChordDisplayName(entryDisplayName) : undefined}
                      onMouseEnter={() => setHoveredHistoryId(entry.id)}
                      onMouseLeave={() => setHoveredHistoryId(null)}
                    >
                      {entryDisplayName}
                    </div>
                    <ChordStaffNotation
                      chordSymbol={entry.chord}
                      displayName={entryDisplayName}
                      voicing={entry.voicing}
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

    </div>
  );
}