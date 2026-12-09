import { AutoSoloPreset, SoloMidiEvent } from '../types';

/**
 * 2nd-order Butterworth Biquad Filter (in-place on Float32Array).
 * Used sequentially for Pre-Analysis Band-Pass filtering (220 Hz High-Pass -> 1400 Hz Low-Pass).
 */
function applyBiquadFilter(
  samples: Float32Array,
  sampleRate: number,
  type: 'highpass' | 'lowpass',
  cutoffHz: number,
  q = Math.SQRT1_2
): void {
  const safeFs = Math.max(8000, sampleRate);
  const safeFc = Math.max(20, Math.min(safeFs * 0.45, cutoffHz));
  const omega = (2 * Math.PI * safeFc) / safeFs;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;

  if (type === 'highpass') {
    b0 = (1 + cosW) / 2;
    b1 = -(1 + cosW);
    b2 = (1 + cosW) / 2;
  } else {
    b0 = (1 - cosW) / 2;
    b1 = 1 - cosW;
    b2 = (1 - cosW) / 2;
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}

/**
 * Pre-Analysis Band-Pass Filter (220 Hz - 1400 Hz, 4th-order cascaded Butterworth):
 * Strongly isolates the primary lead solo melody while rejecting background bass/kick (<220 Hz)
 * and cymbals/echo harmonics (>1400 Hz).
 */
function applyPreAnalysisBandPass(samples: Float32Array, sampleRate: number): void {
  applyBiquadFilter(samples, sampleRate, 'highpass', 220, Math.SQRT1_2);
  applyBiquadFilter(samples, sampleRate, 'highpass', 220, Math.SQRT1_2);
  applyBiquadFilter(samples, sampleRate, 'lowpass', 1400, Math.SQRT1_2);
  applyBiquadFilter(samples, sampleRate, 'lowpass', 1400, Math.SQRT1_2);
}

/**
 * Strict YIN Cumulative Mean Normalized Difference dominant pitch detector (220 Hz - 1400 Hz).
 * Enforces RMS Noise Gate >= 0.04 and rejects weak echo, percussion transients, and octave jumps.
 */
function detectDominantPitchHzYin(
  frame: Float32Array,
  sampleRate: number,
  minRms: number
): { hz: number; clarity: number } | null {
  const n = frame.length;
  let rms = 0;
  for (let i = 0; i < n; i++) {
    rms += frame[i] * frame[i];
  }
  rms = Math.sqrt(rms / n);
  // Strict Noise Gate: always >= 0.04
  if (rms < Math.max(0.04, minRms)) return null;

  const minLag = Math.max(8, Math.floor(sampleRate / 1400)); // 1400 Hz upper bound
  const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 220)); // 220 Hz lower bound
  if (maxLag <= minLag + 2) return null;

  const windowLen = n - maxLag;
  if (windowLen < 64) return null;

  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let runningSum = 0;

  for (let tau = 1; tau <= maxLag; tau++) {
    let diffSum = 0;
    for (let i = 0; i < windowLen; i++) {
      const d = frame[i] - frame[i + tau];
      diffSum += d * d;
    }
    runningSum += diffSum;
    cmnd[tau] = runningSum > 1e-9 ? (diffSum * tau) / runningSum : 1;
  }

  // First local dip below strict purity threshold (rejects reverb/drum transients & sub-octaves)
  const strictThreshold = 0.14;
  let bestLag = -1;
  let bestCmnd = 1;

  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < strictThreshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      bestLag = tau;
      bestCmnd = cmnd[tau];
      break;
    }
  }

  // Fallback only if strongly periodic & dominant (< 0.22)
  if (bestLag === -1) {
    let minVal = 0.22;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        bestLag = tau;
        bestCmnd = minVal;
      }
    }
  }

  if (bestLag < minLag) return null;

  // Parabolic interpolation around bestLag for sub-sample precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const prev = cmnd[bestLag - 1];
    const curr = cmnd[bestLag];
    const next = cmnd[bestLag + 1];
    const denom = 2 * (2 * curr - prev - next);
    if (Math.abs(denom) > 1e-6) {
      refinedLag += (prev - next) / denom;
    }
  }

  if (refinedLag <= 0) return null;
  const hz = sampleRate / refinedLag;
  if (hz < 220 || hz > 1400) return null;

  return { hz, clarity: 1 - bestCmnd };
}

