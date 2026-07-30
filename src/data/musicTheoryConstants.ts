/**
 * Minimal, immutable music theory constants
 * These are the only pre-computed values we need - everything else is calculated dynamically
 */

// Chord interval structures (semitones from root)
export const CHORD_INTERVALS: Record<string, number[]> = {
  '': [0, 4, 7],           // Major triad
  'min': [0, 3, 7],        // Minor triad
  '7': [0, 4, 7, 10],      // Dominant 7th
  'maj7': [0, 4, 7, 11],   // Major 7th
  'm7': [0, 3, 7, 10],     // Minor 7th
  'dim': [0, 3, 6],        // Diminished
  'aug': [0, 4, 8],        // Augmented
  'sus2': [0, 2, 7],       // Sus2
  'sus4': [0, 5, 7],       // Sus4
  '9': [0, 4, 7, 10, 14]   // 9th chord
};

// Scale structures
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'harmonic-minor': [0, 2, 3, 5, 7, 8, 11]
};

// Core functional progressions (degree-based, not chord-specific)
// Every degree 1-7 of every mode has at least one outgoing progression, so no
// chord is a dead end that produces zero functional suggestions.
// Labels are user-facing badges — each must match its from/to degrees using the
// Roman numeral case for that mode (see ROMAN_NUMERALS below).
export const FUNCTIONAL_PROGRESSIONS = {
  major: [
    { from: 1, to: 4, label: 'I→IV', score: 0.85 },
    { from: 1, to: 5, label: 'I→V', score: 0.85 },
    { from: 1, to: 6, label: 'I→vi', score: 0.75 },
    { from: 2, to: 5, label: 'ii→V', score: 0.85 },
    { from: 3, to: 6, label: 'iii→vi', score: 0.8 },
    { from: 3, to: 4, label: 'iii→IV', score: 0.75 },
    { from: 4, to: 1, label: 'IV→I', score: 1.0 },
    { from: 4, to: 5, label: 'IV→V', score: 0.95 },
    { from: 4, to: 2, label: 'IV→ii', score: 0.6 },
    { from: 5, to: 1, label: 'V→I', score: 1.0 },
    { from: 5, to: 6, label: 'V→vi', score: 0.75 }, // Deceptive cadence
    { from: 6, to: 2, label: 'vi→ii', score: 0.85 },
    { from: 6, to: 4, label: 'vi→IV', score: 0.85 },
    { from: 7, to: 1, label: 'vii°→I', score: 0.9 } // Leading tone resolution
  ],
  minor: [
    { from: 1, to: 4, label: 'i→iv', score: 0.85 },
    { from: 1, to: 5, label: 'i→v', score: 0.85 },
    { from: 1, to: 6, label: 'i→VI', score: 0.7 },
    { from: 1, to: 7, label: 'i→VII', score: 0.7 },
    { from: 1, to: 3, label: 'i→III', score: 0.7 },
    { from: 2, to: 5, label: 'ii°→v', score: 0.85 },
    { from: 3, to: 6, label: 'III→VI', score: 0.75 },
    { from: 3, to: 7, label: 'III→VII', score: 0.7 },
    { from: 4, to: 1, label: 'iv→i', score: 1.0 },
    { from: 4, to: 5, label: 'iv→v', score: 0.95 },
    { from: 5, to: 1, label: 'v→i', score: 1.0 },
    { from: 5, to: 6, label: 'v→VI', score: 0.7 },
    { from: 6, to: 3, label: 'VI→III', score: 0.85 },
    { from: 7, to: 1, label: 'VII→i', score: 0.85 }, // Modal/rock cadence
    { from: 7, to: 3, label: 'VII→III', score: 0.85 }
  ],
  'harmonic-minor': [
    { from: 1, to: 4, label: 'i→iv', score: 0.85 },
    { from: 1, to: 5, label: 'i→V', score: 0.85 },
    { from: 2, to: 5, label: 'ii°→V', score: 0.85 },
    { from: 3, to: 1, label: 'III+→i', score: 0.7 }, // Augmented III holds the raised 7th
    { from: 4, to: 1, label: 'iv→i', score: 1.0 },
    { from: 4, to: 5, label: 'iv→V', score: 0.95 },
    { from: 5, to: 1, label: 'V→i', score: 1.0 },
    { from: 5, to: 6, label: 'V→VI', score: 0.75 }, // Deceptive cadence
    { from: 6, to: 3, label: 'VI→III+', score: 0.85 },
    { from: 7, to: 1, label: 'vii°→i', score: 0.9 }, // Leading tone resolution
    { from: 7, to: 3, label: 'vii°→III+', score: 0.75 }
  ]
};

