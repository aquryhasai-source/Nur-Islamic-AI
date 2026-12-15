import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  NUR_THEME,
  NurAmbientBackdrop,
  NurAnimatedWordmark,
  animSpring,
} from './storyboardPrimitives';
import { ArchetypeVisualLayer } from './archetypes';
import { AdaptiveVisualLayer } from './adaptiveScenes';
import { HadithBreakdownView } from './breakdownScene';
import { CinematicAtmosphere } from './cinematicPhysics';
import { DailyHadithProps, HadithStoryboardSpec, WordTiming } from './types';

function buildCaptionPhrases(words: WordTiming[]): {
  words: WordTiming[];
  startFrame: number;
  endFrame: number;
}[] {
  const phrases: { words: WordTiming[]; startFrame: number; endFrame: number }[] = [];
  let bucket: WordTiming[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    bucket.push(w);
    const endsSentence = /[.,:?]$/.test(w.word);
    const nextGap =
      i + 1 < words.length ? words[i + 1].start_frame - w.end_frame : 999;

    if (bucket.length >= 5 || (bucket.length >= 3 && (endsSentence || nextGap > 8))) {
      phrases.push({
        words: bucket,
        startFrame: bucket[0].start_frame,
        endFrame: bucket[bucket.length - 1].end_frame + 10,
      });
      bucket = [];
    }
  }
  if (bucket.length > 0) {
    phrases.push({
      words: bucket,
      startFrame: bucket[0].start_frame,
      endFrame: bucket[bucket.length - 1].end_frame + 10,
    });
  }
  return phrases;
}