function hzToMidiFloat(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

interface NoteSpan {
  startSec: number;
  endSec: number;
  note: number;
  peakRms: number;
}

/**
 * Decodes a trimmed phone audio clip [startTime, endTime], applies a strict 220Hz-1400Hz band-pass filter,
 * enforces Noise Gate (RMS >= 0.04), merges any short note < 110ms into its adjacent note,
 * limits note onsets to at most 1 note per 125ms, and guarantees 100% clean Monophonic output on Ch 6 (Global).
 */
export async function convertAudioClipToMidiSolo(
  blob: Blob,
  name: string,
  startTime: number,
  endTime: number,
  channel: number = 6
): Promise<AutoSoloPreset> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API unavailable');
  }

  const targetChannel = Math.max(1, Math.min(16, Math.round(channel || 6)));
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));

    const sr = audioBuffer.sampleRate;
    const safeStart = Math.max(0, Math.min(audioBuffer.duration - 0.1, startTime));
    const safeEnd = Math.max(safeStart + 0.1, Math.min(audioBuffer.duration, endTime));
    const startSample = Math.floor(safeStart * sr);
    const endSample = Math.floor(safeEnd * sr);
    const totalSamples = Math.max(2048, endSample - startSample);

    // 1. Mix down to mono & apply Pre-Analysis Band-Pass Filter (220Hz - 1400Hz)
    const mono = new Float32Array(totalSamples);
    const chCount = audioBuffer.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const chData = audioBuffer.getChannelData(c);
      for (let i = 0; i < totalSamples; i++) {
        mono[i] += chData[startSample + i] / chCount;
      }
    }
    applyPreAnalysisBandPass(mono, sr);

    const frameSize = Math.max(2048, Math.min(4096, Math.floor(sr * 0.042)));
    const hopSec = 0.015; // 15ms analysis resolution
    const hopSize = Math.max(256, Math.floor(sr * hopSec));
    const bpm = 120;
    const beatsPerSec = bpm / 60;

    // Strict Noise Gate: minimum RMS threshold >= 0.04 (raises proportionally on hot tracks to ignore reverb tails)
    let clipPeakRms = 0;
    const buf = new Float32Array(frameSize);
    for (let pos = 0; pos + frameSize <= mono.length; pos += hopSize) {
      let sumSq = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = mono[pos + i];
        sumSq += s * s;
      }
      const r = Math.sqrt(sumSq / frameSize);
      if (r > clipPeakRms) clipPeakRms = r;
    }
    const STRICT_MIN_RMS = 0.04;
    const noiseGateRms = Math.max(STRICT_MIN_RMS, clipPeakRms * 0.16);

    interface DetectedFrame {
      timeSec: number;
      midi: number | null;
      rms: number;
    }

    const frames: DetectedFrame[] = [];
    let stickyMidi: number | null = null;

    for (let pos = 0; pos + frameSize <= mono.length; pos += hopSize) {
      let rms = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = mono[pos + i];
        buf[i] = s;
        rms += s * s;
      }
      rms = Math.sqrt(rms / frameSize);

      const detected = detectDominantPitchHzYin(buf, sr, noiseGateRms);
      if (detected !== null) {
        const mFloat = hzToMidiFloat(detected.hz);
        // 220Hz - 1400Hz corresponds to MIDI 57 (A3) .. 89 (F6)
        let mInt = Math.max(57, Math.min(89, Math.round(mFloat)));
        // Pitch hysteresis (±0.68 semitones) so vibrato stays locked cleanly on one note
        if (stickyMidi !== null && Math.abs(mFloat - stickyMidi) < 0.68) {
          mInt = stickyMidi;
        }
        stickyMidi = mInt;
        frames.push({
          timeSec: pos / sr,
          midi: mInt,
          rms,
        });
      } else {
        stickyMidi = null;
        frames.push({
          timeSec: pos / sr,
          midi: null,
          rms,
        });
      }
    }

    // 2. Smooth single-frame pitch glitches (A - B - A -> A) & tiny <=30ms dropouts (A - null - A -> A)
    for (let i = 1; i < frames.length - 1; i++) {
      const prev = frames[i - 1].midi;
      const curr = frames[i].midi;
      const next = frames[i + 1].midi;
      if (prev !== null && prev === next && curr !== prev) {
        frames[i].midi = prev;
      }
    }
    for (let i = 1; i < frames.length - 2; i++) {
      const prev = frames[i - 1].midi;
      if (
        prev !== null &&
        frames[i].midi === null &&
        frames[i + 1].midi === null &&
        frames[i + 2].midi === prev
      ) {
        frames[i].midi = prev;
        frames[i + 1].midi = prev;
      }
    }

    // 3. Merge consecutive frames with the exact same MIDI note into continuous spans
    const rawSpans: NoteSpan[] = [];
    const frameDurSec = hopSize / sr;
    let activeSpan: NoteSpan | null = null;

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (f.midi === null) {
        if (activeSpan) {
          activeSpan.endSec = f.timeSec;
          rawSpans.push(activeSpan);
          activeSpan = null;
        }
        continue;
      }

      if (!activeSpan) {
        activeSpan = {
          startSec: f.timeSec,
          endSec: f.timeSec + frameDurSec,
          note: f.midi,
          peakRms: f.rms,
        };
      } else if (activeSpan.note === f.midi) {
        activeSpan.endSec = f.timeSec + frameDurSec;
        if (f.rms > activeSpan.peakRms) activeSpan.peakRms = f.rms;
      } else {
        activeSpan.endSec = f.timeSec;
        rawSpans.push(activeSpan);
        activeSpan = {
          startSec: f.timeSec,
          endSec: f.timeSec + frameDurSec,
          note: f.midi,
          peakRms: f.rms,
        };
      }
    }

    const clipDurationSec = safeEnd - safeStart;
    if (activeSpan) {
      activeSpan.endSec = Math.min(clipDurationSec, Math.max(activeSpan.startSec + frameDurSec, activeSpan.endSec));
      rawSpans.push(activeSpan);
    }

    // 4. Merge any note shorter than 110ms into its adjacent note (zero choppy fragments)
    const MIN_NOTE_DURATION_SEC = 0.11; // 110ms minimum note length
    const ADJACENT_MERGE_GAP_SEC = 0.08;
    const workSpans: NoteSpan[] = rawSpans.map((s) => ({ ...s }));

    let mergedAny = true;
    while (mergedAny && workSpans.length > 0) {
      mergedAny = false;

      // Consolidate consecutive identical pitches separated by tiny gaps first
      for (let i = 0; i < workSpans.length - 1; i++) {
        const curr = workSpans[i];
        const next = workSpans[i + 1];
        if (curr.note === next.note && next.startSec - curr.endSec <= ADJACENT_MERGE_GAP_SEC) {
          curr.endSec = Math.max(curr.endSec, next.endSec);
          curr.peakRms = Math.max(curr.peakRms, next.peakRms);
          workSpans.splice(i + 1, 1);
          mergedAny = true;
          break;
        }
      }
      if (mergedAny) continue;

      // Merge any span < 110ms with its adjacent neighbor (or drop if completely isolated)
      for (let i = 0; i < workSpans.length; i++) {
        const curr = workSpans[i];
        if (curr.endSec - curr.startSec >= MIN_NOTE_DURATION_SEC) continue;

        const prev = i > 0 ? workSpans[i - 1] : null;
        const next = i < workSpans.length - 1 ? workSpans[i + 1] : null;
        const prevGap = prev ? curr.startSec - prev.endSec : Infinity;
        const nextGap = next ? next.startSec - curr.endSec : Infinity;

        if (prev && prevGap <= ADJACENT_MERGE_GAP_SEC && (prevGap <= nextGap || !next)) {
          prev.endSec = Math.max(prev.endSec, curr.endSec);
          prev.peakRms = Math.max(prev.peakRms, curr.peakRms);
          workSpans.splice(i, 1);
          mergedAny = true;
          break;
        }
        if (next && nextGap <= ADJACENT_MERGE_GAP_SEC) {
          next.startSec = Math.min(next.startSec, curr.startSec);
          next.peakRms = Math.max(next.peakRms, curr.peakRms);
          workSpans.splice(i, 1);
          mergedAny = true;
          break;
        }

        // Completely isolated sub-110ms blip -> remove as transient noise
        workSpans.splice(i, 1);
        mergedAny = true;
        break;
      }
    }

    // 5. Minimum Note Spacing >= 125ms: never allow two Note On events closer than 125ms
    const MIN_NOTE_SPACING_SEC = 0.125; // 125ms minimum onset-to-onset spacing
    const spacedSpans: NoteSpan[] = [];

    for (const sp of workSpans) {
      if (sp.endSec - sp.startSec < MIN_NOTE_DURATION_SEC) continue;
      const prev = spacedSpans[spacedSpans.length - 1];

      if (!prev) {
        spacedSpans.push({ ...sp });
        continue;
      }

      if (prev.note === sp.note && sp.startSec - prev.endSec <= 0.1) {
        prev.endSec = Math.max(prev.endSec, sp.endSec);
        prev.peakRms = Math.max(prev.peakRms, sp.peakRms);
        continue;
      }

      const onsetDelta = sp.startSec - prev.startSec;
      if (onsetDelta < MIN_NOTE_SPACING_SEC) {
        // Merge rapid sub-125ms note into previous note to prevent overlap & synth choking
        prev.endSec = Math.max(prev.endSec, sp.endSec);
        prev.peakRms = Math.max(prev.peakRms, sp.peakRms);
      } else {
        // Strictly clamp previous span endSec <= sp.startSec so zero overlap can ever exist
        if (prev.endSec > sp.startSec) {
          prev.endSec = sp.startSec;
        }
        spacedSpans.push({ ...sp });
      }
    }

    if (spacedSpans.length === 0) {
      throw new Error('No clear solo melody detected above noise gate (>= 110ms)');
    }

    // 6. Clean Monophonic Phrasing (Ch 6 Global):
    // Connect close phrases smoothly with Note Off strictly before/at next Note On (never two overlapping notes).
    const LEGATO_BRIDGE_MAX_SEC = 0.14;
    const rawEvents: SoloMidiEvent[] = [];

    for (let i = 0; i < spacedSpans.length; i++) {
      const curr = spacedSpans[i];
      const next = spacedSpans[i + 1];

      let endSec = curr.endSec;
      if (next) {
        if (endSec > next.startSec) {
          endSec = next.startSec;
        } else if (next.startSec - endSec <= LEGATO_BRIDGE_MAX_SEC) {
          endSec = next.startSec;
        }
      }

      const startBeat = Number((curr.startSec * beatsPerSec).toFixed(4));
      const minDurBeats = Number((MIN_NOTE_DURATION_SEC * beatsPerSec).toFixed(4));
      const rawEndBeat = Number((endSec * beatsPerSec).toFixed(4));
      const maxAllowedEndBeat = next
        ? Number((next.startSec * beatsPerSec).toFixed(4))
        : Math.max(startBeat + minDurBeats, rawEndBeat);
      const endBeat = Math.min(maxAllowedEndBeat, Math.max(startBeat + 0.02, rawEndBeat));

      if (endBeat <= startBeat) continue;

      const normLoudness = clipPeakRms > 0 ? Math.min(1, curr.peakRms / clipPeakRms) : 0.7;
      const vel = Math.max(68, Math.min(120, Math.round(68 + normLoudness * 52)));

      rawEvents.push({
        beatOffset: startBeat,
        type: 'note_on',
        note: curr.note,
        velocity: vel,
      });
      rawEvents.push({
        beatOffset: endBeat,
        type: 'note_off',
        note: curr.note,
      });
    }

    // Strict chronological order: Note Off BEFORE Note On at identical timestamps
    rawEvents.sort((a, b) => {
      if (a.beatOffset !== b.beatOffset) return a.beatOffset - b.beatOffset;
      if (a.type === 'note_off' && b.type === 'note_on') return -1;
      if (a.type === 'note_on' && b.type === 'note_off') return 1;
      return 0;
    });

    // Final Monophonic Guarantee Pass: ensure no two notes are ever active simultaneously
    const events: SoloMidiEvent[] = [];
    let activeNote: number | null = null;
    for (const ev of rawEvents) {
      if (ev.type === 'note_on') {
        if (activeNote !== null) {
          events.push({
            beatOffset: ev.beatOffset,
            type: 'note_off',
            note: activeNote,
          });
        }
        events.push({ ...ev });
        activeNote = ev.note ?? null;
      } else if (ev.type === 'note_off') {
        if (activeNote !== null && ev.note === activeNote) {
          events.push({ ...ev });
          activeNote = null;
        }
      }
    }
    if (activeNote !== null && events.length > 0) {
      const lastBeat = events[events.length - 1].beatOffset;
      events.push({
        beatOffset: Number((lastBeat + 0.25).toFixed(4)),
        type: 'note_off',
        note: activeNote,
      });
    }

    if (events.length === 0) {
      throw new Error('No clear solo melody detected above noise gate (>= 110ms)');
    }

    const firstBeat = events[0].beatOffset;
    if (firstBeat > 0.05) {
      for (const ev of events) {
        ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
      }
    }

    const maxBeat = events.reduce((m, ev) => Math.max(m, ev.beatOffset), 1);

    return {
      id: `solo_a2m_${Date.now()}`,
      name: `${name.slice(0, 20)} (Legato)`,
      category: 'imported',
      channel: targetChannel, // Ch 6 (Global)
      bpm,
      lengthBeats: Math.max(1, Number((Math.ceil(maxBeat * 4) / 4).toFixed(2))),
      color: 'cyan',
      events,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
