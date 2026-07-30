# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Panochord is a React-based songwriting chord player application built with TypeScript, Vite, and TailwindCSS. The app provides real-time chord playback with Web Audio API synthesis, intelligent harmonic suggestions, and visual music notation. It features a comprehensive chromatic chord system displaying all 12 semitone roots, organized by key and mode (major/minor/harmonic minor) with Roman numeral notation.

## Current Implementation Status

### Chromatic Integration - COMPLETE ✅
The app features a comprehensive chromatic chord layout that:
- Displays all 12 chromatic roots grouped by Roman numeral degree
- All chords render with uniform opacity/brightness
- Groups chromatic neighbors with their diatonic counterparts
- Eliminates the need for separate "chromatic" sections
- Maintains intelligent chord suggestion system for all chromatic possibilities
- Visual differentiation comes only from chord suggestions (when enabled)

## Common Development Commands

- `npm run dev` - Start development server with hot reload
- `npm run build` - Build for production (runs TypeScript check + Vite build)
- `npm run lint` - Run ESLint for code quality checks
- `npm run preview` - Preview production build locally

### Testing
Currently no test framework is configured. Tests would need to be set up if adding test coverage.

## Deployment

- `./deploy.sh` - Deploy to Namecheap hosting via SSH on port 21098
- `./ftp-deploy.sh` - Alternative FTP deployment script
- **Automatic deployment** via GitHub Actions on push to main branch
- Deploys to `public_html/chords/` directory, accessible at `yenzer.net/chords/`
- SSH key authentication required for manual deployment
- FTP credentials required for GitHub Actions (stored as repository secrets)

## Architecture

### Core Structure
The application follows a clean separation between UI (React components) and music logic (HarmonyEngine):

**Main Application Layer** (`src/App.tsx`)
- Single-page React component managing all UI state
- Renders chord buttons with uniform styling and optional suggestion highlights
- Handles user interactions and displays chord history
- Subscribes to HarmonyEngine events for audio playback and suggestions
- ~1800 lines - contains all UI logic, chord button rendering, and styling calculations

**Music Theory & Audio Engine** (`src/audio/HarmonyEngine.ts`)
- Event-driven architecture with `.on()`, `.off()`, `.emit()` pattern
- Manages Web Audio API context lifecycle (critical for iOS/Safari compatibility)
- Implements intelligent chord suggestion algorithm with LRU caching
- Handles all music theory calculations (scale degrees, functional harmony, voice leading)
- **Key methods**:
  - `playChord(chordName)` - Synchronous audio playback with iOS compatibility
  - `setKey(key, mode)` - Updates musical context and triggers suggestions
  - `setOctave(offset)` - Shifts chord voicing by octaves (-2 to +2)
  - Events: `'chord-played'`, `'suggestions-updated'`, `'key-changed'`

**Music Theory Constants** (`src/data/musicTheoryConstants.ts`)
- Immutable definitions for chord intervals, scales, and functional progressions
- Borrowed chord mappings for modal interchange
- Note frequency tables for equal temperament tuning
- Exported types: `SuggestionInfo`, chord qualities, scale types

**Key Architectural Decisions**:
1. **Safari/iOS Audio Compatibility**: AudioContext creation must happen synchronously within user gesture handler - never use async/await before creating context
2. **Event-Driven Updates**: HarmonyEngine emits events rather than returning values to decouple audio/theory from UI
3. **Performance Optimization**: LRU caching for suggestions, common tones, and chord tones to minimize recalculation
4. **Chromatic Rotation**: Display order rotates so selected key's I chord always appears first (implemented in `chromaticMapping` useMemo)

### User Interface Features
- **3-Mode Display System**: "Some" (8-10 roots, basic chords), "More" (9-11 roots, + extended), "All" (12 chromatic roots)
- **Uniform Visual Design**: All chords render with equal opacity - no dimming/hierarchy system
- **Chord Suggestions**: Color-coded by type when enabled - red (functional), blue (voice-leading), yellow (chromatic), purple (modal)
- **Octave Control**: +/- buttons to shift playback by 2 octaves in either direction
- **Music Notation**: VexFlow integration displays staff notation on hover
- **Chord History**: Scrolling sidebar showing last 10 chords with fade effects

### Build Configuration
- **Vite Config**:
  - Base path `/chords/` for deployment to yenzer.net/chords/
  - Manual chunks for VexFlow and React vendor libraries
  - Chunk size warning limit increased to 1200kb for music notation library
  - Source maps disabled for production
- **TypeScript**: Reference-based tsconfig setup (app + node) for optimal type checking
- **TailwindCSS**: Version 4.x with standard configuration

## Technology Stack

- React 19.1.1 with TypeScript 5.8.3
- Vite 7.1.2 for build tooling
- TailwindCSS 4.1.13 for styling
- VexFlow 5.0.0 for music notation rendering
- ESLint 9.33.0 with TypeScript support
- Web Audio API for sound synthesis

## Important Implementation Notes

### Safari/iOS Audio Compatibility
The most critical aspect of this codebase is Safari/iOS audio compatibility:

1. **Synchronous AudioContext Creation**: AudioContext MUST be created synchronously within a user gesture handler (touch/click). Never use `async/await` before creating the context.

2. **User Gesture Requirement**: First audio playback requires explicit user interaction. The app handles this in `playChord()` method.

3. **Context Lifecycle**: HarmonyEngine manages context recreation and state handling. Don't manually create additional AudioContext instances.

4. **Event Handlers**: Use `touchend` (not `touchstart`) for iOS compatibility. See `setupUnlockListeners()` in HarmonyEngine.

### Performance Considerations

1. **LRU Caching**: HarmonyEngine uses LRU caches for:
   - Suggestion calculations (50 entries)
   - Common tone analysis (200 entries)
   - Chord tone lookups (100 entries)

2. **React Memoization**: App.tsx heavily uses `useMemo` and `useCallback` for:
   - `chromaticMapping` - recalculates only on key/mode change
   - `groupedChordRows` - expensive chord grouping calculation
   - `visibleRoots` - filtered display based on mode

3. **Component Optimization**: `ChordButton` is wrapped in `React.memo` to prevent unnecessary re-renders of 100+ buttons.

### Music Theory Implementation

1. **Chromatic Rotation**: The I chord always appears at top by rotating the semitone array based on selected key index (App.tsx:1382-1390).

2. **Suggestion Algorithm**: Analyzes last chord in history against all possible next chords, scoring by:
   - Functional harmony (V→I, ii→V, etc.) - highest priority
   - Voice leading (common tones, stepwise motion)
   - Chromatic approaches (semitone movement)
   - Modal interchange (borrowed chords)

3. **Uniform Styling**: All chords use the same base styling (`bg-gray-700 hover:bg-gray-600`). Visual differentiation only appears when chord suggestions are enabled, using color-coded styling based on suggestion type. The helper function `getChordButtonClass()` in App.tsx handles this logic.

### Code Modification Guidelines

**When modifying audio playback:**
- Test on iOS Safari - it has stricter audio policies than desktop
- Never introduce async operations before AudioContext creation
- Maintain synchronous execution path from user gesture to audio.play()

**When modifying chord suggestions:**
- Check `musicTheoryConstants.ts` for pre-computed values before adding calculations
- Consider cache invalidation if changing key/mode behavior
- Test performance with "All" mode (120+ buttons rendered)

**When adding UI features:**
- Follow event-driven pattern - emit from HarmonyEngine, handle in App.tsx
- Use memoization for expensive calculations
- Test mobile layout - sidebar is fixed width, main content is responsive