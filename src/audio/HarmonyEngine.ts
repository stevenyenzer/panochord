import {
  CHORD_INTERVALS,
  SCALES,
  FUNCTIONAL_PROGRESSIONS,
  BORROWED_CHORDS,
  NOTE_FREQUENCIES,
  SEMITONES,
  type SuggestionInfo
} from '../data/musicTheoryConstants';

// iOS 17+ Audio Session API (not yet in TypeScript's lib.dom.d.ts)
interface AudioSession {
  type: string;
  state: string;
  onstatechange: (() => void) | null;
}
declare global {
  interface Navigator {
    audioSession?: AudioSession;
  }
}

// Dev-only logging helpers — stripped to no-ops in production builds
const isDev = import.meta.env.DEV;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const devLog = isDev ? (...args: any[]) => console.log(...args) : () => {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const devWarn = isDev ? (...args: any[]) => console.warn(...args) : () => {};

// LRU Cache implementation
class LRUCache<K, V> {
  private maxSize: number;
  private cache: Map<K, V>;
  private accessOrder: K[];

  constructor(maxSize: number = 100) {
    this.maxSize = maxSize;
    this.cache = new Map();
    this.accessOrder = [];
  }

  get(key: K): V | undefined {
    const value = this.cache.get(key);
    if (value !== undefined) {
      // Move to end (most recently used)
      this.accessOrder = this.accessOrder.filter(k => k !== key);
      this.accessOrder.push(key);
    }
    return value;
  }

  set(key: K, value: V): void {
    // Remove if exists (will re-add at end)
    if (this.cache.has(key)) {
      this.accessOrder = this.accessOrder.filter(k => k !== key);
    }

    // Check if we need to evict
    if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
      // Remove least recently used
      const lru = this.accessOrder.shift();
      if (lru !== undefined) {
        this.cache.delete(lru);
      }
    }

    this.cache.set(key, value);
    this.accessOrder.push(key);
  }

  has(key: K): boolean {
    return this.cache.has(key);
  }

  clear(): void {
    this.cache.clear();
    this.accessOrder = [];
  }

  size(): number {
    return this.cache.size;
  }
}

// Cache entry structure
interface CacheEntry {
  suggestions: Record<string, SuggestionInfo>;
  lastAccessed: number;
}

// Music context for calculations
interface MusicContext {
  key: string;
  mode: 'major' | 'minor' | 'harmonic-minor';
  history: string[];
}

type EventCallback<T = unknown> = (data: T) => void;

export interface ChordPlayedEvent {
  chord: string;
  timestamp: number;
}

export interface SuggestionsUpdatedEvent {
  suggestions: Record<string, SuggestionInfo>;
}

export interface TensionChangedEvent {
  tension: number;
}

export interface KeyChangedEvent {
  key: string;
  mode: "major" | "minor" | "harmonic-minor";
}

// Calculate the pitch direction based on root movement
function calculateChordDirection(fromChord: string, toChord: string): {
  direction: 'up' | 'down' | 'neutral';
  magnitude: number;
  arrows: string;
} {
  const getChordRoot = (chord: string): string => {
    return chord.length >= 2 && (chord[1] === '#' || chord[1] === 'b')
      ? chord.substring(0, 2)
      : chord[0];
  };

  const fromRoot = getChordRoot(fromChord);
  const toRoot = getChordRoot(toChord);

  const fromIndex = SEMITONES.indexOf(fromRoot);
  const toIndex = SEMITONES.indexOf(toRoot);

  // Calculate shortest distance considering octave wrap
  const upDistance = (toIndex - fromIndex + 12) % 12;
  const downDistance = (fromIndex - toIndex + 12) % 12;

  // Choose shortest path
  if (upDistance === 0) {
    return { direction: 'neutral', magnitude: 0, arrows: '' };
  } else if (upDistance <= downDistance) {
    // Moving up
    const magnitude = upDistance;
    let arrows: string;
    if (magnitude <= 2) arrows = '↑';
    else if (magnitude <= 4) arrows = '↑↑';
    else arrows = '↑↑↑';
    return { direction: 'up', magnitude, arrows };
  } else {
    // Moving down
    const magnitude = downDistance;
    let arrows: string;
    if (magnitude <= 2) arrows = '↓';
    else if (magnitude <= 4) arrows = '↓↓';
    else arrows = '↓↓↓';
    return { direction: 'down', magnitude, arrows };
  }
}

