let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) {
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType = 'triangle',
  gainPeak = 0.14
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);

  gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(
    gainPeak,
    ctx.currentTime + startOffsetSec + 0.02
  );
  gain.gain.exponentialRampToValueAtTime(
    0.001,
    ctx.currentTime + startOffsetSec + durationSec
  );

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffsetSec);
  osc.stop(ctx.currentTime + startOffsetSec + durationSec + 0.02);
}

export function playCorrectSound(muted = false): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.14, 'triangle', 0.15); // C5
  playTone(ctx, 659.25, 0.09, 0.16, 'triangle', 0.16); // E5
  playTone(ctx, 783.99, 0.18, 0.24, 'sine', 0.15); // G5
}

export function playWrongSound(muted = false): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 310, 0, 0.16, 'sine', 0.12);
  playTone(ctx, 245, 0.12, 0.24, 'sine', 0.12);
}

export function playCelebrationSound(muted = false): void {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.14, 'triangle', 0.14);
  playTone(ctx, 659.25, 0.1, 0.14, 'triangle', 0.14);
  playTone(ctx, 783.99, 0.2, 0.16, 'triangle', 0.14);
  playTone(ctx, 1046.5, 0.32, 0.42, 'sine', 0.16);
}
