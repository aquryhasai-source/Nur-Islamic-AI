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
          ctx.fillStyle = Math.abs(py - scanY) < 16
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
  const springIn = animSpring(frame, startFrame, fps, 15);
  const boil = boilStep(frame, 6);
  const color = toneHex(tone);
  const cy = 480;

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <MonoTag
        text={`${String(clauseIdx + 1).padStart(2, '0')} • ${label}`}
        x={540}
        y={290}
        opacity={0.92}
        color={color}
        size={18}
      />

      {visual === 'constellation_dot' && (
        <MiniConstellationCanvas
          frame={frame}
          startFrame={startFrame}
          endFrame={endFrame}
          energy={energy}
        />
      )}

      <svg width="1080" height="800" style={{ position: 'absolute', left: 0, top: 0 }}>
        {visual === 'open_flow' && (
          <g>
            {/* Left source orb expanding freely outward in golden arcs */}
            <circle
              cx={320}
              cy={cy}
              r={46 + energy * 12}
              fill="rgba(255, 224, 138, 0.16)"
              stroke="#FFE08A"
              strokeWidth={2.5}
              style={{ filter: `drop-shadow(0 0 18px ${NUR_THEME.goldGlow})` }}
            />
            {[-95, -45, 0, 45, 95].map((dy, i) => (
              <SketchPath
                key={dy}
                d={`M 370 ${cy} Q 540 ${cy + dy * 0.7} ${760 + i * 8} ${cy + dy * 1.15}`}
                progress={clamp01((prog - i * 0.07) * 1.4)}
                color={i % 2 === 0 ? '#FFE08A' : NUR_THEME.emerald}
                strokeWidth={2.6}
                glowColor={NUR_THEME.goldGlow}
              />
            ))}
            <circle
              cx={775}
              cy={cy}
              r={58 + prog * 18 + energy * 14}
              fill="rgba(127, 221, 185, 0.12)"
              stroke={NUR_THEME.emerald}
              strokeWidth={2}
              strokeDasharray="6 8"
            />
            <text
              x={775}
              y={cy + 14}
              textAnchor="middle"
              fill={NUR_THEME.emerald}
              fontSize="46"
              fontFamily="Cormorant Upright, Georgia, serif"
              fontWeight="700"
              opacity={prog}
            >
              ∞
            </text>
          </g>
        )}

        {visual === 'measure_cap' && (
          <g>
            {/* Two gauges clamped down by a descending horizontal ceiling */}
            {[360, 720].map((gx, i) => {
              const barH = 190 * (1 - prog * 0.48);
              const barColor = i === 0 ? NUR_THEME.gold : NUR_THEME.slateBlue;
              return (
                <g key={gx}>
                  <rect
                    x={gx - 48}
                    y={580 - barH}
                    width={96}
                    height={barH}
                    rx={14}
                    fill={i === 0 ? 'rgba(228,193,115,0.2)' : 'rgba(127,168,214,0.2)'}
                    stroke={barColor}
                    strokeWidth={2.4}
                  />
                </g>
              );
            })}
            {/* Clamping ceiling bar */}
            <g transform={`translate(0, ${prog * 95})`}>
              <line
                x1={250}
                y1={380}
                x2={830}
                y2={380}
                stroke={NUR_THEME.slateBlue}
                strokeWidth={4}
                strokeLinecap="round"
                style={{ filter: `drop-shadow(0 0 12px ${NUR_THEME.slateBlueDim})` }}
              />
              <polygon points="540,364 526,342 554,342" fill={NUR_THEME.slateBlue} />
            </g>
          </g>
        )}

        {visual === 'lock_mirror' && (
          <g>
            {/* Two symmetrical shields sliding inward and locking */}
            {[-1, 1].map((dir, i) => {
              const offset = (1 - springIn) * 140 * dir;
              const cx = 540 + dir * 135 - offset * 0.4;
              return (
                <g key={i} transform={`translate(${cx}, ${cy})`}>
                  <rect
                    x={-68}
                    y={-72}
                    width={136}
                    height={144}
                    rx={26}
                    fill="rgba(127, 168, 214, 0.14)"
                    stroke={NUR_THEME.slateBlue}
                    strokeWidth={2.6}
                  />
                  <path
                    d="M -26 -8 V -28 A 26 26 0 0 1 26 -28 V -8"
                    fill="none"
                    stroke={NUR_THEME.slateBlue}
                    strokeWidth={3.5}
                  />
                  <rect x={-36} y={-8} width={72} height={54} rx={12} fill="rgba(127,168,214,0.3)" stroke={NUR_THEME.slateBlue} strokeWidth={2.2} />
                  <line x1={-28} y1={-40} x2={28} y2={40} stroke="#F87171" strokeWidth={2.8} opacity={prog} />
                </g>
              );
            })}
          </g>
        )}

        {visual === 'strike_myth' && (
          <g>
            {/* Turbulent wave + diagonal strike */}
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

export const HadithBreakdownView: React.FC<{
  frame: number;
  fps: number;
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  plan: HadithBreakdownPlan;
  energy: number;
}> = ({ frame, fps, spec, timings, plan, energy }) => {
  if (frame >= timings.outroStartFrame + 18) return null;

  const outroFade = interpolate(
    frame,
    [timings.outroStartFrame - 8, timings.outroStartFrame + 18],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  // 1. Intro Episode Beat (0 .. introEndFrame)
  const inIntro = frame < plan.introEndFrame;
  const introOp = interpolate(
    frame,
    [0, 8, Math.max(12, plan.introEndFrame - 12), Math.max(14, plan.introEndFrame - 2)],
    [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const partSpring = animSpring(frame, 4, fps, 14);

  // 2. Active Clause Beat
  const activeClauseIdx = plan.clauses.findIndex(
    (c) => frame >= c.startFrame - 2 && frame < c.endFrame + 2,
  );
  const activeClause = activeClauseIdx >= 0 ? plan.clauses[activeClauseIdx] : null;

  // 3. Summary Anchor Beat (summaryStartFrame .. outroStartFrame)
  const inSummary = frame >= plan.summaryStartFrame - 2;
  const summaryOp =
    interpolate(
      frame,
      [plan.summaryStartFrame - 2, plan.summaryStartFrame + 10],
      [0, 1],
      { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
    ) * outroFade;

  const fullTokens = spec.hadithText.split(' ');
  const goldList = plan.goldWords ?? spec.emphasisWords;
  const blueList = plan.blueWords ?? [];

  return (
    <div style={{ position: 'absolute', inset: 0, opacity: outroFade, pointerEvents: 'none' }}>
      {/* Series Persistent Header */}
      <MonoTag
        text={`${plan.seriesTitle} • PART ${String(plan.partNumber).padStart(2, '0')}`}
        x={540}
        y={205}
        opacity={0.78}
        color={NUR_THEME.gold}
        size={15}
      />

      {/* INTRO EPISODE CARD */}
      {inIntro && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: introOp,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0 90px 160px',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              padding: '10px 28px',
              borderRadius: '999px',
              border: `1.5px solid ${NUR_THEME.gold}`,
              background: 'rgba(12, 75, 63, 0.45)',
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '18px',
              fontWeight: 700,
              letterSpacing: '0.24em',
              color: '#FFE08A',
              marginBottom: '30px',
              transform: `scale(${partSpring})`,
            }}
          >
            PART {String(plan.partNumber).padStart(2, '0')}
          </div>
          <div
            style={{
              fontFamily: "'Cormorant Upright', Georgia, serif",
              fontSize: '72px',
              fontWeight: 700,
              lineHeight: 1.15,
              color: NUR_THEME.ivory,
              maxWidth: '880px',
              textShadow: `0 6px 34px rgba(0,0,0,0.65), 0 0 28px ${NUR_THEME.goldGlow}`,
            }}
          >
            {plan.hookSubtitle}
          </div>
          <div
            style={{
              marginTop: '28px',
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '17px',
              letterSpacing: '0.22em',
              color: NUR_THEME.slateBlue,
            }}
          >
            {spec.reference}
          </div>
        </div>
      )}

      {/* CLAUSE-BY-CLAUSE BREAKDOWN BEATS */}
      {activeClause && !inSummary && (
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

          {/* Active Clause Large Words */}
          <div
            style={{
              position: 'absolute',
              top: '760px',
              left: '86px',
              right: '86px',
              textAlign: 'center',
              fontFamily: "'Cormorant Upright', Georgia, serif",
              fontSize: activeClause.text.length > 75 ? '50px' : '58px',
              fontWeight: 700,
              lineHeight: 1.32,
              color: NUR_THEME.ivory,
              textShadow: '0 6px 30px rgba(0,0,0,0.6)',
            }}
          >
            {activeClause.text.split(' ').map((tok, i, arr) => {
              const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
              const isHighlighted = activeClause.highlightWords.some(
                (h) => clean === h.toLowerCase().replace(/[^a-z0-9]/g, ''),
              );
              const span = Math.max(20, activeClause.endFrame - activeClause.startFrame - 8);
              const wStart = activeClause.startFrame + (i / Math.max(1, arr.length)) * span;
              const wOp = interpolate(frame, [wStart, wStart + 8], [0.28, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              const hColor = toneHex(activeClause.tone);
              return (
                <span
                  key={i}
                  style={{
                    opacity: wOp,
                    color: isHighlighted ? hColor : NUR_THEME.ivory,
                    textShadow: isHighlighted ? `0 0 26px ${hColor}88` : undefined,
                  }}
                >
                  {tok}{' '}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* SUMMARY FULL-HADITH ANCHOR + ARABIC + CITATION */}
      {inSummary && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: summaryOp,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '240px 88px 340px',
            textAlign: 'center',
          }}
        >
          {plan.chapterLabel && (
            <div
              style={{
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: '16px',
                letterSpacing: '0.24em',
                color: NUR_THEME.gold,
                marginBottom: '20px',
                textTransform: 'uppercase',
              }}
            >
              {plan.chapterLabel}
            </div>
          )}

          {plan.arabicExcerpt && (
            <div
              dir="rtl"
              style={{
                fontFamily: "'Amiri', Georgia, serif",
                fontSize: '36px',
                lineHeight: 1.55,
                color: 'rgba(255, 224, 138, 0.9)',
                maxWidth: '860px',
                marginBottom: '28px',
                textShadow: '0 4px 20px rgba(0,0,0,0.65)',
              }}
            >
              {plan.arabicExcerpt}
            </div>
          )}

          <div
            style={{
              fontFamily: "'Cormorant Upright', Georgia, serif",
              fontWeight: 700,
              fontSize: spec.hadithText.length > 155 ? '42px' : '48px',
              lineHeight: 1.34,
              color: NUR_THEME.ivory,
              maxWidth: '880px',
              textShadow: '0 6px 32px rgba(0,0,0,0.6)',
            }}
          >
            <span style={{ color: NUR_THEME.gold, marginRight: '8px' }}>“</span>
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
                    textShadow: isBlue
                      ? '0 0 22px rgba(127, 168, 214, 0.45)'
                      : isGold
                        ? '0 0 24px rgba(255, 224, 138, 0.5)'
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
              marginTop: '44px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '12px',
              padding: '14px 30px',
              borderRadius: '40px',
              background: 'rgba(12, 75, 63, 0.48)',
              border: `1.5px solid ${NUR_THEME.gold}`,
              boxShadow: `0 12px 38px rgba(0, 0, 0, 0.45), 0 0 28px ${NUR_THEME.emeraldGlow}`,
            }}
          >
            <span style={{ color: NUR_THEME.emerald, fontSize: '20px', fontWeight: 900 }}>✓</span>
            <span
              style={{
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: '20px',
                fontWeight: 700,
                letterSpacing: '0.14em',
                color: '#FFE08A',
                textTransform: 'uppercase',
              }}
            >
              {spec.reference}
            </span>
          </div>

          <div
            style={{
              marginTop: '22px',
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '15px',
              letterSpacing: '0.2em',
              color: NUR_THEME.ivoryDim,
            }}
          >
            FOLLOW FOR PART {String(plan.partNumber + 1).padStart(2, '0')}
          </div>
        </div>
      )}
    </div>
  );
};
