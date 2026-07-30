import React, { useState, useEffect } from 'react';
import type { SuggestionInfo } from '../data/musicTheoryConstants';

// Stub for debugging component - not actively used in app
interface ChordRelationship {
  tension?: number;
  suggestions?: Record<string, SuggestionInfo>;
}
const HARMONIC_RELATIONSHIPS: Record<string, Record<string, ChordRelationship>> = {};

interface DebugStats {
  totalKeys: number;
  totalChords: number;
  averageSuggestions: number;
  chordsWithNoSuggestions: string[];
}

const HarmonyDebugger: React.FC = () => {
  const [stats, setStats] = useState<DebugStats | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>('C-major');
  const [selectedChord, setSelectedChord] = useState<string | null>(null);

  useEffect(() => {
    // Calculate debug statistics
    const keys = Object.keys(HARMONIC_RELATIONSHIPS);
    let totalChords = 0;
    let totalSuggestions = 0;
    const chordsWithNoSuggestions: string[] = [];

    keys.forEach(key => {
      const chords = Object.keys(HARMONIC_RELATIONSHIPS[key]);
      totalChords += chords.length;

      chords.forEach(chord => {
        const suggestions = HARMONIC_RELATIONSHIPS[key][chord]?.suggestions || {};
        const suggestionCount = Object.keys(suggestions).length;
        totalSuggestions += suggestionCount;

        if (suggestionCount === 0) {
          chordsWithNoSuggestions.push(`${key}:${chord}`);
        }
      });
    });

    setStats({
      totalKeys: keys.length,
      totalChords,
      averageSuggestions: totalSuggestions / totalChords,
      chordsWithNoSuggestions
    });
  }, []);

  const getChordSuggestionCount = (key: string, chord: string): number => {
    return Object.keys(HARMONIC_RELATIONSHIPS[key]?.[chord]?.suggestions || {}).length;
  };

  const getChordData = (key: string, chord: string) => {
    return HARMONIC_RELATIONSHIPS[key]?.[chord];
  };

  if (!stats) {
    return <div className="p-4 bg-gray-800 text-white">Loading debug data...</div>;
  }

  return (
    <div className="fixed bottom-4 right-4 w-96 max-h-96 bg-gray-900 text-white p-4 rounded-lg shadow-lg overflow-auto z-50">
      <h3 className="text-lg font-bold mb-2">🔍 Harmony Debugger</h3>

      {/* Overall Stats */}
      <div className="mb-4 text-sm">
        <div>📊 <strong>Total Keys:</strong> {stats.totalKeys}</div>
        <div>🎵 <strong>Total Chords:</strong> {stats.totalChords}</div>
        <div>💡 <strong>Avg Suggestions:</strong> {stats.averageSuggestions.toFixed(1)}</div>
        <div className={`${stats.chordsWithNoSuggestions.length === 0 ? 'text-green-400' : 'text-red-400'}`}>
          ⚠️ <strong>Empty Suggestions:</strong> {stats.chordsWithNoSuggestions.length}
        </div>
      </div>

      {/* Key Selector */}
      <div className="mb-3">
        <label className="block text-xs mb-1">Select Key:</label>
        <select
          value={selectedKey}
          onChange={(e) => setSelectedKey(e.target.value)}
          className="w-full bg-gray-800 text-white p-1 rounded text-sm"
        >
          {Object.keys(HARMONIC_RELATIONSHIPS).map(key => (
            <option key={key} value={key}>{key}</option>
          ))}
        </select>
      </div>

      {/* Chord Grid */}
      <div className="mb-3">
        <div className="text-xs mb-2">Chords in {selectedKey}:</div>
        <div className="grid grid-cols-4 gap-1 text-xs">
          {Object.keys(HARMONIC_RELATIONSHIPS[selectedKey] || {}).map(chord => {
            const suggestionCount = getChordSuggestionCount(selectedKey, chord);
            return (
              <button
                key={chord}
                onClick={() => setSelectedChord(chord)}
                className={`p-1 rounded text-xs ${
                  selectedChord === chord
                    ? 'bg-blue-600'
                    : suggestionCount === 0
                    ? 'bg-red-600'
                    : suggestionCount < 3
                    ? 'bg-yellow-600'
                    : 'bg-green-600'
                }`}
              >
                {chord}
                <span className="ml-1 text-xs opacity-75">({suggestionCount})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Chord Details */}
      {selectedChord && (
        <div className="text-xs">
          <div className="font-bold mb-1">🎯 {selectedChord} Details:</div>
          {(() => {
            const chordData = getChordData(selectedKey, selectedChord);
            if (!chordData) {
              return <div className="text-red-400">No data found!</div>;
            }

            const suggestions = chordData.suggestions || {};
            const suggestionEntries = Object.entries(suggestions);

            return (
              <div>
                <div className="mb-1">
                  <strong>Tension:</strong> {chordData.tension}
                </div>
                <div className="mb-1">
                  <strong>Suggestions ({suggestionEntries.length}):</strong>
                </div>
                {suggestionEntries.length === 0 ? (
                  <div className="text-red-400">No suggestions!</div>
                ) : (
                  <div className="space-y-1">
                    {suggestionEntries.map(([targetChord, info]) => {
                      const suggestion = info as SuggestionInfo;
                      return (
                      <div key={targetChord} className="flex justify-between">
                        <span>{targetChord}</span>
                        <span className={`px-1 rounded text-xs ${
                          suggestion.priority === 'primary' ? 'bg-blue-500' :
                          suggestion.priority === 'secondary' ? 'bg-green-500' : 'bg-yellow-500'
                        }`}>
                          {suggestion.type} ({suggestion.score})
                        </span>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Problem Summary */}
      {stats.chordsWithNoSuggestions.length > 0 && (
        <div className="mt-3 text-xs">
          <div className="text-red-400 font-bold">❌ Chords with no suggestions:</div>
          <div className="max-h-20 overflow-auto">
            {stats.chordsWithNoSuggestions.slice(0, 10).map(chord => (
              <div key={chord} className="text-red-300">{chord}</div>
            ))}
            {stats.chordsWithNoSuggestions.length > 10 && (
              <div className="text-red-300">...and {stats.chordsWithNoSuggestions.length - 10} more</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default HarmonyDebugger;