export class HarmonyEngine {
  private listeners = new Map<string, Set<EventCallback<unknown>>>();
  private audioContext: AudioContext | null = null;
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;
  private wasInterrupted = false;
  private unlockHandler: (() => void) | null = null;

  // Smart caching system with LRU eviction
  private suggestionCache = new LRUCache<string, CacheEntry>(50);
  private commonTonesCache = new LRUCache<string, number>(200);
  private chordToneCache = new LRUCache<string, string[]>(100);

  private currentContext: MusicContext = {
    key: 'C',
    mode: 'major',
    history: []
  };

  private octaveOffset: number = 0; // -2 to +2 range for octave shifting

  constructor() {
    this.setupAudioSession();
    this.setupUnlockListeners();
    this.setupSafariVisibilityHandling();
  }

  // iOS 17+ Audio Session API setup
  private setupAudioSession(): void {
    if ('audioSession' in navigator) {
      try {
        navigator.audioSession!.type = 'playback';
        devLog('✅ Audio session configured for playback (iOS 17+)');

        navigator.audioSession!.onstatechange = () => {
          devLog('🔊 Audio session state:', navigator.audioSession!.state);
        };
      } catch (error) {
        devWarn('⚠️ Audio Session API failed:', error);
      }
    }
  }

  // Setup unlock listeners for synchronous resume from user gesture
  private setupUnlockListeners(): void {
    this.unlockHandler = () => {
      if (this.isInitialized && this.audioContext) {
        // AudioContext already created, just resume if needed
        if (this.audioContext.state === 'suspended') {
          this.audioContext.resume().catch(err => {
            devWarn('⚠️ Resume from unlock failed:', err);
          });
        }
      }
    };

    // Use touchend (not touchstart) and other valid user gestures
    const events = ['touchend', 'click', 'keydown'];
    events.forEach(event => {
      document.addEventListener(event, this.unlockHandler!, { once: false });
    });
  }

  async initialize(): Promise<void> {
    // If already initialized, return immediately
    if (this.isInitialized) {
      return Promise.resolve();
    }

    // If initializing, return the existing promise
    if (this.initPromise) {
      return this.initPromise;
    }

    // Note: AudioContext creation has been moved to playChord for Safari
    // This method now just sets up other non-critical features
    this.initPromise = this.initializeInternal();
    return this.initPromise;
  }

  private async initializeInternal(): Promise<void> {
    try {
      devLog('🎵 Completing HarmonyEngine initialization...');

      // Non-critical initialization tasks can go here
      // But AudioContext MUST be created synchronously in playChord

      this.isInitialized = true;
      devLog('✅ HarmonyEngine initialization complete');

    } catch (error) {
      console.error('❌ Failed to initialize HarmonyEngine:', error);
      this.isInitialized = false;
      this.initPromise = null;
      throw error;
    }
  }

