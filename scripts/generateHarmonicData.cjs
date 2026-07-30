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

// Get functional suggestions with degree-based labels
function getFunctionalSuggestions(chord, keyRoot, mode) {
  const suggestions = [];
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const fromDegree = getScaleDegree(chordRoot, keyRoot, mode);

  // Build functional relationships based on common progressions
  const relationships = [];

  if (fromDegree === 5) { // V chord
    relationships.push({ chord: keyRoot, label: 'V→I' });
    relationships.push({ chord: keyRoot + (mode === 'major' ? '' : 'min'), label: 'V→I' });

    // Add V→vi relationship (deceptive cadence)
    if (mode === 'major') {
      const vi = semitones[(semitones.indexOf(keyRoot) + 9) % 12]; // 6th degree
      relationships.push({ chord: vi + 'min', label: 'V→vi' });
    }
  }

  if (fromDegree === 4) { // IV chord
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    relationships.push({ chord: dominant, label: 'IV→V' });
    relationships.push({ chord: dominant + '7', label: 'IV→V' });
    relationships.push({ chord: keyRoot, label: 'IV→I' });
  }

  if (fromDegree === 2) { // ii chord
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    relationships.push({ chord: dominant, label: 'ii→V' });
    relationships.push({ chord: dominant + '7', label: 'ii→V' });
  }

  if (fromDegree === 1) { // I chord
    const subdominant = semitones[(semitones.indexOf(keyRoot) + 5) % 12];
    const dominant = semitones[(semitones.indexOf(keyRoot) + 7) % 12];
    relationships.push({ chord: subdominant, label: 'I→IV' });
    relationships.push({ chord: dominant, label: 'I→V' });
  }

  if (fromDegree === 6) { // vi chord
    const subdominant = semitones[(semitones.indexOf(keyRoot) + 5) % 12];
    const supertonic = semitones[(semitones.indexOf(keyRoot) + 2) % 12];
    relationships.push({ chord: subdominant, label: 'vi→IV' });
    relationships.push({ chord: supertonic + 'min', label: 'vi→ii' });
  }

  return relationships.slice(0, 5);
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

// Get voice leading suggestions with common tone counts
function getVoiceLeadingSuggestions(chord, allChords) {
  const relationships = [];
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const chordType = chord.replace(chordRoot, '');

  // Test common tone relationships with other chords
  allChords.forEach(targetChord => {
    if (targetChord === chord) return;

    const commonTones = getCommonTonesCount(chord, targetChord);
    if (commonTones >= 1) {
      relationships.push({
        chord: targetChord,
        label: `${commonTones}CT`,
        commonTones
      });
    }
  });

  // Sort by common tones count and return top suggestions
  return relationships
    .sort((a, b) => b.commonTones - a.commonTones)
    .slice(0, 5);
}

// Get chromatic neighbor chords with labels
function getChromaticSuggestions(chord) {
  const chordRoot = chord.replace(/[^A-G#]/g, '');
  const relationships = [];

  // Half-step above and below
  const halfStepUp = semitones[(semitones.indexOf(chordRoot) + 1) % 12];
  const halfStepDown = semitones[(semitones.indexOf(chordRoot) + 11) % 12];

  relationships.push({ chord: halfStepUp, label: 'chr' });
  relationships.push({ chord: halfStepDown, label: 'chr' });

  // Diminished passing chords
  relationships.push({ chord: halfStepUp + 'dim', label: 'chr' });
  relationships.push({ chord: halfStepDown + 'dim', label: 'chr' });

  return relationships.slice(0, 3);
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

// Main generation function
function generateHarmonicRelationships() {
  const relationships = {};
  const commonTonesMatrix = {};
  const allChords = getAllPossibleChords();

  console.log('Generating complete harmonic relationships...');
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

        // Get suggestions with labels
        const functional = getFunctionalSuggestions(chord, keyRoot, mode);
        const voiceLeading = getVoiceLeadingSuggestions(chord, allChords);
        const chromatic = getChromaticSuggestions(chord);

        // Build the suggestions object in the format the app expects
        const suggestions = {};

        // Add functional suggestions with degree labels
        functional.forEach(({ chord: target, label }) => {
          if (allChords.includes(target)) {
            suggestions[target] = {
              type: 'functional',
              score: label.includes('V→I') ? 1.0 : label.includes('IV→V') ? 0.95 : 0.85,
              label: label,
              priority: 'primary'
            };
          }
        });

        // Add voice leading suggestions with common tone labels
        voiceLeading.forEach(({ chord: target, label }) => {
          if (allChords.includes(target) && !suggestions[target]) {
            const commonTones = parseInt(label.replace('CT', ''));
            suggestions[target] = {
              type: 'voice-leading',
              score: commonTones >= 3 ? 0.8 : commonTones >= 2 ? 0.7 : 0.6,
              label: label,
              priority: commonTones >= 2 ? 'secondary' : 'tertiary'
            };
          }
        });

        // Add chromatic suggestions with simple labels
        chromatic.forEach(({ chord: target, label }) => {
          if (allChords.includes(target) && !suggestions[target]) {
            suggestions[target] = {
              type: 'chromatic',
              score: 0.4,
              label: label,
              priority: 'tertiary'
            };
          }
        });

        // Add some modal suggestions for borrowed chords
        if (isDiatonicInKey(chordRoot, keyRoot, mode)) {
          if (mode === 'major') {
            const bVII = semitones[(semitones.indexOf(keyRoot) + 10) % 12];
            const bIII = semitones[(semitones.indexOf(keyRoot) + 3) % 12];
            const bVI = semitones[(semitones.indexOf(keyRoot) + 8) % 12];

            [bVII, bIII, bVI].forEach(modalRoot => {
              if (allChords.includes(modalRoot) && !suggestions[modalRoot]) {
                suggestions[modalRoot] = {
                  type: 'modal',
                  score: 0.5,
                  label: 'modal',
                  priority: 'tertiary'
                };
              }
            });
          }
        }

        relationships[keyName][chord] = {
          suggestions,
          tension: calculateTension(chord, keyRoot, mode)
        };

        // Store common tones for reference
        functional.concat(voiceLeading).forEach(rel => {
          const targetChord = rel.chord; // Extract the chord string from the relationship object
          if (targetChord && typeof targetChord === 'string') {
            const key = `${chord}|${targetChord}`;
            if (!commonTonesMatrix[key]) {
              commonTonesMatrix[key] = getCommonTonesCount(chord, targetChord);
            }
          }
        });
      });
    });
  });

  return { relationships, commonTonesMatrix };
}

// Generate the data
const { relationships, commonTonesMatrix } = generateHarmonicRelationships();

// Create output directory
const outputDir = path.join(process.cwd(), 'src', 'data');
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// Write the file
const outputPath = path.join(outputDir, 'harmonicRelationships.ts');
const fileContent = `// Auto-generated complete harmonic relationships data
// Generated on ${new Date().toISOString()}
// Includes ALL chromatic chords for complete harmonic coverage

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

export const COMMON_TONES: Record<string, number> = ${JSON.stringify(commonTonesMatrix, null, 2)};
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
console.log(`   - Chords per key: ${getAllPossibleChords().length}`);
console.log(`   - Average suggestions per chord: ${
  Object.values(relationships).reduce((sum, keyData) => {
    return sum + Object.values(keyData).reduce((s, chord) => {
      return s + Object.keys(chord.suggestions || {}).length;
    }, 0);
  }, 0) / totalEntries
}.toFixed(2)}`);

if (stats.size > 1000000) {
  console.warn(`⚠️ Warning: File is larger than 1MB (${fileSizeKB} KB)`);
  console.log('Consider reducing the number of suggestion types if this is too large.');
}