import React, { useEffect, useRef } from 'react';
import { interpolate } from 'remotion';
import {
  ArchitecturalArch3D,
  CinematicCameraStage,
  ElasticVaultLock,
  HarmonicBalanceScale,
  HarmonicPauseOrb,
  ParticlePhysicsCanvas,
  TurbulentWaveCanvas,
} from './cinematicPhysics';
import {
  MonoTag,
  NUR_THEME,
  SketchPath,
  animSpring,
  boilStep,
  seededRandom,
  sketchCirclePath,
  sketchSegment,
} from './storyboardPrimitives';
import {
  BeatTimings,
  BreakdownClause,
  ClauseVisualType,
  HadithBreakdownPlan,
  HadithStoryboardSpec,
} from './types';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function toneHex(tone: BreakdownClause['tone']): string {
  if (tone === 'blue') return NUR_THEME.slateBlue;
  if (tone === 'emerald') return NUR_THEME.emerald;
  return '#FFE08A';
}

const MiniConstellationCanvas: React.FC<{
  frame: number;
  startFrame: number;
  endFrame: number;
  energy: number;
}> = ({ frame, startFrame, endFrame, energy }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 1080, 720);
    const t = clamp01((frame - startFrame) / Math.max(25, endFrame - startFrame));
    const cols = 42;
    const rows = 20;
    const w = 620;
    const h = 250;
    const x0 = (1080 - w) / 2;
    const y0 = 310;
    const sx = w / (cols - 1);
    const sy = h / (rows - 1);
    const scanY = y0 + t * h;

    const rand = seededRandom(7580);
    const targets = new Set<string>();
    for (let i = 0; i < 18; i++) {
      targets.add(`${Math.floor(rand() * rows)},${Math.floor(rand() * cols)}`);
    }

    for (let r = 0; r < rows; r++) {
      const py = y0 + r * sy;
      for (let c = 0; c < cols; c++) {
        const px = x0 + c * sx;
        const hit = targets.has(`${r},${c}`) && py <= scanY + 5;
        if (hit) {
          ctx.fillStyle = `rgba(255, 224, 138, ${0.85 + energy * 0.15})`;
          ctx.beginPath();
          ctx.arc(px, py, 3.6 + energy * 1.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle =
            Math.abs(py - scanY) < 16
              ? 'rgba(163, 194, 232, 0.55)'
              : 'rgba(127, 168, 214, 0.2)';
          ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
        }
      }
    }

    if (t > 0.02 && t < 0.96) {
      const g = ctx.createLinearGradient(x0 - 20, scanY, x0 + w + 20, scanY);
      g.addColorStop(0, 'rgba(228,193,115,0)');
      g.addColorStop(0.5, 'rgba(255,224,138,0.95)');
      g.addColorStop(1, 'rgba(127,221,185,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x0 - 20, scanY);
      ctx.lineTo(x0 + w + 20, scanY);
      ctx.stroke();
    }
  }, [frame, startFrame, endFrame, energy]);

  return (
    <canvas
      ref={ref}
      width={1080}
      height={720}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}
    />
  );
};