  private setupSafariVisibilityHandling() {
    // Handle visibility changes with state tracking
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) {
        // Page going to background
        devLog('🔍 Safari: Page hidden');
        if (this.audioContext && this.audioContext.state === 'running') {
          // Suspend to save power - but only if not playing
          // For now we don't suspend as chords are short
        }
      } else {
        // Page returning to foreground
        devLog('🔍 Safari: Page became visible');
        if (this.audioContext) {
          devLog('🔍 Safari: AudioContext state:', this.audioContext.state);

          const state = this.audioContext.state as string;
          if (state === 'closed') {
            devLog('🔄 Safari: Context closed, forcing recreation...');
            this.audioContext = null;
            this.isInitialized = false;
            this.initPromise = null;
          } else if (state === 'suspended' || state === 'interrupted') {
            // Try to resume from suspended/interrupted state (iOS 'interrupted' is non-standard)
            devLog('▶️ Safari: Attempting to resume AudioContext...');
            try {
              await this.audioContext.resume();
              devLog('✅ Safari: AudioContext resumed');
            } catch (err) {
              devWarn('⚠️ Safari: Failed to resume:', err);
            }
          }
        }
      }
    });

    // iOS fallback - pagehide/pageshow events
    window.addEventListener('pagehide', () => {
      devLog('🔍 iOS: Page hide event');
    });

    window.addEventListener('pageshow', async (event) => {
      devLog('🔍 iOS: Page show event (persisted:', (event as PageTransitionEvent).persisted, ')');
      if ((event as PageTransitionEvent).persisted && this.audioContext) {
        // Page was restored from back/forward cache
        const state = this.audioContext.state as string;
        if (state === 'suspended' || state === 'interrupted') {
          devLog('▶️ iOS: Resuming from page cache...');
          try {
            await this.audioContext.resume();
          } catch (err) {
            devWarn('⚠️ iOS: Failed to resume:', err);
          }
        }
      }
    });

    window.addEventListener('focus', async () => {
      if (this.audioContext && this.audioContext.state === 'closed') {
        devLog('🔄 Safari: Window focused with closed context, forcing recreation...');
        this.audioContext = null;
        this.isInitialized = false;
        this.initPromise = null;
      }
    });
  }

  // ============ CORE DYNAMIC CALCULATION METHODS ============

  private getChordRoot(chord: string): string {
    return chord.length >= 2 && (chord[1] === '#' || chord[1] === 'b')
      ? chord.substring(0, 2)
      : chord[0];
  }

  private getChordType(chord: string): string {
    const root = this.getChordRoot(chord);
    return chord.replace(root, '');
  }

  private getScaleDegree(chordRoot: string, keyRoot: string, mode: string): number {
    const keyIndex = SEMITONES.indexOf(keyRoot);
    const chordIndex = SEMITONES.indexOf(chordRoot);
    const scale = SCALES[mode as keyof typeof SCALES] || SCALES.major;

    const relativePosition = (chordIndex - keyIndex + 12) % 12;
    const degree = scale.indexOf(relativePosition);
    return degree !== -1 ? degree + 1 : -1; // 1-indexed, -1 for chromatic
  }

  private getCommonToneCount(chord1: string, chord2: string): number {
    const cacheKey = `${chord1}|${chord2}`;

    if (this.commonTonesCache.has(cacheKey)) {
      return this.commonTonesCache.get(cacheKey)!;
    }

    const intervals1 = CHORD_INTERVALS[this.getChordType(chord1)] || CHORD_INTERVALS[''];
    const intervals2 = CHORD_INTERVALS[this.getChordType(chord2)] || CHORD_INTERVALS[''];

    const root1 = SEMITONES.indexOf(this.getChordRoot(chord1));
    const root2 = SEMITONES.indexOf(this.getChordRoot(chord2));

    const notes1 = new Set(intervals1.map(i => (root1 + i) % 12));
    const notes2 = new Set(intervals2.map(i => (root2 + i) % 12));

    const commonCount = [...notes1].filter(n => notes2.has(n)).length;

    // Cache with LRU eviction (automatic)
    this.commonTonesCache.set(cacheKey, commonCount);
    return commonCount;
  }

  private getDiatonicRoot(degree: number, keyRoot: string, mode: string): string {
    const keyIndex = SEMITONES.indexOf(keyRoot);
    const scale = SCALES[mode as keyof typeof SCALES] || SCALES.major;

    if (degree < 1 || degree > scale.length) return keyRoot;

    const rootIndex = (keyIndex + scale[degree - 1]) % 12;
    return SEMITONES[rootIndex];
  }

  private calculateSuggestions(fromChord: string, context: MusicContext): Record<string, SuggestionInfo> {
    const startTime = performance.now();

    const suggestions: Record<string, SuggestionInfo> = {};

    // 1. Check functional progressions (highest priority)
    this.addFunctionalSuggestions(suggestions, fromChord, context);

    // 2. Check voice-leading possibilities (common tones)
    this.addVoiceLeadingSuggestions(suggestions, fromChord, context);

    // 3. Add borrowed chords if appropriate
    this.addBorrowedChordSuggestions(suggestions, fromChord, context);

    // 4. Add chromatic neighbors if space remains
    this.addChromaticSuggestions(suggestions, fromChord, context);

    const elapsed = performance.now() - startTime;
    if (elapsed > 10) {
      devWarn(`⚠️ Slow suggestion calculation: ${elapsed.toFixed(2)}ms for ${fromChord}`);
    }

    return this.prioritizeSuggestions(suggestions);
  }

  private addFunctionalSuggestions(
    suggestions: Record<string, SuggestionInfo>,
    fromChord: string,
    context: MusicContext
  ): void {
    devLog('🔧 addFunctionalSuggestions called for:', fromChord, 'in', context.key, context.mode);

    const fromRoot = this.getChordRoot(fromChord);
    const fromDegree = this.getScaleDegree(fromRoot, context.key, context.mode);

    devLog('  From root:', fromRoot, 'From degree:', fromDegree);

    if (fromDegree === -1) {
      devLog('  ⚠️ Not diatonic, returning early');
      return; // Not diatonic
    }

    const progressions = FUNCTIONAL_PROGRESSIONS[context.mode as keyof typeof FUNCTIONAL_PROGRESSIONS];
    if (!progressions) {
      devLog('  ⚠️ No progressions found for mode:', context.mode);
      return;
    }

    devLog('  Found', progressions.length, 'progressions to check');

    progressions.forEach(({ from, to, label, score }) => {
      devLog('  Checking progression:', from, '→', to, '(' + label + ')');

      if (from === fromDegree) {
        devLog('    ✅ Match! Processing progression', label);
        const targetRoot = this.getDiatonicRoot(to, context.key, context.mode);
        const targetChords = this.getCommonChordTypes(to, context.mode);

        devLog('    Target root:', targetRoot, 'Target chord types:', targetChords);

        targetChords.forEach(type => {
          const chordName = targetRoot + type;
          devLog('    Creating suggestion:', chordName, 'with label', label);

          // SPECIAL DEBUG FOR V→vi
          if (label === 'V→vi') {
            devLog('🎯 SPECIAL V→vi DEBUG:', {
              fromDegree,
              targetRoot,
              type,
              chordName,
              willAdd: !suggestions[chordName] || suggestions[chordName].score < score
            });
          }

          if (!suggestions[chordName] || suggestions[chordName].score < score) {
            suggestions[chordName] = {
              type: 'functional',
              score: score,
              label: label,
              priority: 'primary'
            };
            devLog('    ✅ Added suggestion:', chordName);

            // SPECIAL DEBUG FOR V→vi AMIN
            if (label === 'V→vi' && chordName === 'Amin') {
              devLog('🎯 SUCCESS: V→vi created Amin suggestion!', suggestions[chordName]);
            }
          } else {
            devLog('    ⚠️ Skipped (already exists or lower score)');
          }
        });
      }
    });
  }

  private addVoiceLeadingSuggestions(
    suggestions: Record<string, SuggestionInfo>,
    fromChord: string,
    context: MusicContext
  ): void {
    const diatonicRoots = this.getDiatonicRoots(context.key, context.mode);

    diatonicRoots.forEach(root => {
      ['', 'min', '7', 'maj7', 'm7'].forEach(type => {
        const targetChord = root + type;

        // Skip if already suggested as functional
        if (suggestions[targetChord]) {
          devLog('🚫 Voice-leading: Skipping', targetChord, '(already has', suggestions[targetChord].type, 'suggestion)');
          return;
        }

        const commonTones = this.getCommonToneCount(fromChord, targetChord);

        if (commonTones >= 2) {
          suggestions[targetChord] = {
            type: 'voice-leading',
            score: 0.7 + (commonTones * 0.05),
            label: `${commonTones}CT`,
            priority: 'secondary'
          };
        }
      });
    });
  }

  private addBorrowedChordSuggestions(
    suggestions: Record<string, SuggestionInfo>,
    _fromChord: string,
    context: MusicContext
  ): void {
    const borrowedChords = BORROWED_CHORDS[context.mode as keyof typeof BORROWED_CHORDS];
    if (!borrowedChords) return;

    borrowedChords.forEach(({ degree, quality, label, score }) => {
      const keyIndex = SEMITONES.indexOf(context.key);
      const rootIndex = (keyIndex + degree) % 12;
      const root = SEMITONES[rootIndex];
      const chordName = root + (quality === 'minor' ? 'min' : '');

      if (!suggestions[chordName]) {
        suggestions[chordName] = {
          type: 'borrowed',
          score: score,
          label: label,
          priority: 'tertiary'
        };
      }
    });
  }

  private addChromaticSuggestions(
    suggestions: Record<string, SuggestionInfo>,
    fromChord: string,
    _context: MusicContext
  ): void {
    const fromRoot = this.getChordRoot(fromChord);
    const fromIndex = SEMITONES.indexOf(fromRoot);

    // Half-step above and below
    const halfStepUp = SEMITONES[(fromIndex + 1) % 12];
    const halfStepDown = SEMITONES[(fromIndex + 11) % 12];

    [halfStepUp, halfStepDown].forEach(root => {
      if (!suggestions[root]) {
        suggestions[root] = {
          type: 'chromatic',
          score: 0.4,
          label: 'chr',
          priority: 'tertiary'
        };
      }
    });
  }

  private getCommonChordTypes(degree: number, mode: string): string[] {
    if (mode === 'major') {
      switch (degree) {
        case 1: case 4: case 5: return ['', '7', 'maj7']; // Major chords (I, IV, V)
        case 2: case 3: case 6: return ['min', 'm7']; // Minor chords (ii, iii, vi)
        case 7: return ['dim']; // Diminished (vii°)
        default: return [''];
      }
    } else if (mode === 'harmonic-minor') {
      switch (degree) {
        case 1: case 4: return ['min', 'm7']; // Minor chords (i, iv)
        case 5: return ['', '7', 'maj7']; // Major V chord in harmonic minor
        case 3: return ['aug', '']; // Augmented III in harmonic minor
        case 6: return ['', 'maj7']; // Major VI
        case 7: return ['dim']; // Diminished vii° (leading tone)
        case 2: return ['dim']; // Diminished ii°
        default: return ['min'];
      }
    } else { // natural minor
      switch (degree) {
        case 1: case 4: case 5: return ['min', 'm7']; // Minor chords (i, iv, v)
        case 3: case 6: case 7: return ['', 'maj7']; // Major chords (III, VI, VII)
        case 2: return ['dim']; // Diminished (ii°)
        default: return ['min'];
      }
    }
  }

  private getDiatonicRoots(keyRoot: string, mode: string): string[] {
    const keyIndex = SEMITONES.indexOf(keyRoot);
    const scale = SCALES[mode as keyof typeof SCALES] || SCALES.major;

    return scale.map(interval => SEMITONES[(keyIndex + interval) % 12]);
  }

  private prioritizeSuggestions(suggestions: Record<string, SuggestionInfo>): Record<string, SuggestionInfo> {
    // Sort by score and limit to top suggestions to avoid overwhelming UI
    const sorted = Object.entries(suggestions)
      .sort((a, b) => b[1].score - a[1].score);

    const limited = sorted.slice(0, 16); // Increase limit to capture important functional suggestions

    return Object.fromEntries(limited);
  }

  private getCachedOrCalculate(chord: string, context: MusicContext): Record<string, SuggestionInfo> {
    const cacheKey = `${chord}|${context.key}|${context.mode}|${context.history.slice(-2).join(',')}`;

    // Check cache
    const cached = this.suggestionCache.get(cacheKey);
    if (cached !== undefined) {
      cached.lastAccessed = Date.now();
      return cached.suggestions;
    }

    // Calculate
    const suggestions = this.calculateSuggestions(chord, context);

    // Cache with LRU eviction (automatic in LRUCache)
    this.suggestionCache.set(cacheKey, {
      suggestions,
      lastAccessed: Date.now()
    });

    return suggestions;
  }

  // evictLRUEntry no longer needed - LRUCache handles eviction automatically

  // ============ PUBLIC API METHODS ============

  async playChord(chordName: string): Promise<void> {
    devLog('🎵 PLAYING CHORD:', chordName);

    try {
      // CRITICAL FOR SAFARI: Create AudioContext synchronously if needed
      if (!this.audioContext) {
        // Set up audio session FIRST (iOS 17+)
        if ('audioSession' in navigator) {
          try {
            navigator.audioSession!.type = 'playback';
            devLog('✅ Audio session configured for playback (iOS 17+)');
          } catch (error) {
            devWarn('⚠️ Audio Session API failed:', error);
          }
        }

        // Create context synchronously
        const AudioContextClass = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextClass) {
          throw new Error('Web Audio API not supported');
        }

        this.audioContext = new AudioContextClass();
      }

      // At this point, audioContext must exist
      if (!this.audioContext) {
        throw new Error('Failed to create AudioContext');
      }

      devLog('🔊 Created AudioContext, state:', this.audioContext.state);

      // Set up state change listener
      this.audioContext.addEventListener('statechange', () => {
        const state = this.audioContext!.state as string;
        devLog('🔊 AudioContext state changed:', state);

        if (state === 'interrupted') {
          this.wasInterrupted = true;
        } else if (state === 'running' && this.wasInterrupted) {
          this.wasInterrupted = false;
        }
      });

      // CRITICAL FOR SAFARI: Resume synchronously (don't await!)
      if (this.audioContext.state === 'suspended') {
        devLog('▶️ Resuming AudioContext (synchronously for Safari)...');
        // Start resume but DON'T await - let it complete in background
        this.audioContext.resume().then(() => {
          devLog('✅ AudioContext resumed');
        }).catch(err => {
          devWarn('⚠️ Resume failed:', err);
        });
      }

      // CRITICAL FOR SAFARI: Play audio immediately while still in user gesture
      // Don't wait for initialization - play NOW
      const notes = this.buildChordVoicing(chordName);
      if (!notes || notes.length === 0) {
        devWarn(`No voicing for chord: ${chordName}`);
        return;
      }

      // Get the audio context we're using (guaranteed non-null at this point)
      const audioCtx = this.audioContext;
      const now = audioCtx.currentTime;
      const noteVolume = Math.min(0.15, 0.5 / notes.length);

      // Create master gain
      const masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(0.6, now);
      masterGain.connect(audioCtx.destination);

      // Track oscillators for cleanup
      const oscillators: OscillatorNode[] = [];
      let oscillatorsEnded = 0;
      const totalOscillators = notes.length;

      const cleanup = () => {
        oscillatorsEnded++;
        devLog(`🧹 Oscillator ended (${oscillatorsEnded}/${totalOscillators})`);

        if (oscillatorsEnded === totalOscillators) {
          devLog('🧹 All oscillators ended, cleaning up master gain');
          try {
            masterGain.disconnect();
          } catch {
            // Already disconnected, ignore
          }
        }
      };

      // CRITICAL FOR SAFARI: Create and start oscillators synchronously
      notes.forEach((note, index) => {
        const freq = NOTE_FREQUENCIES[note];
        devLog(`🎼 Note ${index + 1}: ${note} = ${freq}Hz`);

        if (!freq) {
          devWarn(`⚠️ No frequency found for note: ${note}`);
          return;
        }

        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const filter = audioCtx.createBiquadFilter();

        osc.type = "triangle";
        const detuning = (index - notes.length / 2) * 2;
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime(detuning, now);

        filter.type = "lowpass";
        filter.frequency.setValueAtTime(1000, now);
        filter.Q.setValueAtTime(0.5, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(noteVolume, now + 0.1);
        gain.gain.setValueAtTime(noteVolume, now + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 2.5);

        osc.onended = () => {
          devLog(`🧹 Cleaning up oscillator for ${note}`);
          try {
            gain.disconnect();
            filter.disconnect();
            osc.disconnect();
          } catch (error) {
            const errorObj = error as Error;
            devLog(`⚠️ Cleanup warning for ${note}:`, errorObj.message);
          }
          cleanup();
        };

        osc.connect(filter).connect(gain).connect(masterGain);

        oscillators.push(osc);
        devLog(`🎶 Starting oscillator for ${note} at ${freq}Hz with volume ${noteVolume}, detune ${detuning}`);

        // CRITICAL FOR SAFARI: Start immediately while in user gesture
        osc.start(now);
        osc.stop(now + 2.5);
      });

      devLog('✅ All oscillators created and started synchronously!');

      // NOW we can do async initialization in background if needed
      if (!this.isInitialized) {
        devLog('🔧 Completing initialization in background...');
        // Don't await - let it run in background
        this.initializeInternal().then(() => {
          devLog('✅ Background initialization complete');
        }).catch(err => {
          console.error('❌ Background initialization failed:', err);
        });
      }

      // Update music theory state (this can be async)
      const previousChord = this.currentContext.history[this.currentContext.history.length - 1];
      this.currentContext.history.push(chordName);
      if (this.currentContext.history.length > 10) {
        this.currentContext.history.shift();
      }

      // Calculate and emit suggestions (async is OK here)
      const suggestions = this.getCachedOrCalculate(chordName, this.currentContext);

      // Calculate tension
      const tension = this.calculateTension(chordName);

      // Emit events
      this.emit('chord-played', {
        chord: chordName,
        timestamp: Date.now()
      } as ChordPlayedEvent);

      // Add direction information to suggestions if we have a previous chord
      const suggestionsWithDirection: Record<string, SuggestionInfo> = {};

      if (previousChord) {
        Object.entries(suggestions).forEach(([suggestionChord, suggestionInfo]) => {
          const directionInfo = calculateChordDirection(previousChord, suggestionChord);
          suggestionsWithDirection[suggestionChord] = {
            ...suggestionInfo,
            direction: directionInfo.direction,
            arrows: directionInfo.arrows
          };
        });
      } else {
        Object.assign(suggestionsWithDirection, suggestions);
      }

      this.emit('suggestions-updated', {
        suggestions: suggestionsWithDirection
      } as SuggestionsUpdatedEvent);

      this.emit('tension-changed', {
        tension
      } as TensionChangedEvent);

      devLog('💡 Generated suggestions for', chordName, ':', suggestions);

    } catch (error) {
      console.error('❌ Failed to play chord:', error);
      throw error;
    }
  }

  private calculateTension(chord: string): number {
    const chordRoot = this.getChordRoot(chord);
    const keyIndex = SEMITONES.indexOf(this.currentContext.key);
    const chordIndex = SEMITONES.indexOf(chordRoot);

    const distance = Math.min(
      (chordIndex - keyIndex + 12) % 12,
      (keyIndex - chordIndex + 12) % 12
    );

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

    // Non-diatonic = moderate tension
    const degree = this.getScaleDegree(chordRoot, this.currentContext.key, this.currentContext.mode);
    if (degree === -1) {
      return 0.6;
    }

    return 0.3;
  }

  // playAudioChord method removed - audio playback now happens synchronously in playChord for Safari compatibility

  private buildChordVoicing(chordName: string): string[] {
    const root = this.getChordRoot(chordName);
    const quality = this.getChordType(chordName);

    const rootIndex = SEMITONES.indexOf(root);
    const intervals = CHORD_INTERVALS[quality] || CHORD_INTERVALS[''];

    return intervals.map((semitones) => {
      const pitchIndex = rootIndex + semitones;
      const octaveShift = Math.floor(pitchIndex / 12);
      const noteName = SEMITONES[pitchIndex % 12];
      const octave = 3 + octaveShift + this.octaveOffset;
      return noteName + octave;
    });
  }

  setKey(key: string, mode: 'major' | 'minor' | 'harmonic-minor'): void {
    devLog(`🔑 Changing key to ${key} ${mode}`);
    this.currentContext.key = key;
    this.currentContext.mode = mode;

    // Clear caches when key changes
    this.suggestionCache.clear();

    this.emit('key-changed', {
      key,
      mode
    } as KeyChangedEvent);
  }

  getCurrentKey(): { key: string; mode: 'major' | 'minor' | 'harmonic-minor' } {
    return {
      key: this.currentContext.key,
      mode: this.currentContext.mode
    };
  }

  setOctave(offset: number): void {
    // Clamp offset to reasonable range (-2 to +2)
    this.octaveOffset = Math.max(-2, Math.min(2, offset));
    devLog(`🎹 Octave offset set to ${this.octaveOffset}`);
  }

  getOctave(): number {
    return this.octaveOffset;
  }

  getHistory(): string[] {
    return [...this.currentContext.history];
  }

  clearHistory(): void {
    this.currentContext.history = [];
    this.suggestionCache.clear(); // Clear cache since history affects suggestions

    this.emit('tension-changed', { tension: 0.1 });
    this.emit('suggestions-updated', { suggestions: {} });
  }

  getChordSuggestions(lastChord?: string): Record<string, SuggestionInfo> {
    const chord = lastChord || this.currentContext.history[this.currentContext.history.length - 1];
    if (!chord) return {};

    return this.getCachedOrCalculate(chord, this.currentContext);
  }

  // Event system
  on<T = unknown>(event: string, callback: EventCallback<T>): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback as EventCallback<unknown>);
  }

  off<T = unknown>(event: string, callback: EventCallback<T>): void {
    this.listeners.get(event)?.delete(callback as EventCallback<unknown>);
  }

  private emit(event: string, data: unknown): void {
    this.listeners.get(event)?.forEach(callback => {
      try {
        callback(data);
      } catch (error) {
        console.error(`❌ Error in event listener for '${event}':`, error);
      }
    });
  }

  destroy(): void {
    devLog('🗑️ Destroying HarmonyEngine');

    // Remove unlock listeners
    if (this.unlockHandler) {
      const events = ['touchend', 'click', 'keydown'];
      events.forEach(event => {
        document.removeEventListener(event, this.unlockHandler!);
      });
      this.unlockHandler = null;
    }

    if (this.audioContext && this.audioContext.state !== 'closed') {
      this.audioContext.close().catch(err => {
        devWarn('⚠️ Error closing audio context during destroy:', err);
      });
    }

    this.listeners.clear();
    this.suggestionCache.clear();
    this.commonTonesCache.clear();
    this.chordToneCache.clear();
    this.audioContext = null;
    this.isInitialized = false;
    this.initPromise = null;
  }

  // Debug methods
  getState() {
    return {
      isInitialized: this.isInitialized,
      audioContextState: this.audioContext?.state,
      currentKey: `${this.currentContext.key}-${this.currentContext.mode}`,
      history: this.currentContext.history.slice(-5),
      cacheSize: this.suggestionCache.size(),
      commonTonesCacheSize: this.commonTonesCache.size()
    };
  }

  getCacheStats() {
    return {
      suggestions: this.suggestionCache.size(),
      commonTones: this.commonTonesCache.size(),
      chordTones: this.chordToneCache.size()
    };
  }
}