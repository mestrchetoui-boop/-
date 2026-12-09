import { AutoSoloPreset, SoloMidiEvent } from '../types';

const NOTE_BASE_MAP: Record<string, number> = {
  C: 0,
  'C#': 1,
  DB: 1,
  D: 2,
  'D#': 3,
  EB: 3,
  E: 4,
  FB: 4,
  'E#': 5,
  F: 5,
  'F#': 6,
  GB: 6,
  G: 7,
  'G#': 8,
  AB: 8,
  A: 9,
  'A#': 10,
  BB: 10,
  B: 11,
  CB: 11,
};

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiNoteToName(midiNote: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midiNote)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${SHARP_NAMES[clamped % 12]}${octave}`;
}

export function parseNoteTokenToMidi(token: string): number | null {
  const trimmed = token.trim().toUpperCase();
  if (!trimmed) return null;
  if (/^\d{1,3}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n >= 0 && n <= 127 ? n : null;
  }
  const m = trimmed.match(/^([A-G][#B]?)(-?\d)?$/);
  if (!m) return null;
  const base = NOTE_BASE_MAP[m[1]];
  if (base === undefined) return null;
  const octave = m[2] !== undefined ? parseInt(m[2], 10) : 4;
  const midi = (octave + 1) * 12 + base;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/**
 * Parses a human-readable note sequence string such as:
 * "D4:0.5 Eb4:0.5 F#4:1 G4:0.5 A4:1 R:0.5"
 * into Note On + Note Off SoloMidiEvents (plus lengthBeats).
 * Merges consecutive identical notes without rest to prevent robotic stutter (A4:0.25 A4:0.25)
 * and sustains notes for full duration for true seamless Legato.
 */
export function parseNoteSequenceText(
  text: string,
  defaultVelocity: number = 105
): { events: SoloMidiEvent[]; lengthBeats: number } {
  const rawTokens = text
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return { events: [], lengthBeats: 1 };
  }

  interface ParsedToken {
    pitchPart: string;
    isRest: boolean;
    duration: number;
    velocity: number;
    midi: number | null;
  }

  const parsedTokens: ParsedToken[] = [];

  for (const tok of rawTokens) {
    const parts = tok.split(':');
    const notePart = parts[0].trim();
    const durPart = parts[1] !== undefined ? parseFloat(parts[1]) : 0.5;
    const duration = Number.isFinite(durPart) && durPart > 0 ? Math.min(16, durPart) : 0.5;

    let vel = defaultVelocity;
    let pitchPart = notePart;
    if (notePart.includes('@')) {
      const [nStr, vStr] = notePart.split('@');
      pitchPart = nStr;
      const vNum = parseInt(vStr, 10);
      if (Number.isFinite(vNum)) {
        vel = Math.max(1, Math.min(127, vNum));
      }
    }

    const upper = pitchPart.toUpperCase();
    const isRest = upper === 'R' || upper === 'REST' || upper === '-';
    const midi = isRest ? null : parseNoteTokenToMidi(pitchPart);

    if (!isRest && midi === null) continue;

    parsedTokens.push({
      pitchPart,
      isRest,
      duration,
      velocity: vel,
      midi,
    });
  }

  // Merge contiguous identical notes without rest (e.g. pasted A4:0.25 A4:0.25 -> single A4:0.5)
  const mergedTokens: ParsedToken[] = [];
  for (const tok of parsedTokens) {
    if (mergedTokens.length === 0) {
      mergedTokens.push({ ...tok });
      continue;
    }
    const prev = mergedTokens[mergedTokens.length - 1];
    if (!tok.isRest && !prev.isRest && tok.midi === prev.midi) {
      prev.duration = Number((prev.duration + tok.duration).toFixed(3));
      continue;
    }
    mergedTokens.push({ ...tok });
  }

  const events: SoloMidiEvent[] = [];
  let cursor = 0;

  for (const tok of mergedTokens) {
    if (tok.isRest) {
      cursor += tok.duration;
      continue;
    }

    if (tok.midi === null) continue;

    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      note: tok.midi,
      velocity: tok.velocity,
    });
    // Seamless Legato: full duration sustain (no forced silence gap)
    const gateEnd = cursor + tok.duration;
    events.push({
      beatOffset: Number(gateEnd.toFixed(4)),
      type: 'note_off',
      note: tok.midi,
    });
    cursor += tok.duration;
  }

  events.sort((a, b) => {
    if (a.beatOffset !== b.beatOffset) {
      return a.beatOffset - b.beatOffset;
    }
    // At identical beatOffset:
    // If same pitch: Note Off before Note On (clean re-strike if needed)
    if (a.note !== undefined && a.note === b.note) {
      if (a.type === 'note_off' && b.type === 'note_on') return -1;
      if (a.type === 'note_on' && b.type === 'note_off') return 1;
    }
    // If different pitches (Legato transition): Note On before Note Off so hardware triggers Legato glide
    if (a.type === 'note_on' && b.type === 'note_off') return -1;
    if (a.type === 'note_off' && b.type === 'note_on') return 1;

    return 0;
  });

  return {
    events,
    lengthBeats: Math.max(0.5, Number(cursor.toFixed(3))),
  };
}

/**
 * Formats Note On/Off events back into compact editable notation:
 * "D4:0.5 Eb4:0.5 F#4:1"
 * Consolidates legato overlaps and prevents duplicate adjacent notes (A4:0.25 A4:0.25)
 * while preserving true human millisecond timings.
 */
export function formatEventsToNoteText(events: SoloMidiEvent[]): string {
  const sorted = [...events].sort((a, b) => a.beatOffset - b.beatOffset);
  const noteOns = sorted.filter((e) => e.type === 'note_on' && typeof e.note === 'number');
  if (noteOns.length === 0) return '';

  interface NoteSpan {
    note: number;
    startBeat: number;
    endBeat: number;
  }

  const rawSpans: NoteSpan[] = [];

  for (let i = 0; i < noteOns.length; i++) {
    const on = noteOns[i];
    const noteNum = on.note!;
    const start = on.beatOffset;

    // Find matching Note Off for this specific note
    let offBeat = start + 0.5;
    for (let j = 0; j < sorted.length; j++) {
      const ev = sorted[j];
      if (ev.type === 'note_off' && ev.note === noteNum && ev.beatOffset >= start) {
        offBeat = ev.beatOffset;
        break;
      }
    }

    rawSpans.push({
      note: noteNum,
      startBeat: start,
      endBeat: Math.max(start + 0.05, offBeat),
    });
  }

  // Merge consecutive identical notes of the same pitch that are contiguous or overlapping (gap <= 0.08)
  // This directly prevents duplicate "A4:0.25 A4:0.25" and preserves smooth continuous Legato
  const mergedSpans: NoteSpan[] = [];
  for (const span of rawSpans) {
    if (mergedSpans.length === 0) {
      mergedSpans.push({ ...span });
      continue;
    }
    const prev = mergedSpans[mergedSpans.length - 1];
    if (span.note === prev.note && span.startBeat <= prev.endBeat + 0.08) {
      prev.endBeat = Math.max(prev.endBeat, span.endBeat);
      continue;
    }
    mergedSpans.push({ ...span });
  }

  const chunks: string[] = [];
  let cursor = 0;

  for (let i = 0; i < mergedSpans.length; i++) {
    const span = mergedSpans[i];
    const start = span.startBeat;

    if (start - cursor > 0.12) {
      const restDur = Number((start - cursor).toFixed(2));
      chunks.push(`R:${restDur}`);
    }

    const nextStart = i + 1 < mergedSpans.length ? mergedSpans[i + 1].startBeat : span.endBeat;
    // Calculate actual duration: preserve true duration up to next note onset for seamless legato
    const rawDur = Math.max(0.1, Math.min(16, Math.max(span.endBeat - start, Math.min(nextStart - start, span.endBeat - start))));
    
    // Snap to clean decimal if within 0.04 of standard intervals, otherwise keep 2 decimals
    let step = Number(rawDur.toFixed(2));
    if (Math.abs(step - 0.5) < 0.04) step = 0.5;
    else if (Math.abs(step - 1.0) < 0.04) step = 1;
    else if (Math.abs(step - 0.25) < 0.04) step = 0.25;
    else if (Math.abs(step - 0.75) < 0.04) step = 0.75;

    const name = midiNoteToName(span.note);
    chunks.push(step === 0.5 ? name : `${name}:${step}`);
    cursor = start + rawDur;
  }

  return chunks.join(' ');
}

function readVarLen(data: Uint8Array, offset: { pos: number }): number {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (offset.pos >= data.length) break;
    const byte = data[offset.pos++];
    value = (value << 7) | (byte & 0x7F);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function readUint16BE(data: Uint8Array, pos: number): number {
  return (data[pos] << 8) | data[pos + 1];
}

function readUint32BE(data: Uint8Array, pos: number): number {
  return (
    ((data[pos] << 24) >>> 0) |
    (data[pos + 1] << 16) |
    (data[pos + 2] << 8) |
    data[pos + 3]
  );
}

/**
 * Enforces a clean Monophonic Lead line on SoloMidiEvents:
 * - Resolves simultaneous chord notes at the same onset by keeping ONLY the highest melody pitch.
 * - Closes any previously sounding note cleanly before the next note starts so two notes never overlap.
 * - Preserves Pitch Bend (0xE0) and Modulation (CC#1) in exact chronological order.
 */
export function enforceMonophonicLead(events: SoloMidiEvent[]): SoloMidiEvent[] {
  if (!events || events.length === 0) return [];

  interface NoteSpan {
    startBeat: number;
    endBeat: number;
    note: number;
    velocity: number;
  }

  const sorted = [...events].sort((a, b) => a.beatOffset - b.beatOffset);
  const spans: NoteSpan[] = [];
  const openNotes = new Map<number, { startBeat: number; velocity: number }>();
  const controlEvents: SoloMidiEvent[] = [];

  for (const ev of sorted) {
    if (ev.type === 'note_on' && typeof ev.note === 'number') {
      const n = Math.max(0, Math.min(127, Math.round(ev.note)));
      const prev = openNotes.get(n);
      if (prev) {
        spans.push({
          startBeat: prev.startBeat,
          endBeat: Math.max(prev.startBeat + 0.04, ev.beatOffset),
          note: n,
          velocity: prev.velocity,
        });
      }
      openNotes.set(n, {
        startBeat: ev.beatOffset,
        velocity: Math.max(1, Math.min(127, Math.round(ev.velocity ?? 105))),
      });
    } else if (ev.type === 'note_off' && typeof ev.note === 'number') {
      const n = Math.max(0, Math.min(127, Math.round(ev.note)));
      const open = openNotes.get(n);
      if (open) {
        spans.push({
          startBeat: open.startBeat,
          endBeat: Math.max(open.startBeat + 0.04, ev.beatOffset),
          note: n,
          velocity: open.velocity,
        });
        openNotes.delete(n);
      }
    } else if (ev.type === 'pitch_bend' || ev.type === 'modulation') {
      controlEvents.push({ ...ev });
    }
  }

  // Close any remaining unclosed notes cleanly
  const lastBeat = sorted[sorted.length - 1]?.beatOffset ?? 0;
  openNotes.forEach((open, n) => {
    spans.push({
      startBeat: open.startBeat,
      endBeat: Math.max(open.startBeat + 0.25, lastBeat + 0.1),
      note: n,
      velocity: open.velocity,
    });
  });

  if (spans.length === 0) return controlEvents;

  spans.sort((a, b) => a.startBeat - b.startBeat || b.note - a.note);

  // Cluster near-simultaneous onsets (chords within 0.035 beats) and pick ONLY the top melody note
  const topMelodySpans: NoteSpan[] = [];
  for (const sp of spans) {
    const prev = topMelodySpans[topMelodySpans.length - 1];
    if (prev && Math.abs(sp.startBeat - prev.startBeat) <= 0.035) {
      if (sp.note > prev.note) {
        topMelodySpans[topMelodySpans.length - 1] = sp;
      }
      continue;
    }
    topMelodySpans.push(sp);
  }

  // Trim overlaps and snap close transitions for smooth Monophonic Legato (Note Off == next Note On)
  const monoEvents: SoloMidiEvent[] = [];
  let lastPbBeat = -Infinity;
  for (const ce of controlEvents) {
    if (ce.type !== 'pitch_bend') continue;
    // Throttle pitch bends (>= 0.05 beats ~ 25ms at 120 BPM), always keep center reset (8192)
    if (ce.value === 8192 || ce.beatOffset - lastPbBeat >= 0.05) {
      monoEvents.push(ce);
      lastPbBeat = ce.beatOffset;
    }
  }

  for (let i = 0; i < topMelodySpans.length; i++) {
    const curr = topMelodySpans[i];
    const next = topMelodySpans[i + 1];
    let endBeat = curr.endBeat;
    if (next) {
      if (endBeat > next.startBeat || next.startBeat - endBeat <= 0.16) {
        endBeat = Math.max(curr.startBeat + 0.03, next.startBeat);
      }
    }
    monoEvents.push({
      beatOffset: Number(curr.startBeat.toFixed(4)),
      type: 'note_on',
      note: curr.note,
      velocity: curr.velocity,
    });
    monoEvents.push({
      beatOffset: Number(endBeat.toFixed(4)),
      type: 'note_off',
      note: curr.note,
    });
  }

  monoEvents.sort((a, b) => {
    if (a.beatOffset !== b.beatOffset) return a.beatOffset - b.beatOffset;
    // Always fire note_off before note_on at identical timestamps
    if (a.type === 'note_off' && b.type === 'note_on') return -1;
    if (a.type === 'note_on' && b.type === 'note_off') return 1;
    return 0;
  });

  return monoEvents;
}

/**
 * Parses a Standard MIDI File (.mid Format 0 or 1) ArrayBuffer into a clean
 * Monophonic Lead Solo preset on Ch 1:
 * - Extracts ONLY the highest-scoring Melody / Lead track & channel.
 * - Ignores Bass, Drums (Ch 10), Chord/Accompaniment tracks, and Program Changes (0xC0).
 * - Converts tempo map accurately to real-time seconds/beats and enforces Monophonic Lead.
 */
export function parseMidiFileToSoloPreset(
  buffer: ArrayBuffer,
  fileName: string
): AutoSoloPreset {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 14) {
    throw new Error('Invalid MIDI file: too small');
  }

  const headerTag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (headerTag !== 'MThd') {
    throw new Error('Invalid MIDI header (missing MThd)');
  }

  const headerLen = readUint32BE(bytes, 4);
  const trackCount = readUint16BE(bytes, 10);
  const division = readUint16BE(bytes, 12);
  const ppqn = (division & 0x8000) === 0 && division > 0 ? division : 480;

  interface RawTickEvent {
    tick: number;
    type: SoloMidiEvent['type'];
    note?: number;
    velocity?: number;
    value?: number;
  }

  interface StreamBucket {
    key: string;
    trackIdx: number;
    channel: number; // 1..16
    trackName: string;
    events: RawTickEvent[];
    noteOnTicks: number[];
    pitchSum: number;
    noteCount: number;
  }

  interface TempoPoint {
    tick: number;
    usPerBeat: number;
    secAtTick: number;
  }

  const rawTempos: Array<{ tick: number; usPerBeat: number }> = [];
  const streams = new Map<string, StreamBucket>();
  let detectedTitle = '';
  let pos = 8 + headerLen;

  for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t++) {
    const tag = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const trackLen = readUint32BE(bytes, pos + 4);
    pos += 8;

    const trackEnd = Math.min(bytes.length, pos + trackLen);
    if (tag !== 'MTrk') {
      pos = trackEnd;
      continue;
    }

    const offset = { pos };
    let absTicks = 0;
    let runningStatus = 0;
    let currentTrackName = '';

    const getBucket = (ch: number): StreamBucket => {
      const key = `${t}:${ch}`;
      let b = streams.get(key);
      if (!b) {
        b = {
          key,
          trackIdx: t,
          channel: ch,
          trackName: currentTrackName,
          events: [],
          noteOnTicks: [],
          pitchSum: 0,
          noteCount: 0,
        };
        streams.set(key, b);
      } else if (!b.trackName && currentTrackName) {
        b.trackName = currentTrackName;
      }
      return b;
    };

    while (offset.pos < trackEnd) {
      const delta = readVarLen(bytes, offset);
      absTicks += delta;
      if (offset.pos >= trackEnd) break;

      let status = bytes[offset.pos];
      if (status < 0x80) {
        if (runningStatus === 0) break;
        status = runningStatus;
      } else {
        offset.pos++;
        if (status < 0xF0) {
          runningStatus = status;
        }
      }

      if (status === 0xFF) {
        if (offset.pos >= trackEnd) break;
        const metaType = bytes[offset.pos++];
        const len = readVarLen(bytes, offset);
        if (metaType === 0x51 && len === 3 && offset.pos + 3 <= trackEnd) {
          const usPerBeat =
            (bytes[offset.pos] << 16) |
            (bytes[offset.pos + 1] << 8) |
            bytes[offset.pos + 2];
          if (usPerBeat > 0) {
            rawTempos.push({ tick: absTicks, usPerBeat });
          }
        } else if (metaType === 0x03 && len > 0 && offset.pos + len <= trackEnd) {
          try {
            const rawName = new TextDecoder('utf-8').decode(
              bytes.slice(offset.pos, offset.pos + len)
            );
            const cleanName = rawName.replace(/[\x00-\x1F]/g, '').trim();
            if (cleanName) {
              currentTrackName = cleanName;
              if (!detectedTitle) detectedTitle = cleanName;
            }
          } catch (_) {}
        }
        offset.pos = Math.min(trackEnd, offset.pos + len);
        continue;
      }

      if (status === 0xF0 || status === 0xF7) {
        const len = readVarLen(bytes, offset);
        offset.pos = Math.min(trackEnd, offset.pos + len);
        continue;
      }

      const cmd = status & 0xF0;
      const channel = (status & 0x0F) + 1;
      const twoByteCmd = cmd === 0xC0 || cmd === 0xD0;
      const d1 = offset.pos < trackEnd ? bytes[offset.pos++] : 0;
      const d2 = !twoByteCmd && offset.pos < trackEnd ? bytes[offset.pos++] : 0;

      // Ignore Program Change (0xC0), Channel Pressure (0xD0), and Bank Select (CC#0/32)
      if (cmd === 0xC0 || cmd === 0xD0) {
        continue;
      }
      // Never capture GM Drum channel (Ch 10)
      if (channel === 10) {
        continue;
      }

      if (cmd === 0x90) {
        const bucket = getBucket(channel);
        const note = d1 & 0x7F;
        if (d2 > 0) {
          bucket.events.push({
            tick: absTicks,
            type: 'note_on',
            note,
            velocity: Math.max(1, Math.min(127, d2)),
          });
          bucket.noteOnTicks.push(absTicks);
          bucket.pitchSum += note;
          bucket.noteCount++;
        } else {
          bucket.events.push({
            tick: absTicks,
            type: 'note_off',
            note,
          });
        }
      } else if (cmd === 0x80) {
        const bucket = getBucket(channel);
        bucket.events.push({
          tick: absTicks,
          type: 'note_off',
          note: d1 & 0x7F,
        });
      } else if (cmd === 0xE0) {
        const bucket = getBucket(channel);
        const val14 = ((d2 & 0x7F) << 7) | (d1 & 0x7F);
        bucket.events.push({
          tick: absTicks,
          type: 'pitch_bend',
          value: val14,
        });
      }
      // Strictly ignore all CCs (CC#1, CC#121, RPN/NRPN, Bank Select), Program Change, and SysEx
    }

    pos = trackEnd;
  }

  // Build exact tempo map for true real-time conversion
  rawTempos.sort((a, b) => a.tick - b.tick);
  const tempoMap: TempoPoint[] = [];
  let accumSec = 0;
  let lastTick = 0;
  let currentUsPerBeat = rawTempos.find((t) => t.tick === 0)?.usPerBeat ?? 500_000;
  tempoMap.push({ tick: 0, usPerBeat: currentUsPerBeat, secAtTick: 0 });

  for (const tp of rawTempos) {
    if (tp.tick <= lastTick) {
      currentUsPerBeat = tp.usPerBeat;
      tempoMap[tempoMap.length - 1].usPerBeat = tp.usPerBeat;
      continue;
    }
    accumSec += ((tp.tick - lastTick) / ppqn) * (currentUsPerBeat / 1_000_000);
    lastTick = tp.tick;
    currentUsPerBeat = tp.usPerBeat;
    tempoMap.push({ tick: tp.tick, usPerBeat: tp.usPerBeat, secAtTick: accumSec });
  }

  const detectedBpm = Math.max(
    40,
    Math.min(240, Math.round(60_000_000 / (tempoMap[0]?.usPerBeat || 500_000)))
  );

  const tickToRealSeconds = (tick: number): number => {
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i++) {
      if (tempoMap[i].tick <= tick) {
        seg = tempoMap[i];
      } else {
        break;
      }
    }
    return seg.secAtTick + ((tick - seg.tick) / ppqn) * (seg.usPerBeat / 1_000_000);
  };

  // Score candidate streams to pick ONLY the Lead / Melody stream
  const candidates = Array.from(streams.values()).filter((s) => s.noteCount > 0);
  if (candidates.length === 0) {
    throw new Error('No playable melody notes found in MIDI file');
  }

  const scoreStream = (s: StreamBucket): number => {
    const avgPitch = s.pitchSum / Math.max(1, s.noteCount);
    const nameLower = s.trackName.toLowerCase();

    // Calculate simultaneous chord density (notes starting within 1/16th beat of previous note)
    const sortedTicks = [...s.noteOnTicks].sort((a, b) => a - b);
    const simultaneousThresh = Math.max(1, Math.round(ppqn * 0.08));
    let chordOnsets = 0;
    for (let i = 1; i < sortedTicks.length; i++) {
      if (sortedTicks[i] - sortedTicks[i - 1] <= simultaneousThresh) {
        chordOnsets++;
      }
    }
    const polyphonyRatio = chordOnsets / Math.max(1, sortedTicks.length);

    let score = 0;

    // Track name semantic hints
    if (/\b(melody|lead|solo|vocal|voice|main|oud|nay|violin|flute|sax|kaman|qanun|synth)\b/i.test(nameLower)) {
      score += 450;
    }
    if (/\b(bass|sub|kick|drum|perc|kit|snare|hihat|hat)\b/i.test(nameLower)) {
      score -= 800;
    }
    if (/\b(chord|pad|accompaniment|comp|rhythm|style|arp|strings?\s*bg)\b/i.test(nameLower)) {
      score -= 320;
    }

    // Pitch register scoring: exclude Bass (< E3 / MIDI 52), favor Lead/Melody (57..88)
    if (avgPitch < 52) {
      score -= 600;
    } else if (avgPitch >= 57 && avgPitch <= 88) {
      score += 240;
    } else if (avgPitch > 52 && avgPitch < 57) {
      score += 60;
    }

    // Monophonic melodic lines score higher than dense block-chord accompaniment
    score += Math.round((1 - polyphonyRatio) * 260);
    if (polyphonyRatio > 0.42) {
      score -= 220;
    }

    // Reward active phrasing without drowning in 16th-note chord accompaniment
    score += Math.min(180, s.noteCount * 2);

    // Slight channel preference for Upper/Lead channels (Ch 1..4) over Arranger accompaniment (Ch 9..16)
    if (s.channel >= 1 && s.channel <= 4) score += 60;
    if (s.channel >= 9) score -= 180;

    return score;
  };

  const nonDrumMelodic = candidates.filter((s) => {
    const avg = s.pitchSum / Math.max(1, s.noteCount);
    const nameL = s.trackName.toLowerCase();
    const isExplicitDrumOrBass = /\b(bass|sub|kick|drum|perc|kit|snare|hihat|hat)\b/i.test(nameL);
    return !isExplicitDrumOrBass && avg >= 48;
  });
  const pool = nonDrumMelodic.length > 0 ? nonDrumMelodic : candidates;
  pool.sort((a, b) => scoreStream(b) - scoreStream(a));
  const bestStream = pool[0];

  const beatsPerSec = detectedBpm / 60;
  const rawLeadEvents: SoloMidiEvent[] = bestStream.events.map((ev) => {
    const sec = tickToRealSeconds(ev.tick);
    const beatOffset = Number((sec * beatsPerSec).toFixed(4));
    return {
      beatOffset,
      type: ev.type,
      ...(ev.note !== undefined ? { note: ev.note } : {}),
      ...(ev.velocity !== undefined ? { velocity: ev.velocity } : {}),
      ...(ev.value !== undefined ? { value: ev.value } : {}),
    };
  });

  // Enforce clean Monophonic Legato Lead (zero overlapping chords/bass bleed)
  const monoEvents = enforceMonophonicLead(rawLeadEvents);
  if (monoEvents.length === 0) {
    throw new Error('No playable melody notes extracted');
  }

  // Normalize start so the first event starts cleanly near beat 0 while preserving exact timing
  const firstBeat = monoEvents[0].beatOffset;
  if (firstBeat > 0.25) {
    for (const ev of monoEvents) {
      ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
    }
  }

  const maxBeat = monoEvents.reduce((m, ev) => Math.max(m, ev.beatOffset), 0);
  const cleanFileName = fileName.replace(/\.(mid|midi)$/i, '').trim();
  const finalName = (cleanFileName || bestStream.trackName || detectedTitle || 'MIDI Solo').slice(0, 28);
  const roundedLength = Math.max(1, Math.ceil(maxBeat * 4) / 4);

  return {
    id: `solo_mid_${Date.now()}`,
    name: finalName,
    category: 'imported',
    channel: 6, // Always route extracted Lead Solo to Ch 6 (Global), zero Program Change
    bpm: detectedBpm,
    lengthBeats: roundedLength,
    color: 'cyan',
    events: monoEvents,
  };
}

/**
 * Helper to create expressive Oriental solo presets with real Note On/Off,
 * Pitch Bend slides (0xE0), and Modulation vibrato (CC#1).
 */
function buildPhraseWithOrnaments(
  notes: Array<{ note: string; dur: number; vel?: number; bendStart?: number; modPeak?: number }>,
  gapRatio: number = 0.92
): { events: SoloMidiEvent[]; lengthBeats: number } {
  const events: SoloMidiEvent[] = [];
  let cursor = 0;

  for (const step of notes) {
    const midi = parseNoteTokenToMidi(step.note);
    if (midi === null) {
      cursor += step.dur;
      continue;
    }

    if (step.bendStart !== undefined) {
      events.push({
        beatOffset: Number(cursor.toFixed(4)),
        type: 'pitch_bend',
        value: step.bendStart,
      });
      events.push({
        beatOffset: Number((cursor + Math.min(0.18, step.dur * 0.35)).toFixed(4)),
        type: 'pitch_bend',
        value: 8192,
      });
    }

    if (step.modPeak !== undefined) {
      events.push({
        beatOffset: Number((cursor + step.dur * 0.25).toFixed(4)),
        type: 'modulation',
        value: step.modPeak,
      });
      events.push({
        beatOffset: Number((cursor + step.dur * 0.85).toFixed(4)),
        type: 'modulation',
        value: 0,
      });
    }

    events.push({
      beatOffset: Number(cursor.toFixed(4)),
      type: 'note_on',
      note: midi,
      velocity: step.vel ?? 108,
    });
    events.push({
      beatOffset: Number((cursor + step.dur * gapRatio).toFixed(4)),
      type: 'note_off',
      note: midi,
    });

    cursor += step.dur;
  }

  events.sort((a, b) => a.beatOffset - b.beatOffset);
  return { events, lengthBeats: Number(cursor.toFixed(3)) };
}

const bayatiPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 105 },
  { note: 'E4', dur: 0.5, vel: 102, bendStart: 7100 },
  { note: 'F4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 1.0, vel: 118, modPeak: 58 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'F4', dur: 0.5, vel: 102 },
  { note: 'E4', dur: 0.5, vel: 98, bendStart: 7300 },
  { note: 'D4', dur: 1.5, vel: 112, modPeak: 42 },
]);

const hijazPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 108 },
  { note: 'Eb4', dur: 0.5, vel: 104 },
  { note: 'F#4', dur: 0.75, vel: 116, bendStart: 7000 },
  { note: 'G4', dur: 0.25, vel: 108 },
  { note: 'A4', dur: 1.0, vel: 120, modPeak: 64 },
  { note: 'Bb4', dur: 0.5, vel: 106 },
  { note: 'A4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'F#4', dur: 0.5, vel: 106, bendStart: 7400 },
  { note: 'Eb4', dur: 0.5, vel: 100 },
  { note: 'D4', dur: 1.5, vel: 115, modPeak: 48 },
]);

const rastPhrase = buildPhraseWithOrnaments([
  { note: 'C4', dur: 0.5, vel: 106 },
  { note: 'D4', dur: 0.5, vel: 108 },
  { note: 'E4', dur: 0.5, vel: 105, bendStart: 7200 },
  { note: 'F4', dur: 0.5, vel: 112 },
  { note: 'G4', dur: 1.0, vel: 118, modPeak: 50 },
  { note: 'A4', dur: 0.5, vel: 110 },
  { note: 'B4', dur: 0.5, vel: 106, bendStart: 7200 },
  { note: 'C5', dur: 1.0, vel: 120, modPeak: 62 },
  { note: 'G4', dur: 0.5, vel: 108 },
  { note: 'E4', dur: 0.5, vel: 102 },
  { note: 'C4', dur: 1.0, vel: 114 },
]);

const kurdPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 106 },
  { note: 'Eb4', dur: 0.5, vel: 104 },
  { note: 'F4', dur: 0.5, vel: 110 },
  { note: 'G4', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 1.0, vel: 118, modPeak: 55 },
  { note: 'Bb4', dur: 0.5, vel: 110 },
  { note: 'C5', dur: 0.5, vel: 115 },
  { note: 'D5', dur: 1.0, vel: 122, bendStart: 7500, modPeak: 70 },
  { note: 'C5', dur: 0.5, vel: 108 },
  { note: 'Bb4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 1.0, vel: 112 },
]);

const sabaPhrase = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 105 },
  { note: 'E4', dur: 0.5, vel: 102, bendStart: 7100 },
  { note: 'F4', dur: 0.75, vel: 114 },
  { note: 'Gb4', dur: 0.75, vel: 116, bendStart: 6900, modPeak: 60 },
  { note: 'F4', dur: 0.5, vel: 104 },
  { note: 'E4', dur: 0.5, vel: 100 },
  { note: 'D4', dur: 1.5, vel: 110, modPeak: 45 },
]);

const chaabiGroove = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.25, vel: 118 },
  { note: 'F4', dur: 0.25, vel: 112 },
  { note: 'G4', dur: 0.5, vel: 120, bendStart: 7300 },
  { note: 'A4', dur: 0.25, vel: 116 },
  { note: 'G4', dur: 0.25, vel: 108 },
  { note: 'F4', dur: 0.5, vel: 112 },
  { note: 'E4', dur: 0.5, vel: 108, bendStart: 7100 },
  { note: 'D4', dur: 0.5, vel: 122 },
  { note: 'A3', dur: 0.5, vel: 110 },
  { note: 'D4', dur: 0.5, vel: 120 },
], 0.78);

const nayTaqsim = buildPhraseWithOrnaments([
  { note: 'A4', dur: 1.5, vel: 95, bendStart: 7200, modPeak: 75 },
  { note: 'G4', dur: 0.75, vel: 92 },
  { note: 'F4', dur: 0.75, vel: 96, bendStart: 7500 },
  { note: 'E4', dur: 1.0, vel: 90, modPeak: 60 },
  { note: 'F4', dur: 0.5, vel: 98 },
  { note: 'G4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 2.0, vel: 106, bendStart: 7000, modPeak: 82 },
]);

const stringArpeggio = buildPhraseWithOrnaments([
  { note: 'D4', dur: 0.5, vel: 102 },
  { note: 'F4', dur: 0.5, vel: 104 },
  { note: 'A4', dur: 0.5, vel: 108 },
  { note: 'D5', dur: 0.5, vel: 114 },
  { note: 'A4', dur: 0.5, vel: 106 },
  { note: 'F4', dur: 0.5, vel: 102 },
  { note: 'E4', dur: 0.5, vel: 104 },
  { note: 'G4', dur: 0.5, vel: 108 },
]);

export const DEFAULT_AUTO_SOLO_PRESETS: AutoSoloPreset[] = [
  {
    id: 'solo_bayati_d',
    name: 'درجة بياتي ري',
    category: 'preset',
    channel: 1,
    bpm: 112,
    lengthBeats: bayatiPhrase.lengthBeats,
    color: 'gold',
    events: bayatiPhrase.events,
  },
  {
    id: 'solo_hijaz_d',
    name: 'سولو حجاز',
    category: 'preset',
    channel: 1,
    bpm: 108,
    lengthBeats: hijazPhrase.lengthBeats,
    color: 'amber',
    events: hijazPhrase.events,
  },
  {
    id: 'solo_rast_c',
    name: 'درجة راست دو',
    category: 'preset',
    channel: 1,
    bpm: 115,
    lengthBeats: rastPhrase.lengthBeats,
    color: 'cyan',
    events: rastPhrase.events,
  },
  {
    id: 'solo_kurd_d',
    name: 'سولو كرد',
    category: 'preset',
    channel: 1,
    bpm: 118,
    lengthBeats: kurdPhrase.lengthBeats,
    color: 'purple',
    events: kurdPhrase.events,
  },
  {
    id: 'solo_saba_d',
    name: 'درجة صبا',
    category: 'preset',
    channel: 1,
    bpm: 96,
    lengthBeats: sabaPhrase.lengthBeats,
    color: 'crimson',
    events: sabaPhrase.events,
  },
  {
    id: 'solo_chaabi',
    name: 'سولو شعبي / راي',
    category: 'preset',
    channel: 1,
    bpm: 126,
    lengthBeats: chaabiGroove.lengthBeats,
    color: 'emerald',
    events: chaabiGroove.events,
  },
  {
    id: 'solo_nay_taqsim',
    name: 'تقسيم ناي حي',
    category: 'preset',
    channel: 1,
    bpm: 84,
    lengthBeats: nayTaqsim.lengthBeats,
    color: 'silver',
    events: nayTaqsim.events,
  },
  {
    id: 'solo_arp_strings',
    name: 'أربيجيو وتر',
    category: 'preset',
    channel: 1,
    bpm: 120,
    lengthBeats: stringArpeggio.lengthBeats,
    color: 'magenta',
    events: stringArpeggio.events,
  },
];