const ClauseVisualGraphic: React.FC<{
  visual: ClauseVisualType;
  tone: BreakdownClause['tone'];
  label: string;
  clauseIdx: number;
  frame: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  energy: number;
  showIndex?: boolean;
}> = ({
  visual,
  tone,
  label,
  clauseIdx,
  frame,
  fps,
  startFrame,
  endFrame,
  energy,
  showIndex = true,
}) => {
  const prog = clamp01((frame - startFrame) / Math.max(24, (endFrame - startFrame) * 0.65));
  const boil = boilStep(frame, 6);
  const color = toneHex(tone);
  const cy = 445;

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <MonoTag
        text={showIndex ? `${String(clauseIdx + 1).padStart(2, '0')} • ${label}` : label}
        x={540}
        y={280}
        opacity={0.94}
        color={color}
        size={18}
      />

      {visual === 'rizq_vortex' && (
        <ParticlePhysicsCanvas
          mode="vortex_loop"
          frame={frame}
          startFrame={startFrame}
          energy={energy}
          centerY={cy}
        />
      )}

      {visual === 'open_flow' && (
        <ParticlePhysicsCanvas
          mode="ember_rise"
          frame={frame}
          startFrame={startFrame}
          energy={energy}
          centerY={cy}
        />
      )}

      {visual === 'strike_myth' && (
        <TurbulentWaveCanvas
          mode="turbulent_strike"
          frame={frame}
          startFrame={startFrame}
          energy={energy}
          centerY={cy}
        />
      )}

      {visual === 'truth_rise' && (
        <TurbulentWaveCanvas
          mode="damp_to_still"
          frame={frame}
          startFrame={startFrame}
          energy={energy}
          centerY={cy}
        />
      )}

      {visual === 'constellation_dot' && (
        <MiniConstellationCanvas
          frame={frame}
          startFrame={startFrame}
          endFrame={endFrame}
          energy={energy}
        />
      )}

      {visual === 'measure_cap' && (
        <HarmonicBalanceScale
          frame={frame}
          fps={fps}
          startFrame={startFrame}
          endFrame={endFrame}
          energy={energy}
        />
      )}

      {visual === 'lock_mirror' && (
        <ElasticVaultLock
          frame={frame}
          fps={fps}
          startFrame={startFrame}
          energy={energy}
        />
      )}

      {visual === 'pause_calm' && (
        <HarmonicPauseOrb
          frame={frame}
          startFrame={startFrame}
          energy={energy}
          centerY={cy + 20}
        />
      )}

      <svg width="1080" height="720" style={{ position: 'absolute', left: 0, top: 0 }}>
        {visual === 'open_flow' && (
          <g>
            <path
              d={`M 365 ${cy + 58} Q 540 ${cy + 132} 715 ${cy + 58}`}
              fill="none"
              stroke={NUR_THEME.goldLight}
              strokeWidth={4}
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 18px ${NUR_THEME.goldGlow})` }}
            />
            <circle
              cx={540}
              cy={cy + 26}
              r={34 + energy * 14}
              fill="rgba(255, 224, 138, 0.22)"
              stroke="#FFE08A"
              strokeWidth={2.5}
              style={{ filter: `drop-shadow(0 0 24px ${NUR_THEME.goldGlow})` }}
            />
            {[-120, -60, 0, 60, 120].map((dx, i) => (
              <SketchPath
                key={dx}
                d={`M 540 ${cy - 10} Q ${540 + dx * 0.55} ${cy - 80} ${540 + dx * 1.45} ${cy - 145}`}
                progress={clamp01((prog - i * 0.05) * 1.45)}
                color={i % 2 === 0 ? '#FFE08A' : NUR_THEME.emerald}
                strokeWidth={2.5}
                glowColor={NUR_THEME.goldGlow}
              />
            ))}
          </g>
        )}

        {visual === 'truth_rise' && (
          <g transform={`translate(540, ${cy - 62}) scale(${0.65 + prog * 0.38 + energy * 0.12})`}>
            <path
              d="M 0 -55 L 17 -17 L 55 0 L 17 17 L 0 55 L -17 17 L -55 0 L -17 -17 Z"
              fill="rgba(255,224,138,0.22)"
              stroke="#FFE08A"
              strokeWidth={2.5}
              style={{ filter: `drop-shadow(0 0 20px ${NUR_THEME.goldGlow})` }}
            />
            <circle cx={0} cy={0} r={74} fill="none" stroke={NUR_THEME.emerald} strokeWidth={1.4} opacity={0.55 * prog} />
          </g>
        )}

        {visual === 'number_node' && (
          <g transform={`translate(540, ${cy})`}>
            <circle cx={0} cy={0} r={118} fill="none" stroke="rgba(228,193,115,0.34)" strokeWidth={2} />
            <circle
              cx={0}
              cy={0}
              r={142}
              fill="none"
              stroke={NUR_THEME.emerald}
              strokeWidth={1.5}
              strokeDasharray="4 10"
              transform={`rotate(${frame * 0.4})`}
            />
            <text
              x={0}
              y={32}
              textAnchor="middle"
              fill="#FFE08A"
              fontSize="104"
              fontFamily="Cormorant Upright, Georgia, serif"
              fontWeight="700"
              style={{ filter: `drop-shadow(0 0 24px ${NUR_THEME.goldGlow})` }}
            >
              {String(clauseIdx + 1).padStart(2, '0')}
            </text>
          </g>
        )}

        {visual === 'seed_bloom' && (
          <g>
            {[85, 145, 210].map((r, i) => (
              <SketchPath
                key={r}
                d={sketchCirclePath(540, cy, r + energy * 10, 90 + i + boil, 1.3, 32)}
                progress={clamp01((prog - i * 0.12) * 1.4)}
                color={i % 2 === 0 ? NUR_THEME.emerald : '#FFE08A'}
                strokeWidth={2}
                opacity={0.6 - i * 0.15}
              />
            ))}
            <circle
              cx={540}
              cy={cy}
              r={18 + energy * 10}
              fill="#FFE08A"
              style={{ filter: `drop-shadow(0 0 22px ${NUR_THEME.goldGlow})` }}
            />
          </g>
        )}
      </svg>
    </div>
  );
};

const KineticWordLine: React.FC<{
  text: string;
  frame: number;
  startFrame: number;
  endFrame: number;
  highlightWords: string[];
  tone: BreakdownClause['tone'];
  fontSize?: number;
  baseOpacity?: number;
  wordFrames?: number[];
}> = ({
  text,
  frame,
  startFrame,
  endFrame,
  highlightWords,
  tone,
  fontSize = 58,
  baseOpacity = 0.52,
  wordFrames,
}) => {
  const hColor = toneHex(tone);
  const tokens = text.split(' ');
  const span = Math.max(18, endFrame - startFrame - 6);

  return (
    <div
      style={{
        fontFamily: "'Cormorant Upright', Georgia, serif",
        fontSize: `${fontSize}px`,
        fontWeight: 700,
        lineHeight: 1.26,
        color: NUR_THEME.ivory,
        textShadow: '0 6px 30px rgba(0,0,0,0.72)',
        textAlign: 'center',
      }}
    >
      {tokens.map((tok, i) => {
        const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
        const isHighlighted = highlightWords.some(
          (h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, ''),
        );
        const wStart =
          wordFrames && wordFrames[i] !== undefined
            ? wordFrames[i]
            : startFrame + (i / Math.max(1, tokens.length)) * span;
        const wOp = interpolate(frame, [wStart, wStart + 5], [baseOpacity, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const wLift = interpolate(frame, [wStart, wStart + 6], [7, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              opacity: wOp,
              transform: `translateY(${wLift.toFixed(1)}px)`,
              color: isHighlighted ? hColor : NUR_THEME.ivory,
              textShadow: isHighlighted ? `0 0 26px ${hColor}99` : undefined,
              marginRight: '0.26em',
            }}
          >
            {tok}
          </span>
        );
      })}
    </div>
  );
};

export const HadithBreakdownView: React.FC<{
  frame: number;
  fps: number;
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  plan: HadithBreakdownPlan;
  energy: number;
}> = ({ frame, fps, spec, timings, plan, energy }) => {
  if (frame >= timings.outroStartFrame + 18) return null;

  const hasThreeActs = Boolean(plan.simplyBeats && plan.simplyBeats.length > 0 && plan.simplyStartFrame);
  const outroFade = interpolate(
    frame,
    [timings.outroStartFrame - 8, timings.outroStartFrame + 16],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  // Impact frames for 3D camera impulse shake
  const impulseFrames: number[] = [];
  for (const cl of plan.clauses) {
    if (cl.visual === 'lock_mirror' || cl.visual === 'strike_myth') {
      impulseFrames.push(cl.startFrame + 10);
    }
  }
  if (plan.simplyStartFrame) {
    impulseFrames.push(plan.simplyStartFrame + 10);
  }

  // Act 1: Hook ("Did you know? ...") — start at full opacity so frame 0 is a crisp thumbnail
  const inAct1 = frame < plan.introEndFrame;
  const act1Op = interpolate(
    frame,
    [Math.max(12, plan.introEndFrame - 10), Math.max(14, plan.introEndFrame - 2)],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const hookSpring = animSpring(frame, 0, fps, 14);
  const hookScale = interpolate(hookSpring, [0, 1], [0.88, 1]);

  // Pivot tag ("Our Prophet ﷺ once said")
  const inPivot =
    hasThreeActs &&
    frame >= Math.max(8, timings.hookEndFrame - 2) &&
    frame < timings.hadithStartFrame - 2;
  const pivotOp = inPivot
    ? interpolate(
        frame,
        [timings.hookEndFrame - 2, timings.hookEndFrame + 6, timings.hadithStartFrame - 10, timings.hadithStartFrame - 2],
        [0, 1, 1, 0],
        { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
      )
    : 0;

  // Act 2: Full Verbatim Hadith continuously held from hadithStartFrame through hadithHoldEndFrame
  const act2End = plan.hadithHoldEndFrame ?? plan.clauses[plan.clauses.length - 1]?.endFrame ?? timings.hadithEndFrame;
  const simplyStart = plan.simplyStartFrame ?? plan.summaryStartFrame;
  const act2Cutoff = hasThreeActs ? Math.min(act2End, simplyStart - 2) : act2End;
  const inAct2 = hasThreeActs && frame >= timings.hadithStartFrame - 2 && frame < act2Cutoff;

  const activeClauseIdx = Math.max(
    0,
    plan.clauses.findIndex((c) => frame >= c.startFrame - 2 && frame < c.endFrame + 2),
  );
  const clampedClauseIdx =
    frame >= (plan.clauses[plan.clauses.length - 1]?.startFrame ?? 0)
      ? plan.clauses.length - 1
      : activeClauseIdx;
  const activeClause = plan.clauses[clampedClauseIdx] ?? plan.clauses[0];

  const act2Op = inAct2
    ? interpolate(
        frame,
        [timings.hadithStartFrame - 2, timings.hadithStartFrame + 8, act2Cutoff - 8, act2Cutoff],
        [0, 1, 1, 0],
        { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
      )
    : 0;

  // Act 3: "To say it simply..." 3D Archway Breakdown + Follow CTA
  const act3Enter = Math.min(simplyStart - 2, act2Cutoff);
  const inAct3 = hasThreeActs && frame >= act3Enter;
  const act3Op = inAct3
    ? interpolate(frame, [act3Enter, act3Enter + 9], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      }) * outroFade
    : 0;

  const simplyBeats = plan.simplyBeats ?? [];
  const activeSimplyIdx = simplyBeats.findIndex(
    (b) => frame >= b.startFrame - 2 && frame < b.endFrame + 2,
  );
  const activeSimply =
    activeSimplyIdx >= 0
      ? simplyBeats[activeSimplyIdx]
      : simplyBeats.length > 0 && frame >= simplyBeats[simplyBeats.length - 1].startFrame
        ? simplyBeats[simplyBeats.length - 1]
        : simplyBeats[0] ?? null;

  let doorOpen = 0.86;
  if (inAct3 && activeSimply) {
    const bProg = clamp01(
      (frame - activeSimply.startFrame) /
        Math.max(14, (activeSimply.endFrame - activeSimply.startFrame) * 0.48),
    );
    if (activeSimplyIdx === 0 && (activeSimply.visual === 'strike_myth' || activeSimply.visual === 'lock_mirror')) {
      doorOpen = 0.65 - bProg * 0.52;
    } else if (activeSimplyIdx === 0) {
      doorOpen = 0.14 + bProg * 0.72;
    } else if (activeSimplyIdx === 1 && (activeSimply.visual === 'lock_mirror' || activeSimply.visual === 'strike_myth')) {
      doorOpen = 0.86 - bProg * 0.72;
    } else {
      doorOpen = 0.18 + bProg * 0.82;
    }
  }

  const goldList = plan.goldWords ?? spec.emphasisWords;
  const blueList = plan.blueWords ?? [];
  const hadithFontSize =
    spec.hadithText.length > 170 ? 50 : spec.hadithText.length > 125 ? 56 : 62;

  return (
    <CinematicCameraStage frame={frame} impulseFrames={impulseFrames}>
      <div style={{ position: 'absolute', inset: 0, opacity: outroFade, pointerEvents: 'none' }}>
        {/* Prominent Top Brand Header (NO Part 01/02) */}
        <div
          style={{
            position: 'absolute',
            top: '188px',
            left: 0,
            right: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '18px',
          }}
        >
          <div style={{ width: '56px', height: '1.5px', background: `linear-gradient(90deg, transparent, ${NUR_THEME.gold})` }} />
          <div
            style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '21px',
              fontWeight: 800,
              letterSpacing: '0.26em',
              color: NUR_THEME.goldLight,
              textShadow: `0 0 18px ${NUR_THEME.goldGlow}`,
            }}
          >
            {plan.seriesTitle}
          </div>
          <div style={{ width: '56px', height: '1.5px', background: `linear-gradient(270deg, transparent, ${NUR_THEME.gold})` }} />
        </div>

        {/* ACT 1: "DID YOU KNOW?" HOOK */}
        {inAct1 && (
          <div style={{ position: 'absolute', inset: 0, opacity: act1Op }}>
            <ClauseVisualGraphic
              visual={plan.hookVisual || 'rizq_vortex'}
              tone={plan.hookVisual === 'strike_myth' ? 'blue' : 'gold'}
              label={plan.hookSubtitle}
              clauseIdx={0}
              frame={frame}
              fps={fps}
              startFrame={0}
              endFrame={plan.introEndFrame}
              energy={energy}
              showIndex={false}
            />

            <div
              style={{
                position: 'absolute',
                top: '680px',
                left: 0,
                right: 0,
                display: 'flex',
                justifyContent: 'center',
                transform: `scale(${hookScale})`,
              }}
            >
              <div
                style={{
                  padding: '8px 26px',
                  borderRadius: '999px',
                  background: 'rgba(12, 75, 63, 0.55)',
                  border: `1.5px solid ${NUR_THEME.gold}`,
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '18px',
                  fontWeight: 700,
                  letterSpacing: '0.22em',
                  color: '#FFE08A',
                }}
              >
                DID YOU KNOW?
              </div>
            </div>

            <div style={{ position: 'absolute', top: '755px', left: '78px', right: '78px' }}>
              <KineticWordLine
                text={plan.hookHeadline || plan.hookSubtitle}
                frame={frame}
                startFrame={0}
                endFrame={Math.max(45, timings.hookEndFrame - 4)}
                highlightWords={goldList.concat(['Did', 'you', 'know', 'Rizq', 'strength', 'strong', 'hard'])}
                tone="gold"
                fontSize={62}
                baseOpacity={0.85}
                wordFrames={plan.hookWordFrames}
              />
            </div>
          </div>
        )}

        {/* TRANSITION PIVOT ("Our Prophet ﷺ once said") */}
        {inPivot && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: pivotOp,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0 90px 180px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                // Amiri is listed second so the browser falls back to it for U+FDFA (ﷺ),
                // which Cormorant Upright does not contain.
                fontFamily: "'Cormorant Upright', 'Amiri', Georgia, serif",
                fontSize: '58px',
                fontWeight: 700,
                color: NUR_THEME.ivory,
                textShadow: `0 0 28px ${NUR_THEME.goldGlow}`,
                marginBottom: '26px',
              }}
            >
              {plan.pivotTag || 'Our Prophet ﷺ once said'}
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '10px',
                padding: '10px 26px',
                borderRadius: '999px',
                background: 'rgba(12, 75, 63, 0.5)',
                border: `1.5px solid ${NUR_THEME.gold}`,
              }}
            >
              <span style={{ color: NUR_THEME.emerald, fontWeight: 900 }}>✓</span>
              <span
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '18px',
                  fontWeight: 700,
                  letterSpacing: '0.16em',
                  color: '#FFE08A',
                }}
              >
                {spec.reference}
              </span>
            </div>
          </div>
        )}

        {/* ACT 2: FULL VERBATIM HADITH (LARGE & HELD ON SCREEN) + MORPHING PHYSICS STAGE */}
        {inAct2 && activeClause && (
          <div style={{ position: 'absolute', inset: 0, opacity: act2Op }}>
            <ClauseVisualGraphic
              visual={activeClause.visual}
              tone={activeClause.tone}
              label={activeClause.label}
              clauseIdx={clampedClauseIdx}
              frame={frame}
              fps={fps}
              startFrame={activeClause.startFrame}
              endFrame={activeClause.endFrame}
              energy={energy}
              showIndex={false}
            />

            {/* Full Verbatim Hadith Card — stays crisp & legible across ALL clauses + Hold */}
            <div
              style={{
                position: 'absolute',
                top: '655px',
                left: '60px',
                right: '60px',
                padding: '38px 40px 34px',
                borderRadius: '28px',
                background: 'rgba(6, 10, 34, 0.58)',
                border: '1.5px solid rgba(228, 193, 115, 0.28)',
                boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
                textAlign: 'center',
              }}
            >
              {plan.arabicExcerpt && (
                <div
                  dir="rtl"
                  style={{
                    fontFamily: "'Amiri', Georgia, serif",
                    fontSize: '34px',
                    lineHeight: 1.5,
                    color: 'rgba(255, 224, 138, 0.86)',
                    marginBottom: '20px',
                    textShadow: '0 4px 18px rgba(0,0,0,0.65)',
                  }}
                >
                  {plan.arabicExcerpt}
                </div>
              )}

              <div
                style={{
                  fontFamily: "'Cormorant Upright', Georgia, serif",
                  fontSize: `${hadithFontSize}px`,
                  fontWeight: 700,
                  lineHeight: 1.26,
                  color: NUR_THEME.ivory,
                  textShadow: '0 6px 26px rgba(0,0,0,0.75)',
                }}
              >
                <span style={{ color: NUR_THEME.gold, marginRight: '6px' }}>“</span>
                {plan.clauses.map((cl, cIdx) => {
                  const tokens = cl.text.split(' ');
                  const span = Math.max(18, cl.endFrame - cl.startFrame - 4);
                  const hColor = toneHex(cl.tone);
                  return (
                    <React.Fragment key={cIdx}>
                      {tokens.map((tok, tIdx) => {
                        const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
                        const isBlue =
                          cl.tone === 'blue' &&
                          (cl.highlightWords.some((h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, '')) ||
                            blueList.some((h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, '')));
                        const isGoldOrEmerald =
                          !isBlue &&
                          (cl.highlightWords.some((h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, '')) ||
                            goldList.some((h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, '')));
                        const wStart =
                          cl.wordFrames && cl.wordFrames[tIdx] !== undefined
                            ? cl.wordFrames[tIdx]
                            : cl.startFrame + (tIdx / Math.max(1, tokens.length)) * span;
                        const wOp = interpolate(frame, [wStart, wStart + 5], [0.54, 1], {
                          extrapolateLeft: 'clamp',
                          extrapolateRight: 'clamp',
                        });
                        return (
                          <span
                            key={`${cIdx}-${tIdx}`}
                            style={{
                              opacity: wOp,
                              color: isBlue
                                ? NUR_THEME.slateBlue
                                : isGoldOrEmerald
                                  ? hColor
                                  : NUR_THEME.ivory,
                              textShadow:
                                isBlue || isGoldOrEmerald ? `0 0 24px ${hColor}88` : undefined,
                            }}
                          >
                            {tok}{' '}
                          </span>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
                <span style={{ color: NUR_THEME.gold }}>”</span>
              </div>

              <div
                style={{
                  marginTop: '28px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 26px',
                  borderRadius: '999px',
                  background: 'rgba(12, 75, 63, 0.52)',
                  border: `1.5px solid ${NUR_THEME.gold}`,
                }}
              >
                <span style={{ color: NUR_THEME.emerald, fontSize: '18px', fontWeight: 900 }}>✓</span>
                <span
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '18px',
                    fontWeight: 700,
                    letterSpacing: '0.16em',
                    color: '#FFE08A',
                  }}
                >
                  {spec.reference}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ACT 3: "TO SAY IT SIMPLY..." MATCHED VISUAL + BREAKDOWN + FOLLOW CTA */}
        {inAct3 && activeSimply && (
          <div style={{ position: 'absolute', inset: 0, opacity: act3Op }}>
            <MonoTag
              text="TO SAY IT SIMPLY"
              x={540}
              y={244}
              opacity={0.96}
              color={NUR_THEME.emerald}
              size={20}
            />

            {activeSimply.visual === 'arch_unlock' ? (
              <>
                <ParticlePhysicsCanvas
                  mode="portal_surge"
                  frame={frame}
                  startFrame={simplyStart}
                  energy={energy}
                  centerY={500}
                />
                <ArchitecturalArch3D
                  frame={frame}
                  fps={fps}
                  startFrame={simplyStart}
                  energy={energy}
                  openProgress={doorOpen}
                />
              </>
            ) : (
              <ClauseVisualGraphic
                visual={activeSimply.visual}
                tone={activeSimply.tone}
                label={activeSimply.label}
                clauseIdx={Math.max(0, activeSimplyIdx)}
                frame={frame}
                fps={fps}
                startFrame={activeSimply.startFrame}
                endFrame={activeSimply.endFrame}
                energy={energy}
                showIndex={false}
              />
            )}

            <div
              key={activeSimplyIdx}
              style={{
                position: 'absolute',
                top: activeSimply.visual === 'arch_unlock' ? '815px' : '740px',
                left: '74px',
                right: '74px',
                opacity: interpolate(
                  frame,
                  [
                    activeSimply.startFrame - 2,
                    activeSimply.startFrame + 7,
                    activeSimply.endFrame - 4,
                    activeSimply.endFrame + 2,
                  ],
                  [0, 1, 1, activeSimplyIdx === simplyBeats.length - 1 ? 1 : 0],
                  { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
                ),
              }}
            >
              {activeSimply.visual === 'arch_unlock' && (
                <div
                  style={{
                    textAlign: 'center',
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '17px',
                    fontWeight: 700,
                    letterSpacing: '0.22em',
                    color: toneHex(activeSimply.tone),
                    marginBottom: '16px',
                  }}
                >
                  {activeSimply.label}
                </div>
              )}

              <KineticWordLine
                text={activeSimply.text}
                frame={frame}
                startFrame={activeSimply.startFrame}
                endFrame={activeSimply.endFrame}
                highlightWords={activeSimply.highlightWords ?? goldList}
                tone={activeSimply.tone}
                fontSize={56}
                baseOpacity={0.54}
                wordFrames={activeSimply.wordFrames}
              />
            </div>

            {/* Follow CTA pill — dims softly until spoken, then glows gold */}
            <div
              style={{
                position: 'absolute',
                top: '1185px',
                left: '70px',
                right: '70px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '14px',
                opacity: interpolate(
                  frame,
                  [
                    Math.max(simplyStart + 18, (plan.followStartFrame ?? timings.outroStartFrame - 90) - 18),
                    Math.max(simplyStart + 28, (plan.followStartFrame ?? timings.outroStartFrame - 90) - 2),
                  ],
                  [0, 1],
                  { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
                ),
              }}
            >
              {(() => {
                const fStart = plan.followStartFrame ?? Math.max(simplyStart + 30, timings.outroStartFrame - 90);
                const fActive = frame >= fStart - 4;
                return (
                  <div
                    style={{
                      padding: '15px 34px',
                      borderRadius: '999px',
                      background: fActive ? 'rgba(12, 75, 63, 0.78)' : 'rgba(12, 75, 63, 0.42)',
                      border: `1.8px solid ${fActive ? NUR_THEME.goldLight : NUR_THEME.gold}`,
                      boxShadow: fActive
                        ? `0 0 36px ${NUR_THEME.goldGlow}`
                        : `0 0 18px ${NUR_THEME.emeraldGlow}`,
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: '18px',
                      fontWeight: 700,
                      letterSpacing: '0.14em',
                      color: fActive ? '#FFF3C4' : '#FFE08A',
                      transform: `scale(${fActive ? 1.03 : 1})`,
                      textAlign: 'center',
                    }}
                  >
                    {plan.followTag || 'FOLLOW NŪR ISLAMIC AI • DAILY HADITH BREAKDOWNS'}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    </CinematicCameraStage>
  );
};
