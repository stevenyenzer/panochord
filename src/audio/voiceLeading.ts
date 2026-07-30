import { CHORD_INTERVALS, SEMITONES } from '../data/musicTheoryConstants';

// Automatic voice-leading voicings.
//
// Applies the same principles the suggestion system scores harmonically —
// common tones (getCommonToneCount) and stepwise/semitone motion — to actual
// register: the next chord is voiced as whichever inversion/octave placement
// keeps shared tones at the same pitch and moves the remaining voices the
// fewest semitones. Pure functions, no engine or browser state, so the
// algorithm can be exercised outside the DOM.
//
// Pitch space: integer semitones with 0 = C3 (the engine's base octave),
// independent of the global octave offset, which is applied only when
// converting to note names.

export const BASE_OCTAVE = 3;

// Candidates must stay inside C3..B5 — the range of NOTE_FREQUENCIES and a
// comfortable register for the synth voice.
const MIN_PITCH = 0; // C3
const MAX_PITCH = 35; // B5

// Weak pull toward the app's historical register (roots around octave 3) so a
// run of ascending or descending progressions can't drift the voicing to the
// range limits and stay there. Must stay well below 1 so it only breaks ties —
// voice movement is counted in whole semitones.
const CENTER_PITCH = 9;
const CENTER_WEIGHT = 0.1;

function splitChord(chordName: string): { root: string; quality: string } {
  const root =
    chordName.length >= 2 && (chordName[1] === '#' || chordName[1] === 'b')
      ? chordName.substring(0, 2)
      : chordName[0];
  return { root, quality: chordName.slice(root.length) };
}

/** Root-position voicing with the root in the base octave — the app's original fixed voicing. */
export function buildDefaultVoicing(chordName: string): number[] {
  const { root, quality } = splitChord(chordName);
  const rootIndex = SEMITONES.indexOf(root);
  if (rootIndex === -1) return [];
  const intervals = CHORD_INTERVALS[quality] || CHORD_INTERVALS[''];
  return intervals.map((semitones) => rootIndex + semitones);
}

/**
 * All close-position inversions of the chord at every octave placement that
 * fits the playable range. Root position at the default octave is generated
 * first so cost ties resolve toward the original voicing.
 */
function candidateVoicings(chordName: string): number[][] {
  const defaultVoicing = buildDefaultVoicing(chordName);
  if (defaultVoicing.length === 0) return [];

  const pitchClasses = defaultVoicing.map((p) => p % 12);
  const candidates: number[][] = [];

  for (let rotation = 0; rotation < pitchClasses.length; rotation++) {
    const stack: number[] = [];
    for (let i = 0; i < pitchClasses.length; i++) {
      let pitch = pitchClasses[(rotation + i) % pitchClasses.length];
      while (stack.length > 0 && pitch <= stack[stack.length - 1]) {
        pitch += 12;
      }
      stack.push(pitch);
    }
    // Default octave first so cost ties resolve toward the original register
    for (const octaveShift of [0, 12, -12, 24, -24]) {
      const voicing = stack.map((p) => p + octaveShift);
      if (voicing[0] >= MIN_PITCH && voicing[voicing.length - 1] <= MAX_PITCH) {
        candidates.push(voicing);
      }
    }
  }

  return candidates;
}

/**
 * Symmetric nearest-note movement cost between two voicings. Common tones held
 * at the same pitch cost 0; every other voice pays its distance in semitones,
 * so stepwise motion is naturally the cheapest non-common-tone move. Symmetry
 * keeps chords of different sizes (triad vs. 9th) comparable.
 */
function movementCost(from: number[], to: number[]): number {
  const oneWay = (xs: number[], ys: number[]) =>
    xs.reduce((sum, x) => sum + Math.min(...ys.map((y) => Math.abs(x - y))), 0);
  return oneWay(from, to) + oneWay(to, from);
}

/**
 * Voice the chord relative to the previously sounded voicing. With no previous
 * voicing (first chord, or after Clear) the original root-position voicing is
 * used, so a session always starts from the familiar register.
 */
export function chooseVoicing(chordName: string, previous: number[] | null): number[] {
  const defaultVoicing = buildDefaultVoicing(chordName);
  if (!previous || previous.length === 0 || defaultVoicing.length === 0) {
    return defaultVoicing;
  }

  let best = defaultVoicing;
  let bestCost = Infinity;

  for (const candidate of candidateVoicings(chordName)) {
    const mean = candidate.reduce((a, b) => a + b, 0) / candidate.length;
    const cost = movementCost(previous, candidate) + CENTER_WEIGHT * Math.abs(mean - CENTER_PITCH);
    if (cost < bestCost) {
      bestCost = cost;
      best = candidate;
    }
  }

  return best;
}

/** Convert internal pitches to note names, applying the global octave offset. */
export function pitchesToNotes(pitches: number[], octaveOffset: number = 0): string[] {
  return pitches.map((pitch) => {
    const noteName = SEMITONES[((pitch % 12) + 12) % 12];
    const octave = BASE_OCTAVE + Math.floor(pitch / 12) + octaveOffset;
    return noteName + octave;
  });
}

/**
 * Equal-temperament frequency (A4 = 440) computed from the note name. Covers
 * notes outside the NOTE_FREQUENCIES table — voice-led voicings and octave
 * offsets routinely leave the table's C3–B5 range.
 */
export function noteToFrequency(note: string): number | undefined {
  const octave = parseInt(note.slice(-1), 10);
  const noteName = note.slice(0, -1);
  const index = SEMITONES.indexOf(noteName);
  if (index === -1 || Number.isNaN(octave)) return undefined;
  const midi = (octave + 1) * 12 + index;
  return 440 * Math.pow(2, (midi - 69) / 12);
}