// Borrowed chord relationships (for modal interchange)
// `semitoneOffset` is a chromatic distance from the key root in semitones, NOT a
// scale degree — bVII is 10 semitones up, a perfect fourth is 5.
export const BORROWED_CHORDS = {
  major: [
    { semitoneOffset: 10, quality: 'major', label: 'bVII', score: 0.7 }, // Flat 7
    { semitoneOffset: 3, quality: 'major', label: 'bIII', score: 0.6 },  // Flat 3
    { semitoneOffset: 8, quality: 'major', label: 'bVI', score: 0.6 }    // Flat 6
  ],
  minor: [
    { semitoneOffset: 5, quality: 'major', label: 'IV', score: 0.7 },    // Major IV in minor
    { semitoneOffset: 7, quality: 'major', label: 'V', score: 0.8 }      // Major V in minor
  ],
  'harmonic-minor': [
    { semitoneOffset: 5, quality: 'major', label: 'IV', score: 0.7 },     // Major IV borrowed from major
    { semitoneOffset: 10, quality: 'major', label: 'bVII', score: 0.6 }   // Flat 7 borrowed from natural minor
  ]
};

// Single source of truth for which chord qualities are diatonic on each scale
// degree, keyed by mode -> degree (1-7) -> allowed chord suffixes.
// Both the suggestion engine (which qualities to offer) and the UI's "In Key"
// brightness check read this table, so the two can no longer drift apart.
// Every entry is strictly derivable from the mode's scale: a quality appears
// only if all of its notes are in the scale. Sevenths with no entry in
// CHORD_INTERVALS (minor-major 7th, half-diminished, diminished 7th) are
// omitted rather than approximated.
export const DIATONIC_QUALITIES: Record<string, Record<number, string[]>> = {
  major: {
    1: ['', 'maj7'],   // I  - C E G (B)
    2: ['min', 'm7'],  // ii - D F A (C)
    3: ['min', 'm7'],  // iii- E G B (D)
    4: ['', 'maj7'],   // IV - F A C (E)
    5: ['', '7'],      // V  - G B D (F)
    6: ['min', 'm7'],  // vi - A C E (G)
    7: ['dim']         // vii° - B D F; B D F A is a half-diminished 7th
  },
  minor: {
    1: ['min', 'm7'],  // i   - A C E (G)
    2: ['dim'],        // ii° - B D F; B D F A is a half-diminished 7th
    3: ['', 'maj7'],   // III - C E G (B)
    4: ['min', 'm7'],  // iv  - D F A (C)
    5: ['min', 'm7'],  // v   - E G B (D)
    6: ['', 'maj7'],   // VI  - F A C (E)
    7: ['', '7']       // VII - G B D (F)
  },
  'harmonic-minor': {
    1: ['min'],        // i   - A C E; A C E G# is a minor-major 7th
    2: ['dim'],        // ii° - B D F
    3: ['aug'],        // III+- C E G#; C E G is not in harmonic minor
    4: ['min', 'm7'],  // iv  - D F A (C)
    5: ['', '7'],      // V   - E G# B (D); E G# B D# is not in the scale
    6: ['', 'maj7'],   // VI  - F A C (E)
    7: ['dim']         // vii°- G# B D; G# B D F is a diminished 7th
  }
};

// Note frequencies for audio synthesis
export const NOTE_FREQUENCIES: Record<string, number> = {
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

// Semitone array for calculations
export const SEMITONES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Roman numerals for display
export const ROMAN_NUMERALS = {
  major: ["I", "ii", "iii", "IV", "V", "vi", "vii°"],
  minor: ["i", "ii°", "III", "iv", "v", "VI", "VII"],
  harmonicMinor: ["i", "ii°", "III+", "iv", "V", "VI", "vii°"]
};

// Suggestion type interface
// 'modal' is the single canonical name for borrowed/modal-interchange chords —
// it matches the legend wording and the key in the button style map.
export interface SuggestionInfo {
  type: 'functional' | 'voice-leading' | 'chromatic' | 'modal';
  score: number;
  label: string;
  priority: 'primary' | 'secondary' | 'tertiary';
  direction?: 'up' | 'down' | 'neutral';
  arrows?: string;
  /** Number of notes shared with the previous chord (voice-leading only). */
  commonTones?: number;
}