const MinimalKineticCaptions: React.FC<{
  frame: number;
  words: WordTiming[];
  outroStartFrame: number;
  hideBetween?: [number, number];
}> = ({ frame, words, outroStartFrame, hideBetween }) => {
  const phrases = React.useMemo(() => buildCaptionPhrases(words), [words]);
  if (frame >= outroStartFrame + 8) return null;
  if (hideBetween && frame >= hideBetween[0] && frame < hideBetween[1]) return null;

  const activePhrase = phrases.find(
    (p) => frame >= p.startFrame && frame <= p.endFrame,
  );
  if (!activePhrase) return null;

  const fadeIn = interpolate(
    frame,
    [activePhrase.startFrame, activePhrase.startFrame + 5],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const fadeOut = interpolate(
    frame,
    [activePhrase.endFrame - 6, activePhrase.endFrame],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const outroFade = interpolate(
    frame,
    [outroStartFrame - 10, outroStartFrame + 8],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return (
    <div
      style={{
        position: 'absolute',
        top: '1345px',
        left: '80px',
        right: '80px',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        opacity: Math.min(fadeIn, fadeOut, outroFade),
        pointerEvents: 'none',
        zIndex: 60,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'baseline',
          gap: '10px 14px',
          textAlign: 'center',
          fontFamily: "'Nunito', 'Inter', system-ui, sans-serif",
          fontSize: '42px',
          lineHeight: 1.32,
          textShadow: '0 4px 24px rgba(0,0,0,0.85)',
        }}
      >
        {activePhrase.words.map((w, idx) => {
          const isActive = frame >= w.start_frame && frame <= w.end_frame + 2;
          const isSpoken = frame >= w.start_frame;
          return (
            <span
              key={idx}
              style={{
                fontWeight: isActive ? 800 : 600,
                color: isActive
                  ? NUR_THEME.goldLight
                  : isSpoken
                    ? NUR_THEME.ivory
                    : 'rgba(243, 241, 230, 0.52)',
                transform: isActive ? 'scale(1.06)' : 'scale(1)',
                display: 'inline-block',
                textShadow: isActive
                  ? '0 0 22px rgba(228, 193, 115, 0.65), 0 4px 18px rgba(0,0,0,0.9)'
                  : '0 4px 18px rgba(0,0,0,0.9)',
              }}
            >
              {w.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};

const HadithQuoteScene: React.FC<{
  frame: number;
  fps: number;
  spec: HadithStoryboardSpec;
  hadithStartFrame: number;
  hadithEndFrame: number;
  citationFrame: number;
  outroStartFrame: number;
}> = ({
  frame,
  fps,
  spec,
  hadithStartFrame,
  hadithEndFrame,
  citationFrame,
  outroStartFrame,
}) => {
  const isColdOpen = spec.adaptive?.format === 'cold_open';
  const enterStart = isColdOpen ? 0 : Math.max(0, hadithStartFrame - 12);
  if (frame < enterStart || frame > outroStartFrame + 28) return null;

  const fadeIn = isColdOpen
    ? interpolate(frame, [0, 14], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
    : interpolate(frame, [enterStart, enterStart + 26], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      });
  const fadeOut = interpolate(
    frame,
    [outroStartFrame - 6, outroStartFrame + 22],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const opacity = Math.min(fadeIn, fadeOut);
  const exitLift = interpolate(
    frame,
    [outroStartFrame - 6, outroStartFrame + 22],
    [0, -24],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const exitScale = interpolate(
    frame,
    [outroStartFrame - 6, outroStartFrame + 22],
    [1, 0.96],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const crestSpring = animSpring(frame, enterStart + 2, fps, 15);
  const badgeSpring = animSpring(frame, citationFrame, fps, 14);
  const dividerScale = interpolate(frame, [enterStart + 8, enterStart + 42], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const tokens = spec.hadithText.split(' ');
  const charLen = spec.hadithText.length;
  const arabic = spec.adaptive?.arabicExcerpt;
  const quoteFontSize =
    charLen > 220
      ? 40
      : charLen > 160
        ? arabic
          ? 42
          : 46
        : charLen > 110
          ? arabic
            ? 48
            : 52
          : arabic
            ? 52
            : 56;
  const spanFrames = Math.max(30, hadithEndFrame - hadithStartFrame);
  const goldList =
    spec.adaptive?.goldWords && spec.adaptive.goldWords.length > 0
      ? spec.adaptive.goldWords
      : spec.emphasisWords;
  const blueList = spec.adaptive?.blueWords ?? [];

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        opacity,
        transform: `translateY(${exitLift}px) scale(${exitScale})`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isColdOpen ? '360px 88px 340px' : '220px 88px 330px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: '19px',
          fontWeight: 700,
          letterSpacing: '0.28em',
          color: NUR_THEME.gold,
          textTransform: 'uppercase',
          marginBottom: '20px',
          transform: `translateY(${interpolate(crestSpring, [0, 1], [16, 0])}px)`,
        }}
      >
        HADITH OF THE DAY
      </div>

      <svg
        width="280"
        height="22"
        viewBox="0 0 240 18"
        fill="none"
        style={{
          stroke: NUR_THEME.gold,
          marginBottom: arabic ? '28px' : '38px',
          transform: `scaleX(${dividerScale})`,
        }}
        strokeWidth="1.3"
        strokeLinecap="round"
      >
        <path d="M6 9H44" opacity=".28" />
        <path d="M44 9H80" opacity=".55" />
        <path d="M80 9H106" opacity=".95" />
        <path d="M120 3 126 9 120 15 114 9Z" fill={NUR_THEME.gold} fillOpacity=".32" />
        <path d="M134 9H160" opacity=".95" />
        <path d="M160 9H196" opacity=".55" />
        <path d="M196 9H234" opacity=".28" />
      </svg>

      {arabic && (
        <div
          dir="rtl"
          style={{
            fontFamily: "'Amiri', Georgia, serif",
            fontSize: '36px',
            lineHeight: 1.55,
            color: 'rgba(251, 233, 176, 0.86)',
            maxWidth: '860px',
            marginBottom: '26px',
            textShadow: '0 4px 20px rgba(0,0,0,0.65)',
          }}
        >
          {arabic}
        </div>
      )}

      <div
        style={{
          fontFamily: "'Cormorant Upright', Georgia, serif",
          fontWeight: 700,
          fontSize: `${quoteFontSize}px`,
          lineHeight: 1.34,
          color: NUR_THEME.ivory,
          maxWidth: '880px',
          textShadow: '0 6px 32px rgba(0, 0, 0, 0.55)',
        }}
      >
        <span style={{ color: NUR_THEME.gold, marginRight: '8px' }}>“</span>
        {tokens.map((tok, i) => {
          const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
          const isBlue = blueList.some(
            (e) => clean === e.toLowerCase().replace(/[^a-z0-9]/g, ''),
          );
          const isGold =
            !isBlue &&
            goldList.some((e) => clean === e.toLowerCase().replace(/[^a-z0-9]/g, ''));
          const wordStart = hadithStartFrame + (i / Math.max(1, tokens.length)) * spanFrames;
          const wordOp = interpolate(frame, [wordStart, wordStart + 12], [0.22, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          return (
            <span
              key={i}
              style={{
                opacity: wordOp,
                color: isBlue
                  ? NUR_THEME.slateBlue
                  : isGold
                    ? NUR_THEME.goldLight
                    : NUR_THEME.ivory,
                textShadow: isBlue
                  ? '0 0 24px rgba(127, 168, 214, 0.48)'
                  : isGold
                    ? '0 0 28px rgba(228, 193, 115, 0.5)'
                    : undefined,
              }}
            >
              {tok}{' '}
            </span>
          );
        })}
        <span style={{ color: NUR_THEME.gold }}>”</span>
      </div>

      <div
        style={{
          marginTop: '50px',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '12px',
          padding: '14px 30px',
          borderRadius: '40px',
          background: 'rgba(12, 75, 63, 0.45)',
          border: `1.5px solid ${NUR_THEME.gold}`,
          boxShadow: `0 12px 38px rgba(0, 0, 0, 0.45), 0 0 28px ${NUR_THEME.emeraldGlow}`,
          opacity: interpolate(badgeSpring, [0, 1], [0, 1]),
          transform: `translateY(${interpolate(badgeSpring, [0, 1], [22, 0])}px) scale(${interpolate(badgeSpring, [0, 1], [0.92, 1])})`,
        }}
      >
        <span style={{ color: NUR_THEME.emerald, fontSize: '20px', fontWeight: 900 }}>✓</span>
        <span
          style={{
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: '21px',
            fontWeight: 700,
            letterSpacing: '0.14em',
            color: NUR_THEME.goldLight,
            textTransform: 'uppercase',
          }}
        >
          {spec.reference}
        </span>
      </div>
    </div>
  );
};

const NurDefaultOutro: React.FC<{
  frame: number;
  fps: number;
  spec: HadithStoryboardSpec;
  outroStartFrame: number;
}> = ({ frame, fps, spec, outroStartFrame }) => {
  if (frame < outroStartFrame - 4) return null;

  const fadeIn = interpolate(frame, [outroStartFrame - 2, outroStartFrame + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const iconSpring = animSpring(frame, outroStartFrame + 2, fps, 16);
  const subOp = interpolate(frame, [outroStartFrame + 20, outroStartFrame + 40], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pillSpring = animSpring(frame, outroStartFrame + 28, fps, 16);
  const pulse = 1 + Math.sin((frame - outroStartFrame) * 0.08) * 0.02;

  return (
    <AbsoluteFill
      style={{
        opacity: fadeIn,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 60px',
        zIndex: 80,
      }}
    >
      <div
        style={{
          position: 'absolute',
          width: '820px',
          height: '820px',
          borderRadius: '50%',
          background: `radial-gradient(circle, rgba(228, 193, 115, 0.24) 0%, transparent 68%)`,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'relative',
          width: '188px',
          height: '188px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: '34px',
        }}
      >
        <svg
          width="330"
          height="330"
          viewBox="-165 -165 330 330"
          style={{
            position: 'absolute',
            transform: `scale(${interpolate(iconSpring, [0, 1], [0.75, 1.08])}) rotate(${frame * 0.22}deg)`,
            opacity: 0.42,
            pointerEvents: 'none',
          }}
        >
          <rect x="-105" y="-105" width="210" height="210" fill="none" stroke={NUR_THEME.gold} strokeWidth="1.5" />
          <rect
            x="-105"
            y="-105"
            width="210"
            height="210"
            fill="none"
            stroke={NUR_THEME.gold}
            strokeWidth="1.5"
            transform="rotate(45)"
          />
          <circle cx="0" cy="0" r="148" fill="none" stroke={NUR_THEME.emerald} strokeWidth="1.1" opacity="0.65" />
        </svg>
        <div
          style={{
            width: '188px',
            height: '188px',
            borderRadius: '48px',
            overflow: 'hidden',
            border: `2px solid ${NUR_THEME.gold}`,
            boxShadow: `0 28px 75px rgba(0, 0, 0, 0.85), 0 0 46px ${NUR_THEME.goldGlow}`,
            transform: `scale(${iconSpring})`,
            position: 'relative',
            zIndex: 2,
          }}
        >
          <Img
            src={staticFile('icon-512.png')}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>
      </div>

      <NurAnimatedWordmark frame={frame} startFrame={outroStartFrame + 6} size={130} />

      <div
        style={{
          marginTop: '14px',
          fontFamily: "'Nunito', system-ui, sans-serif",
          fontSize: '26px',
          fontWeight: 800,
          letterSpacing: '0.32em',
          color: NUR_THEME.ivory,
          textTransform: 'uppercase',
          opacity: subOp,
        }}
      >
        {spec.outroAppName}
      </div>

      <div
        style={{
          marginTop: '10px',
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: '18px',
          fontWeight: 700,
          letterSpacing: '0.24em',
          color: NUR_THEME.gold,
          opacity: subOp * 0.9,
        }}
      >
        {spec.outroTagline}
      </div>

      {spec.breakdown?.outroPrompt && (
        <div
          style={{
            marginTop: '34px',
            maxWidth: '820px',
            textAlign: 'center',
            fontFamily: "'Nunito', system-ui, sans-serif",
            fontSize: '34px',
            fontWeight: 700,
            lineHeight: 1.38,
            color: NUR_THEME.ivory,
            textShadow: '0 4px 20px rgba(0,0,0,0.65)',
            opacity: subOp,
          }}
        >
          {spec.breakdown.outroPrompt}
        </div>
      )}

      <div
        style={{
          marginTop: spec.breakdown?.outroPrompt ? '34px' : '48px',
          padding: '22px 54px',
          borderRadius: '56px',
          background: 'linear-gradient(180deg, #EAD08B 0%, #DEBA66 100%)',
          color: '#1A1405',
          fontFamily: "'Nunito', system-ui, sans-serif",
          fontSize: '32px',
          fontWeight: 800,
          display: 'inline-flex',
          alignItems: 'center',
          gap: '16px',
          boxShadow: `0 18px 48px rgba(228, 193, 115, 0.45), 0 0 36px ${NUR_THEME.goldGlow}`,
          opacity: interpolate(pillSpring, [0, 1], [0, 1]),
          transform: `scale(${pillSpring * pulse})`,
        }}
      >
        <span>{spec.outroWebsite}</span>
        <span>→</span>
      </div>

      {spec.breakdown?.outroClosing && (
        <div
          style={{
            marginTop: '34px',
            fontFamily: "'Cormorant Upright', Georgia, serif",
            fontSize: '38px',
            fontWeight: 700,
            letterSpacing: '0.04em',
            color: NUR_THEME.goldLight,
            textShadow: `0 0 24px ${NUR_THEME.goldGlow}`,
            opacity: interpolate(frame, [outroStartFrame + 48, outroStartFrame + 72], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        >
          {spec.breakdown.outroClosing}
        </div>
      )}
    </AbsoluteFill>
  );
};

export const TopBeatStepper: React.FC<{
  frame: number;
  timings: DailyHadithProps['timings'];
  isColdOpen: boolean;
  customBeats?: number[];
}> = ({ frame, timings, isColdOpen, customBeats }) => {
  if (frame >= timings.outroStartFrame) return null;
  const beats = customBeats && customBeats.length > 0
    ? customBeats
    : isColdOpen
      ? [0, timings.hadithEndFrame]
      : [0, timings.hookEndFrame, timings.hadithStartFrame, timings.hadithEndFrame];
  let active = 0;
  for (let i = 0; i < beats.length; i++) {
    if (frame >= beats[i]) active = i;
  }

  return (
    <div
      style={{
        position: 'absolute',
        top: '148px',
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
        gap: '12px',
        zIndex: 70,
        pointerEvents: 'none',
      }}
    >
      {beats.map((_, i) => {
        const isCurrent = i === active;
        const isDone = i < active;
        return (
          <div
            key={i}
            style={{
              width: isCurrent ? '28px' : '9px',
              height: '9px',
              borderRadius: '999px',
              background: isCurrent
                ? NUR_THEME.goldLight
                : isDone
                  ? NUR_THEME.gold
                  : 'rgba(243, 241, 230, 0.22)',
              boxShadow: isCurrent ? `0 0 12px ${NUR_THEME.goldGlow}` : undefined,
            }}
          />
        );
      })}
    </div>
  );
};

export const DailyHadithStoryboard: React.FC<DailyHadithProps> = ({
  spec,
  timings,
  words,
  audioPath,
  audioEnergy,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const energy = audioEnergy?.[Math.min(frame, Math.max(0, (audioEnergy?.length ?? 1) - 1))] ?? 0.35;

  const ambientFade = interpolate(
    frame,
    [timings.totalFrames - 35, timings.totalFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return (
    <AbsoluteFill
      style={{
        backgroundColor: NUR_THEME.bgDeep,
        color: NUR_THEME.ivory,
        overflow: 'hidden',
      }}
    >
      <style>
        {`
          @import url('https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Cormorant+Upright:wght@600;700&family=Nunito:wght@500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap');
        `}
      </style>

      {audioPath && <Audio src={staticFile(audioPath)} volume={1} />}

      {spec.breakdown ? (
        <>
          <Audio src={staticFile('audio/ambient_pad_loop.wav')} volume={0.22 * ambientFade} loop />
          <Audio src={staticFile('audio/ocean-waves.mp3')} volume={0.07 * ambientFade} loop />
        </>
      ) : (
        <>
          <Audio src={staticFile('audio/ocean-waves.mp3')} volume={0.14 * ambientFade} loop />
          <Audio src={staticFile('audio/thunder.mp3')} volume={0.09 * ambientFade} loop />
        </>
      )}

      <Sequence
        from={
          spec.breakdown
            ? Math.max(4, spec.breakdown.introEndFrame)
            : spec.adaptive?.format === 'cold_open'
              ? 2
              : Math.max(10, timings.hookEndFrame + 30)
        }
        durationInFrames={60}
      >
        <Audio src={staticFile('audio/sfx_sub_bass.wav')} volume={0.3} />
      </Sequence>

      {spec.breakdown?.simplyStartFrame && (
        <>
          <Sequence from={1} durationInFrames={20}>
            <Audio src={staticFile('audio/sfx_chime_subtle.wav')} volume={0.24} />
          </Sequence>
          <Sequence from={Math.max(4, timings.hookEndFrame - 4)} durationInFrames={28}>
            <Audio src={staticFile('audio/sfx_whoosh_soft.wav')} volume={0.25} />
          </Sequence>
          <Sequence from={Math.max(4, timings.hadithStartFrame - 2)} durationInFrames={20}>
            <Audio src={staticFile('audio/sfx_chime_subtle.wav')} volume={0.24} />
          </Sequence>
          {spec.breakdown.clauses
            .filter((c) => c.visual === 'strike_myth' || c.visual === 'lock_mirror')
            .map((c, i) => (
              <Sequence key={`imp-${i}`} from={Math.max(2, c.startFrame + 8)} durationInFrames={30}>
                <Audio src={staticFile('audio/sfx_impact_deep.wav')} volume={0.28} />
              </Sequence>
            ))}
          {spec.breakdown.clauses
            .filter((c) => c.visual === 'truth_rise' || c.visual === 'open_flow')
            .map((c, i) => (
              <Sequence key={`shm-${i}`} from={Math.max(2, c.startFrame)} durationInFrames={42}>
                <Audio src={staticFile('audio/sfx_shimmer_open.wav')} volume={0.2} />
              </Sequence>
            ))}
          <Sequence from={Math.max(8, spec.breakdown.simplyStartFrame - 8)} durationInFrames={28}>
            <Audio src={staticFile('audio/sfx_whoosh_soft.wav')} volume={0.26} />
          </Sequence>
          {(spec.breakdown.simplyBeats ?? [])
            .filter((b) => b.visual === 'strike_myth' || b.visual === 'lock_mirror')
            .map((b, i) => (
              <Sequence key={`sb-imp-${i}`} from={Math.max(2, b.startFrame + 6)} durationInFrames={30}>
                <Audio src={staticFile('audio/sfx_impact_deep.wav')} volume={0.24} />
              </Sequence>
            ))}
          {(spec.breakdown.simplyBeats ?? [])
            .filter(
              (b) =>
                b.visual === 'arch_unlock' ||
                b.visual === 'pause_calm' ||
                b.visual === 'truth_rise' ||
                b.visual === 'seed_bloom',
            )
            .map((b, i) => (
              <Sequence key={`sb-shm-${i}`} from={Math.max(2, b.startFrame + 6)} durationInFrames={42}>
                <Audio src={staticFile('audio/sfx_shimmer_open.wav')} volume={0.24} />
              </Sequence>
            ))}
          <Sequence from={Math.max(12, timings.outroStartFrame - 8)} durationInFrames={28}>
            <Audio src={staticFile('audio/sfx_whoosh_soft.wav')} volume={0.25} />
          </Sequence>
        </>
      )}

      {spec.breakdown ? (
        <CinematicAtmosphere
          frame={frame}
          totalFrames={timings.totalFrames}
          energy={energy}
        />
      ) : (
        <NurAmbientBackdrop frame={frame} totalFrames={timings.totalFrames} />
      )}

      <TopBeatStepper
        frame={frame}
        timings={timings}
        isColdOpen={spec.adaptive?.format === 'cold_open'}
        customBeats={
          spec.breakdown
            ? [
                0,
                ...spec.breakdown.clauses.map((c) => c.startFrame),
                spec.breakdown.simplyStartFrame ?? spec.breakdown.summaryStartFrame,
              ]
            : undefined
        }
      />

      {spec.breakdown ? (
        <HadithBreakdownView
          frame={frame}
          fps={fps}
          spec={spec}
          timings={timings}
          plan={spec.breakdown}
          energy={energy}
        />
      ) : (
        <>
          {spec.adaptive ? (
            <AdaptiveVisualLayer
              frame={frame}
              fps={fps}
              spec={spec}
              timings={timings}
              energy={energy}
            />
          ) : (
            <ArchetypeVisualLayer frame={frame} spec={spec} timings={timings} />
          )}

          <HadithQuoteScene
            frame={frame}
            fps={fps}
            spec={spec}
            hadithStartFrame={timings.hadithStartFrame}
            hadithEndFrame={timings.hadithEndFrame}
            citationFrame={timings.citationFrame}
            outroStartFrame={timings.outroStartFrame}
          />
        </>
      )}

      <NurDefaultOutro
        frame={frame}
        fps={fps}
        spec={spec}
        outroStartFrame={timings.outroStartFrame}
      />

      <MinimalKineticCaptions
        frame={frame}
        words={words}
        outroStartFrame={timings.outroStartFrame}
        hideBetween={
          spec.breakdown
            ? spec.breakdown.simplyBeats && spec.breakdown.simplyBeats.length > 0
              ? [0, timings.outroStartFrame + 10]
              : [spec.breakdown.introEndFrame - 2, spec.breakdown.summaryStartFrame + 8]
            : undefined
        }
      />

      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          height: '5px',
          width: `${(frame / Math.max(1, timings.totalFrames)) * 100}%`,
          background: `linear-gradient(90deg, ${NUR_THEME.emerald}, ${NUR_THEME.gold})`,
          opacity: 0.75 * ambientFade,
          zIndex: 90,
        }}
      />
    </AbsoluteFill>
  );
};
