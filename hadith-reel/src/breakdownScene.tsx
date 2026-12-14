import React, { useEffect, useRef } from 'react';
import { interpolate } from 'remotion';
import {
  ArchitecturalArch3D,
  CinematicCameraStage,
  ElasticVaultLock,
  HarmonicBalanceScale,
  ParticlePhysicsCanvas,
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

    ctx.clearRect(0, 0, 1080, 760);
    const t = clamp01((frame - startFrame) / Math.max(25, endFrame - startFrame));
    const cols = 45;
    const rows = 24;
    const w = 640;
    const h = 300;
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
      height={760}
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
}> = ({ visual, tone, label, clauseIdx, frame, fps, startFrame, endFrame, energy }) => {
  const prog = clamp01((frame - startFrame) / Math.max(24, (endFrame - startFrame) * 0.65));
  const boil = boilStep(frame, 6);
  const color = toneHex(tone);
  const cy = 490;

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <MonoTag
        text={`${String(clauseIdx + 1).padStart(2, '0')} • ${label}`}
        x={540}
        y={292}
        opacity={0.92}
        color={color}
        size={17}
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

      <svg width="1080" height="820" style={{ position: 'absolute', left: 0, top: 0 }}>
        {visual === 'open_flow' && (
          <g>
            {/* Sculpted glowing crescent open-hand chalice releasing golden arcs */}
            <path
              d={`M 365 ${cy + 58} Q 540 ${cy + 132} 715 ${cy + 58}`}
              fill="none"
              stroke={NUR_THEME.goldLight}
              strokeWidth={4}
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 18px ${NUR_THEME.goldGlow})` }}
            />
            <path
              d={`M 415 ${cy + 78} Q 540 ${cy + 148} 665 ${cy + 78}`}
              fill="none"
              stroke={NUR_THEME.emerald}
              strokeWidth={2.2}
              strokeLinecap="round"
              opacity={0.78}
            />
            <circle
              cx={540}
              cy={cy + 30}
              r={38 + energy * 14}
              fill="rgba(255, 224, 138, 0.22)"
              stroke="#FFE08A"
              strokeWidth={2.5}
              style={{ filter: `drop-shadow(0 0 24px ${NUR_THEME.goldGlow})` }}
            />
            {[-120, -60, 0, 60, 120].map((dx, i) => (
              <SketchPath
                key={dx}
                d={`M 540 ${cy - 10} Q ${540 + dx * 0.55} ${cy - 90} ${540 + dx * 1.45} ${cy - 165}`}
                progress={clamp01((prog - i * 0.05) * 1.45)}
                color={i % 2 === 0 ? '#FFE08A' : NUR_THEME.emerald}
                strokeWidth={2.5}
                glowColor={NUR_THEME.goldGlow}
              />
            ))}
          </g>
        )}

        {visual === 'strike_myth' && (
          <g>
            <path
              d={Array.from({ length: 45 }, (_, idx) => {
                const x = 220 + idx * 14;
                const y = cy + Math.sin(idx * 0.7 + frame * 0.35) * (48 + energy * 16);
                return `${idx === 0 ? 'M' : 'L'} ${x} ${y.toFixed(1)}`;
              }).join(' ')}
              fill="none"
              stroke={NUR_THEME.slateBlue}
              strokeWidth={3.2}
            />
            <line
              x1={320}
              y1={cy - 105}
              x2={320 + 440 * prog}
              y2={cy - 105 + 210 * prog}
              stroke="#F87171"
              strokeWidth={4}
              strokeLinecap="round"
            />
          </g>
        )}

        {visual === 'truth_rise' && (
          <g>
            <SketchPath
              d={sketchSegment(190, cy + 40, 890, cy + 40, 88 + boil, 1.0, 10)}
              progress={prog}
              color="#FFE08A"
              strokeWidth={3}
              glowColor={NUR_THEME.goldGlow}
            />
            <g transform={`translate(540, ${cy - 35}) scale(${0.7 + prog * 0.35 + energy * 0.1})`}>
              <circle cx={0} cy={0} r={75} fill={NUR_THEME.goldGlow} opacity={0.35 * prog} />
              <path
                d="M 0 -55 L 18 -18 L 55 0 L 18 18 L 0 55 L -18 18 L -55 0 L -18 -18 Z"
                fill="rgba(255,224,138,0.22)"
                stroke="#FFE08A"
                strokeWidth={2.5}
              />
            </g>
          </g>
        )}

        {visual === 'number_node' && (
          <g transform={`translate(540, ${cy})`}>
            <circle
              cx={0}
              cy={0}
              r={130}
              fill="none"
              stroke="rgba(228,193,115,0.32)"
              strokeWidth={2}
            />
            <circle
              cx={0}
              cy={0}
              r={155}
              fill="none"
              stroke={NUR_THEME.emerald}
              strokeWidth={1.4}
              strokeDasharray="4 10"
              transform={`rotate(${frame * 0.4})`}
            />
            <text
              x={0}
              y={34}
              textAnchor="middle"
              fill="#FFE08A"
              fontSize="112"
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
            {[90, 155, 225].map((r, i) => (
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
              r={20 + energy * 10}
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
}> = ({ text, frame, startFrame, endFrame, highlightWords, tone, fontSize = 54 }) => {
  const hColor = toneHex(tone);
  const tokens = text.split(' ');
  const span = Math.max(18, endFrame - startFrame - 6);

  return (
    <div
      style={{
        fontFamily: "'Cormorant Upright', Georgia, serif",
        fontSize: `${fontSize}px`,
        fontWeight: 700,
        lineHeight: 1.28,
        color: NUR_THEME.ivory,
        textShadow: '0 6px 30px rgba(0,0,0,0.7)',
        textAlign: 'center',
      }}
    >
      {tokens.map((tok, i) => {
        const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
        const isHighlighted = highlightWords.some(
          (h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, ''),
        );
        const wStart = startFrame + (i / Math.max(1, tokens.length)) * span;
        const wOp = interpolate(frame, [wStart, wStart + 7], [0.24, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        const wLift = interpolate(frame, [wStart, wStart + 8], [10, 0], {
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
    [timings.outroStartFrame - 8, timings.outroStartFrame + 18],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  // Impact frames for subtle 3D camera micro-shake
  const impulseFrames: number[] = [];
  for (const cl of plan.clauses) {
    if (cl.visual === 'lock_mirror' || cl.visual === 'strike_myth') {
      impulseFrames.push(cl.startFrame + 10);
    }
  }
  if (plan.simplyStartFrame) {
    impulseFrames.push(plan.simplyStartFrame + 10);
  }

  // Act 1: Hook (0 .. introEndFrame)
  const inAct1 = frame < plan.introEndFrame;
  const act1Op = interpolate(
    frame,
    [0, 8, Math.max(12, plan.introEndFrame - 12), Math.max(14, plan.introEndFrame - 2)],
    [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const partSpring = animSpring(frame, 3, fps, 14);

  // Pivot tag ("OUR PROPHET ﷺ ONCE SAID") between hookEndFrame and hadithStartFrame
  const inPivot =
    hasThreeActs &&
    frame >= Math.max(8, timings.hookEndFrame - 2) &&
    frame < timings.hadithStartFrame - 2;
  const pivotOp = inPivot
    ? interpolate(
        frame,
        [timings.hookEndFrame - 2, timings.hookEndFrame + 6, timings.hadithStartFrame - 11, timings.hadithStartFrame - 2],
        [0, 1, 1, 0],
        { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
      )
    : 0;

  // Act 2: Verbatim Hadith Clause-by-Clause
  const activeClauseIdx = plan.clauses.findIndex(
    (c) => frame >= c.startFrame - 2 && frame < c.endFrame + 2,
  );
  const activeClause = activeClauseIdx >= 0 ? plan.clauses[activeClauseIdx] : null;
  const inAct2 = Boolean(activeClause) && (!hasThreeActs || frame < (plan.simplyStartFrame ?? 99999));

  // Act 3: "To say it simply..." 3D Portal Breakdown (when simplyBeats are supplied)
  const simplyStart = plan.simplyStartFrame ?? plan.summaryStartFrame;
  const act3Enter = Math.min(simplyStart - 4, (plan.clauses[plan.clauses.length - 1]?.endFrame ?? simplyStart) + 1);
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

  // Dynamic 3D door opening angle across Act 3 beats:
  // beat 0 ("open hands invite open doors") swings open 0.12 -> 0.86
  // beat 1 ("Hold back out of fear") shuts inward 0.86 -> 0.14
  // beat 2 ("Give freely / never runs out") bursts wide open 0.14 -> 1.0
  let doorOpen = 0.86;
  if (inAct3 && activeSimply) {
    const bProg = clamp01((frame - activeSimply.startFrame) / Math.max(14, (activeSimply.endFrame - activeSimply.startFrame) * 0.48));
    if (activeSimplyIdx === 0) {
      doorOpen = 0.12 + bProg * 0.74;
    } else if (activeSimplyIdx === 1 && activeSimply.visual === 'lock_mirror') {
      doorOpen = 0.86 - bProg * 0.72;
    } else {
      doorOpen = 0.14 + bProg * 0.86;
    }
  }

  // Legacy Fallback Summary Card (when simplyBeats is not populated)
  const inLegacySummary = !hasThreeActs && frame >= plan.summaryStartFrame - 2;
  const legacySummaryOp = inLegacySummary
    ? interpolate(frame, [plan.summaryStartFrame - 2, plan.summaryStartFrame + 10], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      }) * outroFade
    : 0;
  const fullTokens = spec.hadithText.split(' ');
  const goldList = plan.goldWords ?? spec.emphasisWords;
  const blueList = plan.blueWords ?? [];

  return (
    <CinematicCameraStage frame={frame} impulseFrames={impulseFrames}>
      <div style={{ position: 'absolute', inset: 0, opacity: outroFade, pointerEvents: 'none' }}>
        {/* Persistent Series Label */}
        <MonoTag
          text={`${plan.seriesTitle} • PART ${String(plan.partNumber).padStart(2, '0')}`}
          x={540}
          y={202}
          opacity={0.82}
          color={NUR_THEME.gold}
          size={15}
        />

        {/* ACT 1: RELATABLE INSIGHT HOOK + RIZQ PARTICLE FOUNTAIN */}
        {inAct1 && (
          <div style={{ position: 'absolute', inset: 0, opacity: act1Op }}>
            <ParticlePhysicsCanvas
              mode="vortex_loop"
              frame={frame}
              startFrame={0}
              energy={energy}
              centerY={470}
            />

            <div
              style={{
                position: 'absolute',
                top: '262px',
                left: 0,
                right: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}
            >
              <div
                style={{
                  padding: '9px 26px',
                  borderRadius: '999px',
                  border: `1.5px solid ${NUR_THEME.gold}`,
                  background: 'rgba(12, 75, 63, 0.48)',
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '16px',
                  fontWeight: 700,
                  letterSpacing: '0.22em',
                  color: '#FFE08A',
                  transform: `scale(${partSpring})`,
                }}
              >
                PART {String(plan.partNumber).padStart(2, '0')} • {plan.hookSubtitle}
              </div>
            </div>

            <div
              style={{
                position: 'absolute',
                top: '770px',
                left: '84px',
                right: '84px',
              }}
            >
              <KineticWordLine
                text={plan.hookHeadline || plan.hookSubtitle}
                frame={frame}
                startFrame={4}
                endFrame={Math.max(40, timings.hookEndFrame - 4)}
                highlightWords={goldList.concat(['Rizq', 'give', 'get', 'more'])}
                tone="gold"
                fontSize={62}
              />
              <div
                style={{
                  marginTop: '24px',
                  textAlign: 'center',
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '15px',
                  letterSpacing: '0.22em',
                  color: NUR_THEME.slateBlue,
                  opacity: interpolate(frame, [10, 24], [0, 0.9], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                }}
              >
                {spec.reference}
              </div>
            </div>
          </div>
        )}

        {/* TRANSITION PIVOT ("OUR PROPHET ﷺ ONCE SAID") */}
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
                fontFamily: "'Cormorant Upright', Georgia, serif",
                fontSize: '54px',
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
                padding: '10px 24px',
                borderRadius: '999px',
                background: 'rgba(12, 75, 63, 0.48)',
                border: `1.5px solid ${NUR_THEME.gold}`,
              }}
            >
              <span style={{ color: NUR_THEME.emerald, fontWeight: 900 }}>✓</span>
              <span
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '16px',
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

        {/* ACT 2: VERBATIM HADITH CLAUSE-BY-CLAUSE + PHYSICS VISUALS */}
        {inAct2 && activeClause && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: interpolate(
                frame,
                [
                  activeClause.startFrame - 2,
                  activeClause.startFrame + 8,
                  activeClause.endFrame - 6,
                  activeClause.endFrame + 2,
                ],
                [0, 1, 1, 0],
                { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
              ),
            }}
          >
            {/* Subtle citation badge */}
            <div
              style={{
                position: 'absolute',
                top: '238px',
                left: 0,
                right: 0,
                display: 'flex',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '6px 18px',
                  borderRadius: '999px',
                  background: 'rgba(12, 75, 63, 0.42)',
                  border: `1px solid rgba(228,193,115,0.45)`,
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '13px',
                  letterSpacing: '0.16em',
                  color: '#FFE08A',
                }}
              >
                <span style={{ color: NUR_THEME.emerald }}>✓</span>
                <span>{spec.reference}</span>
              </div>
            </div>

            {plan.arabicExcerpt && (
              <div
                dir="rtl"
                style={{
                  position: 'absolute',
                  top: '1155px',
                  left: '90px',
                  right: '90px',
                  textAlign: 'center',
                  fontFamily: "'Amiri', Georgia, serif",
                  fontSize: '30px',
                  lineHeight: 1.5,
                  color: 'rgba(255, 224, 138, 0.36)',
                }}
              >
                {plan.arabicExcerpt}
              </div>
            )}

            <ClauseVisualGraphic
              visual={activeClause.visual}
              tone={activeClause.tone}
              label={activeClause.label}
              clauseIdx={activeClauseIdx}
              frame={frame}
              fps={fps}
              startFrame={activeClause.startFrame}
              endFrame={activeClause.endFrame}
              energy={energy}
            />

            <div
              style={{
                position: 'absolute',
                top: '760px',
                left: '86px',
                right: '86px',
              }}
            >
              <KineticWordLine
                text={activeClause.text}
                frame={frame}
                startFrame={activeClause.startFrame}
                endFrame={activeClause.endFrame}
                highlightWords={activeClause.highlightWords}
                tone={activeClause.tone}
                fontSize={activeClause.text.length > 75 ? 48 : 56}
              />
            </div>
          </div>
        )}

        {/* ACT 3: "TO SAY IT SIMPLY..." 3D ARCHITECTURAL PORTAL + TAKEAWAY */}
        {inAct3 && activeSimply && (
          <div style={{ position: 'absolute', inset: 0, opacity: act3Op }}>
            <MonoTag
              text="TO SAY IT SIMPLY"
              x={540}
              y={246}
              opacity={0.94}
              color={NUR_THEME.emerald}
              size={17}
            />

            <ParticlePhysicsCanvas
              mode="portal_surge"
              frame={frame}
              startFrame={simplyStart}
              energy={energy}
              centerY={510}
            />

            <ArchitecturalArch3D
              frame={frame}
              fps={fps}
              startFrame={simplyStart}
              energy={energy}
              openProgress={doorOpen}
            />

            <div
              key={activeSimplyIdx}
              style={{
                position: 'absolute',
                top: '835px',
                left: '84px',
                right: '84px',
                opacity: interpolate(
                  frame,
                  [
                    activeSimply.startFrame - 2,
                    activeSimply.startFrame + 8,
                    activeSimply.endFrame - 5,
                    activeSimply.endFrame + 2,
                  ],
                  [0, 1, 1, activeSimplyIdx === simplyBeats.length - 1 ? 1 : 0],
                  { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
                ),
              }}
            >
              <div
                style={{
                  textAlign: 'center',
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '15px',
                  fontWeight: 700,
                  letterSpacing: '0.22em',
                  color: toneHex(activeSimply.tone),
                  marginBottom: '18px',
                }}
              >
                {activeSimply.label}
              </div>

              <KineticWordLine
                text={activeSimply.text}
                frame={frame}
                startFrame={activeSimply.startFrame}
                endFrame={activeSimply.endFrame}
                highlightWords={activeSimply.highlightWords ?? goldList}
                tone={activeSimply.tone}
                fontSize={52}
              />
            </div>

            {/* Follow for Part XX badge */}
            <div
              style={{
                position: 'absolute',
                top: '1220px',
                left: 0,
                right: 0,
                display: 'flex',
                justifyContent: 'center',
                opacity: interpolate(
                  frame,
                  [Math.max(simplyStart + 15, timings.outroStartFrame - 55), Math.max(simplyStart + 28, timings.outroStartFrame - 40)],
                  [0, 1],
                  { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
                ),
              }}
            >
              <div
                style={{
                  padding: '12px 28px',
                  borderRadius: '999px',
                  background: 'rgba(12, 75, 63, 0.52)',
                  border: `1.5px solid ${NUR_THEME.gold}`,
                  boxShadow: `0 0 28px ${NUR_THEME.emeraldGlow}`,
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '16px',
                  fontWeight: 700,
                  letterSpacing: '0.18em',
                  color: '#FFE08A',
                }}
              >
                {plan.followTag || `FOLLOW FOR PART ${String(plan.partNumber + 1).padStart(2, '0')} • ${spec.reference}`}
              </div>
            </div>
          </div>
        )}

        {/* LEGACY FALLBACK SUMMARY CARD (for backward-compatible specs without simplyBeats) */}
        {inLegacySummary && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: legacySummaryOp,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '240px 88px 340px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                fontFamily: "'Cormorant Upright', Georgia, serif",
                fontWeight: 700,
                fontSize: spec.hadithText.length > 155 ? '42px' : '48px',
                lineHeight: 1.34,
                color: NUR_THEME.ivory,
                maxWidth: '880px',
              }}
            >
              “
              {fullTokens.map((tok, i) => {
                const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
                const isBlue = blueList.some(
                  (e) => clean === e.toLowerCase().replace(/[^a-z0-9]/g, ''),
                );
                const isGold =
                  !isBlue &&
                  goldList.some((e) => clean === e.toLowerCase().replace(/[^a-z0-9]/g, ''));
                return (
                  <span
                    key={i}
                    style={{
                      color: isBlue
                        ? NUR_THEME.slateBlue
                        : isGold
                          ? '#FFE08A'
                          : NUR_THEME.ivory,
                    }}
                  >
                    {tok}{' '}
                  </span>
                );
              })}
              ”
            </div>
          </div>
        )}
      </div>
    </CinematicCameraStage>
  );
};
