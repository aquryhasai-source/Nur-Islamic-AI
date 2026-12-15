import React, { useEffect, useRef } from 'react';
import { interpolate } from 'remotion';
import {
  MonoTag,
  NUR_THEME,
  SketchPath,
  animSpring,
  boilStep,
  seededRandom,
  sketchCirclePath,
  sketchRectPath,
  sketchSegment,
} from './storyboardPrimitives';
import {
  AdaptiveScenePlan,
  BeatTimings,
  HadithStoryboardSpec,
  SceneItem,
  VisualModule,
} from './types';

interface AdaptiveSceneProps {
  frame: number;
  fps: number;
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  energy: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function toneColor(tone?: SceneItem['tone']): string {
  if (tone === 'blue') return NUR_THEME.slateBlue;
  if (tone === 'emerald') return NUR_THEME.emerald;
  return NUR_THEME.goldLight;
}

/**
 * 2D HTML5 Canvas particle matrix inspired by data-viz Reels:
 * draws ~7,569 micro-dots (representing Sahih al-Bukhari's narrations),
 * sweeps a horizontal scanline, and launches glowing particle arcs upward
 * toward the focal counter/crest.
 */
const ConstellationCanvas: React.FC<{
  frame: number;
  startFrame: number;
  endFrame: number;
  energy: number;
  seedKey: number;
  targetCount: number;
}> = ({ frame, startFrame, endFrame, energy, seedKey, targetCount }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 1080;
    const H = 1920;
    ctx.clearRect(0, 0, W, H);

    const span = Math.max(45, endFrame - startFrame);
    const t = clamp01((frame - startFrame) / span);
    const cols = 87;
    const rows = 87; // 87*87 = 7,569 dots
    const gridSize = 580;
    const x0 = (W - gridSize) / 2;
    const y0 = 640;
    const step = gridSize / (cols - 1);

    // Deterministic highlighted constellation cells
    const rand = seededRandom(seedKey + 77);
    const activeNodes: { r: number; c: number; gold: boolean; delay: number }[] = [];
    const nodeCount = Math.min(36, Math.max(12, targetCount > 100 ? 32 : targetCount * 4));
    for (let i = 0; i < nodeCount; i++) {
      activeNodes.push({
        r: Math.floor(rand() * rows),
        c: Math.floor(rand() * cols),
        gold: i % 3 !== 0,
        delay: rand() * 0.75,
      });
    }
    const activeSet = new Map<string, (typeof activeNodes)[number]>();
    for (const n of activeNodes) activeSet.set(`${n.r},${n.c}`, n);

    const scanY = y0 + t * gridSize;

    // Draw base matrix dots
    for (let r = 0; r < rows; r++) {
      const py = y0 + r * step;
      for (let c = 0; c < cols; c++) {
        const px = x0 + c * step;
        const key = `${r},${c}`;
        const hit = activeSet.get(key);

        if (hit && py <= scanY + 6) {
          ctx.fillStyle = hit.gold ? 'rgba(251, 233, 176, 0.95)' : 'rgba(127, 221, 185, 0.9)';
          ctx.beginPath();
          ctx.arc(px, py, 2.8 + energy * 0.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const nearScan = Math.abs(py - scanY) < 18;
          ctx.fillStyle = nearScan
            ? 'rgba(163, 184, 217, 0.48)'
            : 'rgba(127, 168, 214, 0.16)';
          ctx.fillRect(px - 1, py - 1, 2, 2);
        }
      }
    }

    // Sweeping laser scanline
    if (t > 0.02 && t < 0.96) {
      const grad = ctx.createLinearGradient(x0 - 30, scanY, x0 + gridSize + 30, scanY);
      grad.addColorStop(0, 'rgba(228,193,115,0)');
      grad.addColorStop(0.2, 'rgba(228,193,115,0.55)');
      grad.addColorStop(0.5, 'rgba(251,233,176,0.95)');
      grad.addColorStop(0.8, 'rgba(127,221,185,0.55)');
      grad.addColorStop(1, 'rgba(127,221,185,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x0 - 30, scanY);
      ctx.lineTo(x0 + gridSize + 30, scanY);
      ctx.stroke();
    }

    // Curved glowing particle arcs launching from hit dots toward top focal counter
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const n of activeNodes) {
      const ny = y0 + n.r * step;
      if (ny > scanY) continue;
      const nx = x0 + n.c * step;
      const arcProg = clamp01((scanY - ny) / 220);
      if (arcProg <= 0.02 || arcProg >= 0.99) continue;

      const targetX = n.gold ? 540 : 540 + (nx < 540 ? -120 : 120);
      const targetY = 540;
      const ctrlX = (nx + targetX) * 0.5 + (nx < 540 ? -80 : 80);
      const ctrlY = Math.min(ny, targetY) - 90;

      const curX =
        (1 - arcProg) * (1 - arcProg) * nx +
        2 * (1 - arcProg) * arcProg * ctrlX +
        arcProg * arcProg * targetX;
      const curY =
        (1 - arcProg) * (1 - arcProg) * ny +
        2 * (1 - arcProg) * arcProg * ctrlY +
        arcProg * arcProg * targetY;

      ctx.strokeStyle = n.gold
        ? `rgba(228, 193, 115, ${0.28 * (1 - arcProg)})`
        : `rgba(127, 168, 214, ${0.24 * (1 - arcProg)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(nx, ny);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curX, curY);
      ctx.stroke();

      ctx.fillStyle = n.gold ? 'rgba(251, 233, 176, 0.9)' : 'rgba(163, 210, 255, 0.85)';
      ctx.beginPath();
      ctx.arc(curX, curY, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }, [frame, startFrame, endFrame, energy, seedKey, targetCount]);

  return (
    <canvas
      ref={canvasRef}
      width={1080}
      height={1920}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
    />
  );
};

/** Compact semantic emblem shown above the Hadith quote during Act 3 (never collides with quote). */
const SemanticQuoteCrest: React.FC<{
  frame: number;
  timings: BeatTimings;
  module: VisualModule;
  energy: number;
  chapterLabel?: string;
}> = ({ frame, timings, module, energy, chapterLabel }) => {
  const enterStart = Math.max(0, timings.hadithStartFrame - 24);
  if (frame < enterStart || frame > timings.outroStartFrame + 20) return null;

  const fadeIn = interpolate(frame, [enterStart, enterStart + 24], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const fadeOut = interpolate(
    frame,
    [timings.outroStartFrame - 8, timings.outroStartFrame + 18],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const opacity = Math.min(fadeIn, fadeOut);
  const pulse = 1 + energy * 0.14 + Math.sin(frame * 0.1) * 0.04;

  return (
    <div style={{ position: 'absolute', inset: 0, opacity, pointerEvents: 'none' }}>
      {chapterLabel && (
        <MonoTag
          text={chapterLabel}
          x={540}
          y={235}
          opacity={0.78}
          color={NUR_THEME.gold}
          size={15}
        />
      )}
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <g transform={`translate(540, 325) scale(${pulse})`}>
          <circle
            cx={0}
            cy={0}
            r={54}
            fill="none"
            stroke={NUR_THEME.gold}
            strokeWidth={1.4}
            strokeDasharray="4 8"
            opacity={0.5}
            transform={`rotate(${frame * 0.35})`}
          />
          <circle
            cx={0}
            cy={0}
            r={38}
            fill="none"
            stroke={NUR_THEME.emerald}
            strokeWidth={1.2}
            opacity={0.45}
            transform={`rotate(${-frame * 0.45})`}
          />
          {module === 'storm_to_calm' ? (
            <path
              d="M -30 0 Q -15 -10 0 0 T 30 0"
              fill="none"
              stroke={NUR_THEME.goldLight}
              strokeWidth={2.5}
              strokeLinecap="round"
            />
          ) : module === 'ripple_canopy' ? (
            <>
              <circle cx={0} cy={0} r={10} fill={NUR_THEME.emerald} opacity={0.85} />
              <circle cx={0} cy={0} r={24} fill="none" stroke={NUR_THEME.goldLight} strokeWidth={1.6} />
            </>
          ) : (
            <path
              d="M 0 -22 L 8 -8 L 22 0 L 8 8 L 0 22 L -8 8 L -22 0 L -8 -8 Z"
              fill="rgba(228,193,115,0.2)"
              stroke={NUR_THEME.goldLight}
              strokeWidth={2}
            />
          )}
        </g>
      </svg>
    </div>
  );
};

/** Visual 1: Bukhari 7,580-dot Constellation Scan + Counter Tally */
const ConstellationScanScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 10);
  const fadeOut = interpolate(frame, [end - 22, end + 12], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  if (frame > end + 16) return null;

  const totalCount = plan.counterValue || 7580;
  const countProg = clamp01((frame - 16) / Math.max(40, end - 30));
  const displayed = Math.max(1, Math.round(countProg * totalCount));
  const seedKey = Number(spec.id.replace(/\D/g, '')) || 42;

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: fadeOut, pointerEvents: 'none' }}>
      <MonoTag
        text={plan.chapterLabel || spec.hookTitle}
        x={540}
        y={255}
        opacity={0.85}
        color={NUR_THEME.slateBlue}
        size={17}
      />
      <div
        style={{
          position: 'absolute',
          top: '310px',
          left: '100px',
          right: '100px',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            fontFamily: "'Cormorant Upright', Georgia, serif",
            fontSize: '124px',
            fontWeight: 700,
            lineHeight: 1,
            color: NUR_THEME.goldLight,
            textShadow: `0 0 36px ${NUR_THEME.goldGlow}`,
          }}
        >
          {displayed.toLocaleString()}
        </div>
        <div
          style={{
            marginTop: '10px',
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: '18px',
            letterSpacing: '0.24em',
            color: NUR_THEME.ivoryDim,
            textTransform: 'uppercase',
          }}
        >
          {plan.counterUnit || 'SAHIH AL-BUKHARI NARRATIONS'}
        </div>
      </div>
      <ConstellationCanvas
        frame={frame}
        startFrame={10}
        endFrame={end - 10}
        energy={energy}
        seedKey={seedKey}
        targetCount={totalCount}
      />
    </div>
  );
};

/** Visual 2: Rejection Flip (False Assumption stamped & flipped into Prophetic Truth) */
const RejectionFlipScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  fps,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(95, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const sceneOp = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const flipAt = Math.round(Math.max(48, timings.hookEndFrame * 0.62));
  const stampSpring = animSpring(frame, Math.max(25, flipAt - 18), fps, 14);
  const flipProg = interpolate(frame, [flipAt, flipAt + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const falseLabel = plan.falseBeliefLabel || spec.dismissTags[0] || 'WHAT THE WORLD SEES';
  const truthLabel = plan.truthLabel || spec.coreLeftTag || 'PROPHETIC TRUTH';

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: sceneOp, pointerEvents: 'none' }}>
      <MonoTag
        text={spec.hookTitle}
        x={540}
        y={260}
        opacity={0.85}
        color={flipProg > 0.5 ? NUR_THEME.gold : NUR_THEME.slateBlue}
        size={18}
      />

      {/* False belief card (dims and slides slightly left when stamped) */}
      <div
        style={{
          position: 'absolute',
          left: '150px',
          right: '150px',
          top: '480px',
          padding: '44px 36px',
          borderRadius: '28px',
          border: `1.5px solid rgba(127, 168, 214, ${0.55 - flipProg * 0.3})`,
          background: 'rgba(10, 18, 44, 0.72)',
          textAlign: 'center',
          opacity: 1 - flipProg * 0.55,
          transform: `translateY(${-flipProg * 70}px) scale(${1 - flipProg * 0.1})`,
        }}
      >
        <div
          style={{
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: '15px',
            letterSpacing: '0.22em',
            color: NUR_THEME.slateBlue,
            marginBottom: '12px',
          }}
        >
          COMMON ASSUMPTION
        </div>
        <div
          style={{
            fontFamily: "'Cormorant Upright', Georgia, serif",
            fontSize: '46px',
            fontWeight: 700,
            color: NUR_THEME.ivoryDim,
            textDecoration: stampSpring > 0.65 ? 'line-through' : 'none',
          }}
        >
          {falseLabel}
        </div>
        {stampSpring > 0.05 && (
          <div
            style={{
              display: 'inline-block',
              marginTop: '18px',
              padding: '6px 20px',
              borderRadius: '10px',
              border: `2px solid ${NUR_THEME.slateBlue}`,
              color: NUR_THEME.slateBlue,
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '17px',
              fontWeight: 700,
              letterSpacing: '0.2em',
              transform: `rotate(-6deg) scale(${0.8 + stampSpring * 0.25})`,
              opacity: stampSpring,
            }}
          >
            NOT TRUE MEASURE
          </div>
        )}
      </div>

      {/* Prophetic truth card rising into center */}
      {flipProg > 0.05 && (
        <div
          style={{
            position: 'absolute',
            left: '130px',
            right: '130px',
            top: '760px',
            padding: '50px 38px',
            borderRadius: '30px',
            border: `2px solid ${NUR_THEME.gold}`,
            background: 'rgba(12, 75, 63, 0.42)',
            boxShadow: `0 22px 60px rgba(0,0,0,0.55), 0 0 ${28 + energy * 24}px ${NUR_THEME.goldGlow}`,
            textAlign: 'center',
            opacity: flipProg,
            transform: `translateY(${(1 - flipProg) * 55}px) scale(${0.92 + flipProg * 0.08})`,
          }}
        >
          <div
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '15px',
              letterSpacing: '0.24em',
              color: NUR_THEME.emerald,
              marginBottom: '14px',
            }}
          >
            PROPHETIC REALITY
          </div>
          <div
            style={{
              fontFamily: "'Cormorant Upright', Georgia, serif",
              fontSize: '54px',
              fontWeight: 700,
              color: NUR_THEME.goldLight,
            }}
          >
            {truthLabel}
          </div>
        </div>
      )}
    </div>
  );
};

/** Visual 3: Dual-Color Contrast Split (Slate-Blue vs. Burnished Gold) */
const ContrastSplitScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 14, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const reveal = interpolate(frame, [18, Math.max(60, timings.hookEndFrame)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const left = plan.falseBeliefLabel || spec.coreLeftTag || 'SURFACE';
  const right = plan.truthLabel || spec.coreRightTag || 'ESSENCE';

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag text={spec.hookTitle} x={540} y={260} opacity={0.85} color={NUR_THEME.gold} size={18} />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <SketchPath
          d={sketchSegment(540, 440, 540, 1020, 44, 1.1, 12)}
          progress={reveal}
          color={NUR_THEME.goldGlow}
          strokeWidth={1.8}
          dashed="6 8"
        />
        <circle
          cx={300}
          cy={710}
          r={135 + energy * 10}
          fill="rgba(127, 168, 214, 0.08)"
          stroke={NUR_THEME.slateBlue}
          strokeWidth={2.2}
          opacity={reveal}
        />
        <circle
          cx={780}
          cy={710}
          r={135 + energy * 14}
          fill="rgba(228, 193, 115, 0.12)"
          stroke={NUR_THEME.goldLight}
          strokeWidth={2.6}
          opacity={reveal}
          style={{ filter: `drop-shadow(0 0 22px ${NUR_THEME.goldGlow})` }}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: '150px',
          width: '300px',
          top: '675px',
          textAlign: 'center',
          fontFamily: "'Cormorant Upright', Georgia, serif",
          fontSize: '40px',
          fontWeight: 700,
          color: NUR_THEME.slateBlue,
          opacity: reveal,
        }}
      >
        {left}
      </div>
      <div
        style={{
          position: 'absolute',
          left: '630px',
          width: '300px',
          top: '675px',
          textAlign: 'center',
          fontFamily: "'Cormorant Upright', Georgia, serif",
          fontSize: '40px',
          fontWeight: 700,
          color: NUR_THEME.goldLight,
          opacity: reveal,
        }}
      >
        {right}
      </div>
    </div>
  );
};

/** Visual 4: Editorial Numeral + Orbital Ring + Sequenced Item Pills */
const RadialCounterScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  fps,
  spec,
  timings,
  energy,
  plan,
}) => {
  const isColdOpen = plan.format === 'cold_open';
  const end = isColdOpen ? timings.outroStartFrame - 8 : Math.max(95, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const items = plan.items && plan.items.length > 0
    ? plan.items
    : spec.hookTags.map((t) => ({ label: t, tone: 'gold' as const }));
  const numVal = plan.counterValue ?? items.length;
  const centerY = isColdOpen ? 410 : 620;
  const ringR = isColdOpen ? 120 : 175;
  const cues = plan.cueFrames || [];

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      {!isColdOpen && (
        <MonoTag text={spec.hookTitle} x={540} y={245} opacity={0.85} color={NUR_THEME.gold} size={18} />
      )}
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <g transform={`translate(540, ${centerY})`}>
          <circle
            cx={0}
            cy={0}
            r={ringR}
            fill="none"
            stroke="rgba(228, 193, 115, 0.25)"
            strokeWidth={2}
          />
          {items.map((item, idx) => {
            const angle = -Math.PI / 2 + (idx / Math.max(1, items.length)) * Math.PI * 2;
            const nx = Math.cos(angle) * ringR;
            const ny = Math.sin(angle) * ringR;
            const start = cues[idx] ?? 20 + idx * 24;
            const active = frame >= start ? 1 : 0.22;
            return (
              <circle
                key={idx}
                cx={nx}
                cy={ny}
                r={active > 0.5 ? 11 + energy * 4 : 6}
                fill={active > 0.5 ? toneColor(item.tone) : NUR_THEME.slateBlueDim}
                opacity={active}
                style={
                  active > 0.5
                    ? { filter: `drop-shadow(0 0 12px ${NUR_THEME.goldGlow})` }
                    : undefined
                }
              />
            );
          })}
        </g>
      </svg>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: `${centerY - (isColdOpen ? 56 : 74)}px`,
          textAlign: 'center',
          fontFamily: "'Cormorant Upright', Georgia, serif",
          fontSize: isColdOpen ? '96px' : '132px',
          fontWeight: 700,
          color: NUR_THEME.goldLight,
          lineHeight: 1,
          textShadow: `0 0 32px ${NUR_THEME.goldGlow}`,
        }}
      >
        {String(numVal).padStart(2, '0')}
      </div>

      {!isColdOpen && (
        <div
          style={{
            position: 'absolute',
            top: '870px',
            left: '140px',
            right: '140px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: '16px',
          }}
        >
          {items.slice(0, 5).map((item, idx) => {
            const start = cues[idx] ?? 20 + idx * 24;
            const sp = animSpring(frame, start, fps, 15);
            return (
              <div
                key={idx}
                style={{
                  padding: '14px 26px',
                  borderRadius: '999px',
                  border: `1.5px solid ${toneColor(item.tone)}`,
                  background: 'rgba(10, 15, 51, 0.78)',
                  color: toneColor(item.tone),
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '18px',
                  fontWeight: 700,
                  letterSpacing: '0.16em',
                  opacity: sp,
                  transform: `translateY(${(1 - sp) * 16}px) scale(${0.92 + sp * 0.08})`,
                }}
              >
                {String(idx + 1).padStart(2, '0')} • {item.label}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/** Visual 5: Storm Waveform Damping into Calm Horizon (Anger / Trials / Sabr) */
const StormToCalmScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const calmProg = interpolate(frame, [24, Math.max(70, end - 18)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const amp = (1 - calmProg) * (88 + energy * 25) + calmProg * 3;
  const pts: string[] = [];
  for (let x = 120; x <= 960; x += 14) {
    const t = (x - 120) / 840;
    const wave =
      Math.sin(t * 22 + frame * 0.25) * 0.55 +
      Math.sin(t * 47 - frame * 0.38) * 0.45;
    const y = 740 + wave * amp * Math.sin(t * Math.PI);
    pts.push(`${x === 120 ? 'M' : 'L'} ${x} ${y.toFixed(1)}`);
  }

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag
        text={spec.hookTitle}
        x={540}
        y={260}
        opacity={0.85}
        color={calmProg > 0.55 ? NUR_THEME.gold : NUR_THEME.slateBlue}
        size={18}
      />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <path
          d={pts.join(' ')}
          fill="none"
          stroke={calmProg > 0.55 ? NUR_THEME.goldLight : NUR_THEME.slateBlue}
          strokeWidth={3.5}
          strokeLinecap="round"
          style={{
            filter: `drop-shadow(0 0 18px ${calmProg > 0.55 ? NUR_THEME.goldGlow : NUR_THEME.slateBlueDim})`,
          }}
        />
        <circle
          cx={540}
          cy={740}
          r={16 + calmProg * 28 + energy * 8}
          fill={NUR_THEME.goldLight}
          opacity={calmProg * 0.35}
        />
      </svg>
      <MonoTag
        text={calmProg > 0.55 ? (plan.truthLabel || 'STILLNESS • SABR') : (plan.falseBeliefLabel || 'IMPULSE • HEAT')}
        x={540}
        y={940}
        opacity={0.88}
        color={calmProg > 0.55 ? NUR_THEME.goldLight : NUR_THEME.slateBlue}
        size={18}
      />
    </div>
  );
};

/** Visual 6: Organic Seed -> Branching Canopy & Ripples (Charity / Kindness / Growth) */
const RippleCanopyScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const grow = interpolate(frame, [12, Math.max(70, end - 14)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const boil = boilStep(frame, 6);
  const branches = [
    [540, 880, 540, 660],
    [540, 740, 390, 590],
    [540, 740, 690, 590],
    [540, 660, 460, 520],
    [540, 660, 620, 520],
  ];

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag text={spec.hookTitle} x={540} y={260} opacity={0.85} color={NUR_THEME.emerald} size={18} />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        {[110, 200, 300].map((r, i) => (
          <SketchPath
            key={r}
            d={sketchCirclePath(540, 720, r + energy * 10, 80 + i + boil, 1.5, 36)}
            progress={clamp01((grow - i * 0.15) * 1.4)}
            color={i % 2 === 0 ? NUR_THEME.emerald : NUR_THEME.gold}
            strokeWidth={1.8}
            opacity={0.45 - i * 0.1}
          />
        ))}
        {branches.map(([x1, y1, x2, y2], idx) => (
          <SketchPath
            key={idx}
            d={sketchSegment(x1, y1, x2, y2, 120 + idx + boil, 1.4, 8)}
            progress={clamp01((grow - idx * 0.08) * 1.35)}
            color={NUR_THEME.goldLight}
            strokeWidth={idx === 0 ? 3.2 : 2.2}
            glowColor={NUR_THEME.emeraldGlow}
          />
        ))}
      </svg>
      <MonoTag
        text={plan.truthLabel || 'SMALL ACT • ENDLESS BARAKAH'}
        x={540}
        y={980}
        opacity={grow}
        color={NUR_THEME.emerald}
        size={17}
      />
    </div>
  );
};

/** Visual 7: Hourglass Ebb (Health / Free Time / Fleeting World) */
const HourglassEbbScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const prog = interpolate(frame, [10, Math.max(70, end - 14)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const boil = boilStep(frame, 6);
  const rand = seededRandom(505);
  const grains = Array.from({ length: 16 }, (_, i) => ({
    offset: i * 0.09,
    dx: (rand() - 0.5) * 18,
  }));

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag text={spec.hookTitle} x={540} y={260} opacity={0.85} color={NUR_THEME.gold} size={18} />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <SketchPath
          d="M 410 520 L 670 520 L 540 720 L 670 920 L 410 920 L 540 720 Z"
          progress={clamp01(prog * 1.8)}
          color={NUR_THEME.goldLight}
          strokeWidth={2.8}
          glowColor={NUR_THEME.goldGlow}
        />
        {grains.map((g, idx) => {
          const t = (prog * 2.2 + g.offset) % 1;
          const gy = 720 + t * 185;
          return (
            <circle
              key={idx}
              cx={540 + g.dx * t}
              cy={gy}
              r={2.5 + energy * 1.2}
              fill={NUR_THEME.goldLight}
              opacity={Math.sin(t * Math.PI) * 0.9}
            />
          );
        })}
        <SketchPath
          d={sketchSegment(380, 505, 700, 505, 70 + boil, 1.1, 8)}
          progress={1}
          color={NUR_THEME.slateBlue}
          strokeWidth={2}
        />
        <SketchPath
          d={sketchSegment(380, 935, 700, 935, 71 + boil, 1.1, 8)}
          progress={1}
          color={NUR_THEME.gold}
          strokeWidth={2}
        />
      </svg>
      <MonoTag
        text={plan.truthLabel || 'GUARD WHAT REMAINS'}
        x={540}
        y={1010}
        opacity={prog}
        color={NUR_THEME.goldLight}
        size={17}
      />
    </div>
  );
};

/** Visual 8: Mirror Core (Outer Shell Dissolves -> Inner Sincerity / Niyyah Glows) */
const MirrorCoreScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const prog = interpolate(frame, [14, Math.max(70, end - 16)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const boil = boilStep(frame, 5);

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag text={spec.hookTitle} x={540} y={260} opacity={0.85} color={NUR_THEME.gold} size={18} />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <g opacity={1 - prog * 0.72}>
          <SketchPath
            d={sketchRectPath(340, 520, 400, 400, 300 + boil, 2.2)}
            progress={clamp01(prog * 2)}
            color={NUR_THEME.slateBlue}
            strokeWidth={2.4}
          />
        </g>
        <g transform={`translate(540, 720) scale(${0.5 + prog * 0.55 + energy * 0.08})`}>
          <circle cx={0} cy={0} r={92} fill={NUR_THEME.goldGlow} opacity={prog * 0.45} />
          <path
            d="M 0 -70 L 24 -24 L 70 0 L 24 24 L 0 70 L -24 24 L -70 0 L -24 -24 Z"
            fill="rgba(251, 233, 176, 0.22)"
            stroke={NUR_THEME.goldLight}
            strokeWidth={2.8}
          />
        </g>
      </svg>
      <MonoTag
        text={plan.truthLabel || 'SINCERITY • NIYYAH'}
        x={540}
        y={985}
        opacity={prog}
        color={NUR_THEME.goldLight}
        size={17}
      />
    </div>
  );
};

/** Visual 9: Isnad Chain Beam (Flowing light packets across preserved transmission nodes) */
const IsnadBeamScene: React.FC<AdaptiveSceneProps & { plan: AdaptiveScenePlan }> = ({
  frame,
  spec,
  timings,
  energy,
  plan,
}) => {
  const end = Math.max(90, timings.hadithStartFrame - 8);
  if (frame > end + 15) return null;

  const op = interpolate(frame, [0, 12, end - 18, end + 10], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const prog = interpolate(frame, [10, Math.max(70, end - 12)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const ys = [460, 620, 780, 940];

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: op, pointerEvents: 'none' }}>
      <MonoTag
        text={plan.chapterLabel || spec.hookTitle}
        x={540}
        y={260}
        opacity={0.85}
        color={NUR_THEME.gold}
        size={18}
      />
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        <line
          x1={540}
          y1={460}
          x2={540}
          y2={460 + 480 * prog}
          stroke={NUR_THEME.gold}
          strokeWidth={2.4}
          opacity={0.65}
        />
        {ys.map((y, idx) => {
          const hit = prog >= idx / 3.5;
          return (
            <circle
              key={y}
              cx={540}
              cy={y}
              r={hit ? 14 + energy * 4 : 8}
              fill={hit ? NUR_THEME.goldLight : NUR_THEME.bgIndigo}
              stroke={NUR_THEME.gold}
              strokeWidth={2}
              style={hit ? { filter: `drop-shadow(0 0 14px ${NUR_THEME.goldGlow})` } : undefined}
            />
          );
        })}
        {prog > 0.15 && (
          <circle
            cx={540}
            cy={460 + ((frame * 9) % 480)}
            r={6}
            fill={NUR_THEME.emerald}
            opacity={0.9}
          />
        )}
      </svg>
      <MonoTag
        text={plan.truthLabel || spec.reference}
        x={540}
        y={1020}
        opacity={prog}
        color={NUR_THEME.goldLight}
        size={16}
      />
    </div>
  );
};

export const AdaptiveVisualLayer: React.FC<AdaptiveSceneProps> = (props) => {
  const plan = props.spec.adaptive;
  if (!plan) return null;

  const isColdOpen = plan.format === 'cold_open';
  const showHookVisual = !isColdOpen || plan.visualModule === 'radial_counter';

  return (
    <>
      {showHookVisual && (() => {
        switch (plan.visualModule) {
          case 'constellation_scan':
            return <ConstellationScanScene {...props} plan={plan} />;
          case 'rejection_flip':
            return <RejectionFlipScene {...props} plan={plan} />;
          case 'contrast_split':
            return <ContrastSplitScene {...props} plan={plan} />;
          case 'radial_counter':
            return <RadialCounterScene {...props} plan={plan} />;
          case 'ripple_canopy':
            return <RippleCanopyScene {...props} plan={plan} />;
          case 'storm_to_calm':
            return <StormToCalmScene {...props} plan={plan} />;
          case 'hourglass_ebb':
            return <HourglassEbbScene {...props} plan={plan} />;
          case 'mirror_core':
            return <MirrorCoreScene {...props} plan={plan} />;
          case 'isnad_beam':
          default:
            return <IsnadBeamScene {...props} plan={plan} />;
        }
      })()}

      {!isColdOpen && (
        <SemanticQuoteCrest
          frame={props.frame}
          timings={props.timings}
          module={plan.visualModule}
          energy={props.energy}
          chapterLabel={plan.chapterLabel}
        />
      )}
    </>
  );
};
