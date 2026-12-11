import React from 'react';
import { interpolate } from 'remotion';
import {
  MonoTag,
  NUR_THEME,
  SketchPath,
  boilStep,
  seededRandom,
  sketchCirclePath,
  sketchRectPath,
  sketchSegment,
} from './storyboardPrimitives';
import { BeatTimings, HadithStoryboardSpec } from './types';

interface ArchetypeSceneProps {
  frame: number;
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
}

/**
 * Shared lifted heart/light crest used during the Hadith Quote act (Act 3).
 * Keeps every archetype cohesive as it transitions into the editorial quote reveal.
 */
const LiftedCrestOverlay: React.FC<{
  frame: number;
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  variant: 'heart' | 'seed' | 'scale' | 'star' | 'lantern';
}> = ({ frame, spec, timings, variant }) => {
  const { pivotEndFrame, hadithStartFrame, hadithEndFrame, outroStartFrame } = timings;
  const liftStart = Math.max(0, pivotEndFrame - 20);
  const liftEnd = Math.max(liftStart + 35, hadithStartFrame + 18);

  if (frame < liftStart - 60 || frame > outroStartFrame + 24) return null;

  const boil = boilStep(frame, 5);
  const fadeIn = interpolate(frame, [liftStart - 55, liftStart - 25], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const outroFade = interpolate(frame, [outroStartFrame - 6, outroStartFrame + 22], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const opacity = Math.min(fadeIn, outroFade);

  const lift = interpolate(frame, [liftStart, liftEnd], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const easedLift = Math.sin((lift * Math.PI) / 2);

  const cy = interpolate(easedLift, [0, 1], [790, 445]);
  const scale = interpolate(easedLift, [0, 1], [1, 0.56]);
  const cx = 540;

  const drawProg = interpolate(frame, [liftStart - 45, liftStart + 12], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const boostStart = Math.round((hadithStartFrame + hadithEndFrame) * 0.5);
  const boost = interpolate(frame, [boostStart, boostStart + 40], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pulse = 1 + Math.sin(frame * 0.13) * (0.06 + boost * 0.05);

  const reject1Start = hadithStartFrame + 25;
  const reject1 = interpolate(
    frame,
    [reject1Start, reject1Start + 18, reject1Start + 58, reject1Start + 82],
    [0, 0.72, 0.72, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const reject2Start = reject1Start + 30;
  const reject2 = interpolate(
    frame,
    [reject2Start, reject2Start + 18, reject2Start + 50, reject2Start + 72],
    [0, 0.72, 0.72, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const heartPath = React.useMemo(() => {
    const r = seededRandom(88 + boil);
    const j = (amt = 1.3) => (r() - 0.5) * amt;
    return [
      `M ${j()} ${115 + j()}`,
      `C ${-175 + j()} ${10 + j()}, ${-185 + j()} ${-135 + j()}, ${-85 + j()} ${-145 + j()}`,
      `C ${-32 + j()} ${-150 + j()}, ${j()} ${-102 + j()}, ${j()} ${-82 + j()}`,
      `C ${j()} ${-102 + j()}, ${32 + j()} ${-150 + j()}, ${85 + j()} ${-145 + j()}`,
      `C ${185 + j()} ${-135 + j()}, ${175 + j()} ${10 + j()}, ${j()} ${115 + j()}`,
      'Z',
    ].join(' ');
  }, [boil]);

  const diamondStarPath = React.useMemo(() => {
    const r = seededRandom(144 + boil);
    const j = () => (r() - 0.5) * 2.2;
    return `M ${0 + j()} ${-135 + j()} L ${42 + j()} ${-42 + j()} L ${135 + j()} ${0 + j()} L ${42 + j()} ${42 + j()} L ${0 + j()} ${135 + j()} L ${-42 + j()} ${42 + j()} L ${-135 + j()} ${0 + j()} L ${-42 + j()} ${-42 + j()} Z`;
  }, [boil]);

  const sparks = React.useMemo(() => {
    const r = seededRandom(1234);
    return Array.from({ length: 14 }, (_, i) => ({
      dx: (r() - 0.5) * 140,
      speed: 1.2 + r() * 1.4,
      delay: i * 10,
      size: 2.2 + r() * 2.5,
      gold: i % 2 === 0,
    }));
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, opacity }}>
      <MonoTag
        text={spec.pivotTitle}
        x={540}
        y={310}
        opacity={interpolate(
          frame,
          [liftStart - 50, liftStart - 25, liftStart - 5, liftStart + 25],
          [0, 0.9, 0.9, 0],
          { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
        )}
        color={NUR_THEME.gold}
        size={19}
      />

      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <g opacity={1 - easedLift * 0.75}>
          <SketchPath
            d={sketchSegment(110, cy, cx - 220 * scale, cy, 601 + boil, 1.2, 8)}
            progress={drawProg}
            color={NUR_THEME.goldGlow}
            strokeWidth={1.6}
          />
          <SketchPath
            d={sketchSegment(970, cy, cx + 220 * scale, cy, 602 + boil, 1.2, 8)}
            progress={drawProg}
            color={NUR_THEME.goldGlow}
            strokeWidth={1.6}
          />
        </g>

        <g transform={`translate(${cx}, ${cy}) scale(${scale})`}>
          <g transform={`rotate(${frame * 0.28})`}>
            <SketchPath
              d={sketchCirclePath(0, 0, 225, 610, 1.0, 48)}
              progress={drawProg}
              color={NUR_THEME.gold}
              strokeWidth={1.7}
              opacity={0.45 * drawProg}
              dashed="6 10"
            />
          </g>
          <g transform={`rotate(${-frame * 0.36})`}>
            <SketchPath
              d={sketchCirclePath(0, 0, 275, 611, 1.0, 56)}
              progress={drawProg}
              color={NUR_THEME.emerald}
              strokeWidth={1.4}
              opacity={0.32 * drawProg}
              dashed="3 14"
            />
          </g>

          {(variant === 'heart' || variant === 'scale') && (
            <>
              <SketchPath
                d={heartPath}
                progress={drawProg}
                color={NUR_THEME.goldLight}
                strokeWidth={4.0}
                glowColor={NUR_THEME.goldGlow}
              />
              <SketchPath
                d={heartPath}
                progress={drawProg}
                color={NUR_THEME.ivory}
                strokeWidth={1.5}
                opacity={0.68}
              />
            </>
          )}

          {(variant === 'seed' || variant === 'star' || variant === 'lantern') && (
            <>
              <SketchPath
                d={diamondStarPath}
                progress={drawProg}
                color={NUR_THEME.goldLight}
                strokeWidth={3.6}
                glowColor={NUR_THEME.goldGlow}
              />
              <SketchPath
                d={sketchCirclePath(0, 0, 95, 612 + boil, 1.2, 32)}
                progress={drawProg}
                color={NUR_THEME.emerald}
                strokeWidth={1.8}
                opacity={0.75}
              />
            </>
          )}

          {drawProg > 0.35 && (
            <g opacity={interpolate(drawProg, [0.35, 1], [0, 1])}>
              <circle
                cx={0}
                cy={variant === 'heart' || variant === 'scale' ? -18 : 0}
                r={(38 + boost * 16) * pulse}
                fill={NUR_THEME.emeraldGlow}
                opacity={0.45 + boost * 0.25}
              />
              <circle
                cx={0}
                cy={variant === 'heart' || variant === 'scale' ? -18 : 0}
                r={(16 + boost * 5) * pulse}
                fill={NUR_THEME.goldLight}
                opacity={0.95}
                style={{ filter: `drop-shadow(0 0 18px ${NUR_THEME.gold})` }}
              />
            </g>
          )}

          {frame >= boostStart &&
            sparks.map((s, idx) => {
              const localT = ((frame - boostStart + s.delay) % 95) / 95;
              const y = -40 - localT * 240 * s.speed;
              const x = s.dx + Math.sin(localT * 6 + idx) * 14;
              const op = Math.sin(localT * Math.PI) * 0.85 * outroFade;
              return (
                <circle
                  key={idx}
                  cx={x}
                  cy={y}
                  r={s.size}
                  fill={s.gold ? NUR_THEME.goldLight : NUR_THEME.emerald}
                  opacity={op}
                />
              );
            })}
        </g>

        {reject1 > 0.01 && (
          <g opacity={reject1}>
            <circle cx={200} cy={445} r={42} fill="none" stroke={NUR_THEME.slateBlue} strokeWidth={2} strokeDasharray="5 5" />
            <line x1={170} y1={415} x2={230} y2={475} stroke={NUR_THEME.slateBlue} strokeWidth={2.4} />
          </g>
        )}
        {reject2 > 0.01 && (
          <g opacity={reject2}>
            <circle cx={880} cy={445} r={42} fill="none" stroke={NUR_THEME.slateBlue} strokeWidth={2} strokeDasharray="5 5" />
            <line x1={850} y1={415} x2={910} y2={475} stroke={NUR_THEME.slateBlue} strokeWidth={2.4} />
          </g>
        )}
      </svg>

      {spec.dismissTags[0] && (
        <MonoTag
          text={`${spec.dismissTags[0]} ×`}
          x={200}
          y={508}
          opacity={reject1}
          color={NUR_THEME.slateBlue}
          size={14}
        />
      )}
      {spec.dismissTags[1] && (
        <MonoTag
          text={`${spec.dismissTags[1]} ×`}
          x={880}
          y={508}
          opacity={reject2}
          color={NUR_THEME.slateBlue}
          size={14}
        />
      )}

      <MonoTag
        text={spec.coreLeftTag}
        x={205}
        y={445}
        opacity={
          interpolate(frame, [boostStart, boostStart + 24], [0, 0.92], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }) * outroFade
        }
        color={NUR_THEME.goldLight}
        size={15}
      />
      <MonoTag
        text={spec.coreRightTag}
        x={875}
        y={445}
        opacity={
          interpolate(frame, [boostStart + 24, boostStart + 48], [0, 0.92], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }) * outroFade
        }
        color={NUR_THEME.emerald}
        size={15}
      />
    </div>
  );
};

/** Archetype 1: 3 Minimalist Surface Pillars -> Dissolve -> Core Crest */
const PillarsToCoreScene: React.FC<ArchetypeSceneProps> = ({ frame, spec, timings }) => {
  const { hookEndFrame } = timings;
  const boil = boilStep(frame, 6);
  const fadeOutEnd = hookEndFrame + 65;

  const sceneOpacity = interpolate(
    frame,
    [0, 12, hookEndFrame + 20, fadeOutEnd],
    [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const scatter = interpolate(frame, [hookEndFrame - 15, hookEndFrame + 55], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const step = Math.max(24, Math.floor((hookEndFrame - 50) / 3));
  const pillars = [
    { x: 185, y: 690, w: 185, h: 330, start: 45, label: spec.hookTags[0], icon: 'crown' },
    { x: 447, y: 580, w: 186, h: 440, start: 45 + step, label: spec.hookTags[1], icon: 'coins' },
    { x: 710, y: 650, w: 185, h: 370, start: 45 + step * 2, label: spec.hookTags[2], icon: 'mirror' },
  ];
  const baseProg = interpolate(frame, [8, 42], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <>
      {frame <= fadeOutEnd + 10 && (
        <div style={{ position: 'absolute', inset: 0, opacity: sceneOpacity }}>
          <MonoTag
            text={spec.hookTitle}
            x={540}
            y={310}
            opacity={interpolate(
              frame,
              [10, 32, hookEndFrame - 15, hookEndFrame + 25],
              [0, 0.85, 0.85, 0],
              { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
            )}
            color={NUR_THEME.slateBlue}
            size={19}
          />
          <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
            <SketchPath
              d={sketchSegment(120, 1045, 960, 1045, 10 + boil, 1.4, 12)}
              progress={baseProg}
              color={NUR_THEME.slateBlueDim}
              strokeWidth={2}
            />
            {pillars.map((p, idx) => {
              const drawProg = interpolate(frame, [p.start, p.start + 26], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              const driftY = scatter * (idx === 1 ? -85 : -52);
              const driftOp = 1 - scatter * 0.88;
              const cx = p.x + p.w / 2;
              const topY = p.y + driftY;

              return (
                <g key={p.label} opacity={driftOp}>
                  <SketchPath
                    d={sketchRectPath(p.x, topY, p.w, p.h, 100 + idx * 17 + boil, 1.9)}
                    progress={drawProg}
                    color={NUR_THEME.slateBlue}
                    strokeWidth={2.4}
                  />
                  <SketchPath
                    d={sketchRectPath(p.x + 2, topY + 2, p.w - 4, p.h - 4, 200 + idx * 17 + boil, 2.2)}
                    progress={drawProg}
                    color={NUR_THEME.ivoryFaint}
                    strokeWidth={1.1}
                    opacity={0.45}
                  />
                  {p.icon === 'crown' && (
                    <SketchPath
                      d={`M ${cx - 38} ${topY + 95} L ${cx - 28} ${topY + 55} L ${cx} ${topY + 80} L ${cx + 28} ${topY + 55} L ${cx + 38} ${topY + 95} Z`}
                      progress={drawProg}
                      color={NUR_THEME.slateBlue}
                      strokeWidth={2.2}
                    />
                  )}
                  {p.icon === 'coins' && (
                    <>
                      <SketchPath
                        d={sketchCirclePath(cx, topY + 75, 28, 301 + boil, 1.5, 24)}
                        progress={drawProg}
                        color={NUR_THEME.slateBlue}
                        strokeWidth={2.2}
                      />
                      <SketchPath
                        d={sketchCirclePath(cx, topY + 120, 28, 302 + boil, 1.5, 24)}
                        progress={drawProg}
                        color={NUR_THEME.slateBlue}
                        strokeWidth={2.0}
                      />
                    </>
                  )}
                  {p.icon === 'mirror' && (
                    <SketchPath
                      d={sketchCirclePath(cx, topY + 90, 34, 401 + boil, 1.7, 28)}
                      progress={drawProg}
                      color={NUR_THEME.slateBlue}
                      strokeWidth={2.2}
                    />
                  )}
                </g>
              );
            })}
            {scatter > 0.02 &&
              Array.from({ length: 28 }, (_, i) => {
                const rand = seededRandom(700 + i);
                return (
                  <circle
                    key={i}
                    cx={180 + rand() * 720 + (rand() - 0.5) * 60 * scatter}
                    cy={560 + rand() * 440 - scatter * (120 + rand() * 150)}
                    r={1.5 + rand() * 2.4}
                    fill={NUR_THEME.slateBlue}
                    opacity={(1 - scatter) * 0.75}
                  />
                );
              })}
          </svg>
          {pillars.map((p) => (
            <MonoTag
              key={p.label}
              text={p.label}
              x={p.x + p.w / 2}
              y={1095}
              opacity={
                interpolate(frame, [p.start + 10, p.start + 24], [0, 0.9], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                }) *
                (1 - scatter)
              }
              color={NUR_THEME.slateBlue}
              size={17}
            />
          ))}
        </div>
      )}
      <LiftedCrestOverlay frame={frame} spec={spec} timings={timings} variant="heart" />
    </>
  );
};

/** Archetype 2: Small Seed -> Concentric Ripples of Good Deeds / Mercy */
const RippleLightScene: React.FC<ArchetypeSceneProps> = ({ frame, spec, timings }) => {
  const { hookEndFrame } = timings;
  const boil = boilStep(frame, 6);
  const fadeOutEnd = hookEndFrame + 60;
  const sceneOpacity = interpolate(frame, [0, 12, hookEndFrame + 15, fadeOutEnd], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const rippleProgress = interpolate(frame, [20, hookEndFrame + 30], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <>
      {frame <= fadeOutEnd + 10 && (
        <div style={{ position: 'absolute', inset: 0, opacity: sceneOpacity }}>
          <MonoTag
            text={spec.hookTitle}
            x={540}
            y={310}
            opacity={interpolate(frame, [10, 30, hookEndFrame - 10, hookEndFrame + 30], [0, 0.85, 0.85, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })}
            color={NUR_THEME.emerald}
            size={19}
          />
          <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
            {[95, 175, 260, 355].map((r, i) => {
              const p = interpolate(rippleProgress, [i * 0.16, Math.min(1, i * 0.16 + 0.45)], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              return (
                <SketchPath
                  key={r}
                  d={sketchCirclePath(540, 790, r, 50 + i + boil, 1.8, 42)}
                  progress={p}
                  color={i % 2 === 0 ? NUR_THEME.gold : NUR_THEME.emerald}
                  strokeWidth={2.4 - i * 0.3}
                  opacity={p * (0.85 - i * 0.16)}
                />
              );
            })}
            <circle
              cx={540}
              cy={790}
              r={18 + Math.sin(frame * 0.15) * 3}
              fill={NUR_THEME.goldLight}
              style={{ filter: `drop-shadow(0 0 22px ${NUR_THEME.gold})` }}
            />
          </svg>
          {spec.hookTags.map((tag, i) => (
            <MonoTag
              key={tag}
              text={tag}
              x={270 + i * 270}
              y={1195}
              opacity={interpolate(frame, [45 + i * 35, 70 + i * 35], [0, 0.88], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })}
              color={i === 1 ? NUR_THEME.goldLight : NUR_THEME.emerald}
              size={16}
            />
          ))}
        </div>
      )}
      <LiftedCrestOverlay frame={frame} spec={spec} timings={timings} variant="seed" />
    </>
  );
};

/** Archetype 3: Tilted Scales -> Balanced Equilibrium */
const BalanceScalesScene: React.FC<ArchetypeSceneProps> = ({ frame, spec, timings }) => {
  const { hookEndFrame } = timings;
  const boil = boilStep(frame, 6);
  const fadeOutEnd = hookEndFrame + 60;
  const sceneOpacity = interpolate(frame, [0, 12, hookEndFrame + 15, fadeOutEnd], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const drawProg = interpolate(frame, [15, 75], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const tiltDeg = interpolate(frame, [60, hookEndFrame], [-14, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <>
      {frame <= fadeOutEnd + 10 && (
        <div style={{ position: 'absolute', inset: 0, opacity: sceneOpacity }}>
          <MonoTag
            text={spec.hookTitle}
            x={540}
            y={310}
            opacity={interpolate(frame, [10, 30, hookEndFrame - 10, hookEndFrame + 30], [0, 0.85, 0.85, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })}
            color={NUR_THEME.gold}
            size={19}
          />
          <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
            <SketchPath
              d={sketchSegment(540, 560, 540, 1020, 11 + boil, 1.3, 10)}
              progress={drawProg}
              color={NUR_THEME.ivoryDim}
              strokeWidth={2.8}
            />
            <SketchPath
              d={sketchSegment(400, 1020, 680, 1020, 12 + boil, 1.3, 6)}
              progress={drawProg}
              color={NUR_THEME.gold}
              strokeWidth={2.6}
            />
            <g transform={`rotate(${tiltDeg} 540 620)`}>
              <SketchPath
                d={sketchSegment(250, 620, 830, 620, 13 + boil, 1.4, 10)}
                progress={drawProg}
                color={NUR_THEME.goldLight}
                strokeWidth={3.0}
              />
              <SketchPath
                d={sketchCirclePath(270, 770, 54, 14 + boil, 1.4, 28)}
                progress={drawProg}
                color={NUR_THEME.slateBlue}
                strokeWidth={2.2}
              />
              <SketchPath
                d={sketchCirclePath(810, 770, 54, 15 + boil, 1.4, 28)}
                progress={drawProg}
                color={NUR_THEME.emerald}
                strokeWidth={2.4}
              />
            </g>
          </svg>
          <MonoTag text={spec.hookTags[0]} x={270} y={880} opacity={drawProg * 0.85} color={NUR_THEME.slateBlue} size={16} />
          <MonoTag text={spec.hookTags[2]} x={810} y={880} opacity={drawProg * 0.85} color={NUR_THEME.emerald} size={16} />
        </div>
      )}
      <LiftedCrestOverlay frame={frame} spec={spec} timings={timings} variant="scale" />
    </>
  );
};

/** Archetype 4: Two Diverging Paths (Jagged Noise vs. Calm Straight Light) */
const TwoPathsScene: React.FC<ArchetypeSceneProps> = ({ frame, spec, timings }) => {
  const { hookEndFrame } = timings;
  const boil = boilStep(frame, 6);
  const fadeOutEnd = hookEndFrame + 60;
  const sceneOpacity = interpolate(frame, [0, 12, hookEndFrame + 15, fadeOutEnd], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pathProg = interpolate(frame, [20, hookEndFrame + 10], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <>
      {frame <= fadeOutEnd + 10 && (
        <div style={{ position: 'absolute', inset: 0, opacity: sceneOpacity }}>
          <MonoTag
            text={spec.hookTitle}
            x={540}
            y={310}
            opacity={interpolate(frame, [10, 30, hookEndFrame - 10, hookEndFrame + 30], [0, 0.85, 0.85, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })}
            color={NUR_THEME.slateBlue}
            size={19}
          />
          <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
            <SketchPath
              d="M 540 1080 L 450 960 L 320 880 L 410 780 L 250 690 L 360 570"
              progress={pathProg}
              color={NUR_THEME.slateBlue}
              strokeWidth={2.4}
              opacity={0.75}
            />
            <SketchPath
              d={sketchSegment(540, 1080, 740, 560, 22 + boil, 1.1, 14)}
              progress={pathProg}
              color={NUR_THEME.goldLight}
              strokeWidth={3.4}
              glowColor={NUR_THEME.goldGlow}
            />
          </svg>
          <MonoTag text={spec.hookTags[0]} x={310} y={530} opacity={pathProg * 0.85} color={NUR_THEME.slateBlue} size={16} />
          <MonoTag text={spec.hookTags[2]} x={740} y={520} opacity={pathProg * 0.95} color={NUR_THEME.goldLight} size={16} />
        </div>
      )}
      <LiftedCrestOverlay frame={frame} spec={spec} timings={timings} variant="star" />
    </>
  );
};

/** Archetype 5: Connected Constellation / Lantern Nodes */
const ChainLanternScene: React.FC<ArchetypeSceneProps> = ({ frame, spec, timings }) => {
  const { hookEndFrame } = timings;
  const boil = boilStep(frame, 6);
  const fadeOutEnd = hookEndFrame + 60;
  const sceneOpacity = interpolate(frame, [0, 12, hookEndFrame + 15, fadeOutEnd], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const nodes = [
    [540, 540],
    [350, 700],
    [730, 700],
    [410, 930],
    [670, 930],
  ];
  const links = [
    [0, 1],
    [0, 2],
    [1, 2],
    [1, 3],
    [2, 4],
    [3, 4],
  ];

  return (
    <>
      {frame <= fadeOutEnd + 10 && (
        <div style={{ position: 'absolute', inset: 0, opacity: sceneOpacity }}>
          <MonoTag
            text={spec.hookTitle}
            x={540}
            y={310}
            opacity={interpolate(frame, [10, 30, hookEndFrame - 10, hookEndFrame + 30], [0, 0.85, 0.85, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })}
            color={NUR_THEME.gold}
            size={19}
          />
          <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
            {links.map(([a, b], i) => {
              const p = interpolate(frame, [25 + i * 20, 65 + i * 20], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              return (
                <SketchPath
                  key={i}
                  d={sketchSegment(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1], 90 + i + boil, 1.3, 6)}
                  progress={p}
                  color={NUR_THEME.gold}
                  strokeWidth={2.2}
                />
              );
            })}
            {nodes.map(([x, y], i) => {
              const op = interpolate(frame, [18 + i * 18, 40 + i * 18], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              return (
                <circle
                  key={i}
                  cx={x}
                  cy={y}
                  r={12}
                  fill={i === 0 ? NUR_THEME.goldLight : NUR_THEME.emerald}
                  opacity={op}
                  style={{ filter: `drop-shadow(0 0 12px ${NUR_THEME.goldGlow})` }}
                />
              );
            })}
          </svg>
        </div>
      )}
      <LiftedCrestOverlay frame={frame} spec={spec} timings={timings} variant="lantern" />
    </>
  );
};

export const ArchetypeVisualLayer: React.FC<ArchetypeSceneProps> = ({
  frame,
  spec,
  timings,
}) => {
  switch (spec.archetype) {
    case 'ripple_light':
      return <RippleLightScene frame={frame} spec={spec} timings={timings} />;
    case 'balance_scales':
      return <BalanceScalesScene frame={frame} spec={spec} timings={timings} />;
    case 'two_paths':
      return <TwoPathsScene frame={frame} spec={spec} timings={timings} />;
    case 'chain_lantern':
      return <ChainLanternScene frame={frame} spec={spec} timings={timings} />;
    case 'pillars_to_core':
    default:
      return <PillarsToCoreScene frame={frame} spec={spec} timings={timings} />;
  }
};
