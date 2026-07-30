const fs = require('fs');
const path = require('path');

const semitones = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Define which chord types your app actually uses
const usedChordTypes = ["", "min", "7", "maj7", "m7", "dim", "aug", "sus2", "sus4", "9"];

// Music theory intervals
const majorScale = [0, 2, 4, 5, 7, 9, 11];
const minorScale = [0, 2, 3, 5, 7, 8, 10];

// Get all chord names that appear in your app
function getAllPossibleChords() {
  const chords = [];
  semitones.forEach(root => {
    usedChordTypes.forEach(type => {
      chords.push(root + type);
    });
  });
  return chords;
}

// Calculate semitone distance between two notes
function getSemitoneDistance(from, to) {
  const fromIndex = semitones.indexOf(from.replace(/[^A-G#]/g, ''));
  const toIndex = semitones.indexOf(to.replace(/[^A-G#]/g, ''));
  if (fromIndex === -1 || toIndex === -1) return 12;

  let distance = (toIndex - fromIndex + 12) % 12;
  return Math.min(distance, 12 - distance);
}

// Determine if a chord is diatonic in a key
function isDiatonicInKey(chordRoot, keyRoot, mode) {
  const keyIndex = semitones.indexOf(keyRoot);
  const chordIndex = semitones.indexOf(chordRoot);
  const scale = mode === 'major' ? majorScale : minorScale;

  const relativePosition = (chordIndex - keyIndex + 12) % 12;
  return scale.includes(relativePosition);
}

// Helper function to get scale degree
function getScaleDegree(chordRoot, keyRoot, mode) {
  const keyIndex = semitones.indexOf(keyRoot);
  const chordIndex = semitones.indexOf(chordRoot);
  const scale = mode === 'major' ? majorScale : minorScale;

  const relativePosition = (chordIndex - keyIndex + 12) % 12;
  const degree = scale.indexOf(relativePosition);
  return degree !== -1 ? degree + 1 : -1; // 1-indexed, -1 for chromatic
}

// Get functional suggestions with degree-based labels - OPTIMIZED
function getFunctionalSuggestions(chord, keyRoot, mode) {
  const suggestions = [];
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const fromDegree = getScaleDegree(chordRoot, keyRoot, mode);

  // Only include the most important functional relationships
  if (fromDegree === 5) { // V chord
    suggestions.push({ chord: keyRoot + (mode === 'major' ? '' : 'min'), label: 'V→I', score: 1.0 });

    // Add V→vi relationship (deceptive cadence)
    if (mode === 'major') {
      const vi = semitones[(semitones.indexOf(keyRoot) + 9) % 12]; // 6th degree
      suggestions.push({ chord: vi + 'min', label: 'V→vi', score: 0.75 });
    }
  }

  if (fromDegree === 4) { // IV chord
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    suggestions.push({ chord: dominant, label: 'IV→V', score: 0.95 });
    suggestions.push({ chord: keyRoot + (mode === 'major' ? '' : 'min'), label: 'IV→I', score: 1.0 });
  }

  if (fromDegree === 2) { // ii chord
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    suggestions.push({ chord: dominant, label: 'ii→V', score: 0.85 });
  }

  if (fromDegree === 1) { // I chord
    const subdominant = semitones[(semitones.indexOf(keyRoot) + 5) % 12];
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    suggestions.push({ chord: subdominant + (mode === 'major' ? '' : 'min'), label: 'I→IV', score: 0.85 });
    suggestions.push({ chord: dominant, label: 'I→V', score: 0.85 });
  }

  if (fromDegree === 6) { // vi chord in major
    const subdominant = semitones[(semitones.indexOf(keyRoot) + 5) % 12];
    const supertonic = semitones[(semitones.indexOf(keyRoot) + 2) % 12];
    suggestions.push({ chord: subdominant, label: 'vi→IV', score: 0.85 });
    suggestions.push({ chord: supertonic + 'min', label: 'vi→ii', score: 0.85 });
  }

  return suggestions.slice(0, 3); // Limit to top 3
}

// Helper to get chord tones for common tone calculation
function getChordTones(chord) {
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const chordType = chord.replace(chordRoot, '');
  const rootIndex = semitones.indexOf(chordRoot);

  const intervals = {
    "": [0, 4, 7],
    "min": [0, 3, 7],
    "7": [0, 4, 7, 10],
    "maj7": [0, 4, 7, 11],
    "m7": [0, 3, 7, 10],
    "dim": [0, 3, 6],
    "aug": [0, 4, 8],
    "sus2": [0, 2, 7],
    "sus4": [0, 5, 7],
    "9": [0, 4, 7, 10, 14]
  };

  const chordIntervals = intervals[chordType] || intervals[""];
  return chordIntervals.map(interval => semitones[(rootIndex + interval) % 12]);
}

// Helper to count common tones
function getCommonTonesCount(chord1, chord2) {
  const tones1 = getChordTones(chord1);
  const tones2 = getChordTones(chord2);
  return tones1.filter(tone => tones2.includes(tone)).length;
}

// Get voice leading suggestions - OPTIMIZED
function getVoiceLeadingSuggestions(chord, keyRoot, mode) {
  const suggestions = [];
  const chordRoot = chord.replace(/[^A-G#]/g, '');

  // Only check diatonic chords for voice leading
  const diatonicChords = [];
  semitones.forEach((root, idx) => {
    if (isDiatonicInKey(root, keyRoot, mode)) {
      // Add basic triads only for diatonic roots
      diatonicChords.push(root);
      diatonicChords.push(root + 'min');
      diatonicChords.push(root + '7');
      diatonicChords.push(root + 'maj7');
    }
  });

  // Calculate common tones with diatonic chords only
  diatonicChords.forEach(targetChord => {
    if (targetChord === chord) return;

    const commonTones = getCommonTonesCount(chord, targetChord);
    if (commonTones >= 2) {
      suggestions.push({
        chord: targetChord,
        label: `${commonTones}CT`,
        score: commonTones >= 3 ? 0.8 : 0.7
      });
    }
  });

  return suggestions
    .sort((a, b) => b.score - a.score)
    .slice(0, 3); // Limit to top 3
}

// Calculate tension based on chord function
function calculateTension(chord, keyRoot, mode) {
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const distance = getSemitoneDistance(chordRoot, keyRoot);

  // Dominant = high tension
  if (distance === 7 && (chord.includes('7') || chord === chordRoot)) {
    return 0.8;
  }

  // Subdominant = medium tension
  if (distance === 5) {
    return 0.5;
  }

  // Tonic = low tension
  if (distance === 0) {
    return 0.1;
  }

  // Leading tone = very high tension
  if (distance === 11 || distance === 1) {
    return 0.9;
  }

  // Chromatic = moderate tension
  if (!isDiatonicInKey(chordRoot, keyRoot, mode)) {
    return 0.6;
  }

  return 0.3;
}

// Main generation function - OPTIMIZED
function generateHarmonicRelationships() {
  const relationships = {};
  const allChords = getAllPossibleChords();

  console.log('Generating optimized harmonic relationships...');
  console.log(`Total chords to process: ${allChords.length} chords × 24 keys = ${allChords.length * 24} entries`);

  // For each key (major and minor)
  semitones.forEach(keyRoot => {
    ['major', 'minor'].forEach(mode => {
      const keyName = `${keyRoot}-${mode}`;
      relationships[keyName] = {};

      console.log(`Processing ${keyName}...`);

      // For EVERY possible chord (including chromatic)
      allChords.forEach(chord => {
        const chordRoot = chord.replace(/[^A-G#]/g, '');

        // Skip non-diatonic chords to reduce file size (except for important borrowed chords)
        const isDiatonic = isDiatonicInKey(chordRoot, keyRoot, mode);
        const isImportantBorrowed = mode === 'major' && [
          semitones[(semitones.indexOf(keyRoot) + 10) % 12], // bVII
          semitones[(semitones.indexOf(keyRoot) + 3) % 12],  // bIII
          semitones[(semitones.indexOf(keyRoot) + 8) % 12]   // bVI
        ].includes(chordRoot);

        // Only include diatonic and important borrowed chords
        if (!isDiatonic && !isImportantBorrowed) {
          return;
        }

        // Get suggestions with labels
        const functional = getFunctionalSuggestions(chord, keyRoot, mode);
        const voiceLeading = getVoiceLeadingSuggestions(chord, keyRoot, mode);

        // Build the suggestions object
        const suggestions = {};

        // Add functional suggestions
        functional.forEach(({ chord: target, label, score }) => {
          if (allChords.includes(target)) {
            suggestions[target] = {
              type: 'functional',
              score: score,
              label: label,
              priority: 'primary'
            };
          }
        });

        // Add voice leading suggestions
        voiceLeading.forEach(({ chord: target, label, score }) => {
          if (allChords.includes(target) && !suggestions[target]) {
            suggestions[target] = {
              type: 'voice-leading',
              score: score,
              label: label,
              priority: 'secondary'
            };
          }
        });

        // Only add entry if there are suggestions
        if (Object.keys(suggestions).length > 0) {
          relationships[keyName][chord] = {
            suggestions,
            tension: calculateTension(chord, keyRoot, mode)
          };
        }
      });
    });
  });

  return relationships;
}

// Generate the data
const relationships = generateHarmonicRelationships();

// Create output directory
const outputDir = path.join(process.cwd(), 'src', 'data');
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// Write the file
const outputPath = path.join(outputDir, 'harmonicRelationships.ts');
const fileContent = `// Auto-generated optimized harmonic relationships data
// Generated on ${new Date().toISOString()}
// Focused on diatonic and common borrowed chords for reduced file size

export interface SuggestionInfo {
  type: string;
  score: number;
  label: string;
  priority: 'primary' | 'secondary' | 'tertiary';
  direction?: 'up' | 'down' | 'neutral';
  arrows?: string;
}

export interface ChordRelationshipData {
  suggestions: Record<string, SuggestionInfo>;
  tension: number;
}

export const HARMONIC_RELATIONSHIPS: Record<string, Record<string, ChordRelationshipData>> = ${JSON.stringify(relationships, null, 2)};
`;

fs.writeFileSync(outputPath, fileContent);

// Check file size and stats
const stats = fs.statSync(outputPath);
const fileSizeKB = (stats.size / 1024).toFixed(2);
const totalEntries = Object.keys(relationships).reduce((sum, key) => {
  return sum + Object.keys(relationships[key]).length;
}, 0);

console.log('✅ Generation complete!');
console.log(`📊 Statistics:`);
console.log(`   - File size: ${fileSizeKB} KB`);
console.log(`   - Total entries: ${totalEntries}`);
console.log(`   - Keys: ${Object.keys(relationships).length}`);

const avgSuggestions = Object.values(relationships).reduce((sum, keyData) => {
  return sum + Object.values(keyData).reduce((s, chord) => {
    return s + Object.keys(chord.suggestions || {}).length;
  }, 0);
}, 0) / Math.max(totalEntries, 1);

console.log(`   - Average suggestions per chord: ${avgSuggestions.toFixed(2)}`);

if (stats.size > 500000) {
  console.warn(`⚠️ Warning: File is larger than 500KB (${fileSizeKB} KB)`);
}