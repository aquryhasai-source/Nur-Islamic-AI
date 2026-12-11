import React from 'react';
import { interpolate, spring } from 'remotion';

/**
 * Color palette derived directly from Nur-Islamic-AI/src/theme.css (html.nur-dark).
 */
export const NUR_THEME = {
  bgDeep: '#060A22',
  bgIndigo: '#0A0F33',
  bgMid: '#0E1F52',
  bgTeal: '#0B3D47',
  bgEmerald: '#0C4B3F',
  ivory: '#F3F1E6',
  ivoryDim: 'rgba(243, 241, 230, 0.76)',
  ivoryFaint: 'rgba(243, 241, 230, 0.48)',
  gold: '#E4C173',
  goldLight: '#FBE9B0',
  goldDeep: '#B8862A',
  goldGlow: 'rgba(228, 193, 115, 0.45)',
  emerald: '#7FDDB9',
  emeraldBright: '#10B981',
  emeraldGlow: 'rgba(127, 221, 185, 0.35)',
  slateBlue: '#7FA8D6',
  slateBlueDim: 'rgba(127, 168, 214, 0.45)',
};

/** Deterministic pseudo-random generator for stable hand-drawn boil & particles. */
export function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Quantized frame index for subtle 6fps hand-drawn line boil effect. */
export function boilStep(frame: number, everyFrames = 5): number {
  return Math.floor(frame / everyFrames);
}

/**
 * Generates slightly organic hand-sketched SVG path jitter between two points.
 * Gives geometric shapes the subtle tactile feel of chalk/ink on dark paper.
 */
export function sketchSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  jitter = 1.6,
  segments = 6,
): string {
  const rand = seededRandom(seed);
  const pts: string[] = [`M ${x1.toFixed(1)} ${y1.toFixed(1)}`];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const x = x1 + (x2 - x1) * t + (rand() - 0.5) * jitter * 2;
    const y = y1 + (y2 - y1) * t + (rand() - 0.5) * jitter * 2;
    pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  pts.push(`L ${x2.toFixed(1)} ${y2.toFixed(1)}`);
  return pts.join(' ');
}

/** Builds a closed hand-sketched rectangle path. */
export function sketchRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  jitter = 1.5,
): string {
  return [
    sketchSegment(x, y, x + w, y, seed + 1, jitter, 5),
    sketchSegment(x + w, y, x + w, y + h, seed + 2, jitter, 6),
    sketchSegment(x + w, y + h, x, y + h, seed + 3, jitter, 5),
    sketchSegment(x, y + h, x, y, seed + 4, jitter, 6),
  ].join(' ');
}

/** Builds a hand-sketched circle/ellipse path using polar perturbation. */
export function sketchCirclePath(
  cx: number,
  cy: number,
  r: number,
  seed: number,
  jitter = 2.0,
  steps = 36,
): string {
  const rand = seededRandom(seed);
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const dr = (rand() - 0.5) * jitter * 2;
    const x = cx + Math.cos(a) * (r + dr);
    const y = cy + Math.sin(a) * (r + dr);
    parts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

/**
 * Reusable minimalist sketched stroke wrapper with progressive draw-on animation.
 */
export const SketchPath: React.FC<{
  d: string;
  progress: number; // 0..1
  color: string;
  strokeWidth?: number;
  opacity?: number;
  pathLength?: number;
  glowColor?: string;
  dashed?: string;
}> = ({
  d,
  progress,
  color,
  strokeWidth = 2.5,
  opacity = 1,
  pathLength = 1000,
  glowColor,
  dashed,
}) => {
  const clamped = Math.max(0, Math.min(1, progress));
  if (clamped <= 0.001 || opacity <= 0.001) return null;

  const dashOffset = pathLength * (1 - clamped);
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={opacity}
      pathLength={pathLength}
      strokeDasharray={dashed ? dashed : pathLength}
      strokeDashoffset={dashed ? undefined : dashOffset}
      style={
        glowColor
          ? { filter: `drop-shadow(0 0 8px ${glowColor})` }
          : undefined
      }
    />
  );
};

/**
 * Monospace micro-label (inspired by the attached sample's technical minimalism).
 */
export const MonoTag: React.FC<{
  text: string;
  x: number;
  y: number;
  opacity: number;
  color?: string;
  align?: 'center' | 'left' | 'right';
  size?: number;
}> = ({
  text,
  x,
  y,
  opacity,
  color = NUR_THEME.slateBlue,
  align = 'center',
  size = 17,
}) => {
  if (opacity <= 0.01) return null;
  const transform =
    align === 'center'
      ? 'translate(-50%, -50%)'
      : align === 'right'
        ? 'translate(-100%, -50%)'
        : 'translate(0, -50%)';
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        transform,
        opacity,
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: `${size}px`,
        fontWeight: 700,
        letterSpacing: '0.18em',
        textTransform: 'uppercase',
        color,
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
      }}
    >
      {text}
    </div>
  );
};

/**
 * Exact NŪR Landing-Page Wordmark (N and R slide inward around Ū + gold shimmer).
 */
export const NurAnimatedWordmark: React.FC<{
  frame: number;
  startFrame: number;
  size?: number;
}> = ({ frame, startFrame, size = 132 }) => {
  const relFrame = Math.max(0, frame - startFrame);
  const slideProgress = interpolate(relFrame, [0, 32], [0, 1], {
    extrapolateRight: 'clamp',
  });
  const eased = Math.sin((slideProgress * Math.PI) / 2);

  const nX = interpolate(eased, [0, 1], [0.83, -0.07]);
  const rX = interpolate(eased, [0, 1], [-0.78, 0.07]);
  const sideOpacity = interpolate(relFrame, [0, 20], [0, 1], {
    extrapolateRight: 'clamp',
  });
  const sideBlur = interpolate(relFrame, [0, 22], [7, 0], {
    extrapolateRight: 'clamp',
  });
  const shimmerPos = interpolate(relFrame, [24, 62], [100, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const letterStyle: React.CSSProperties = {
    position: 'relative',
    display: 'inline-block',
    padding: '0 0.06em',
    margin: '0 -0.06em',
    fontFamily: "'Cormorant Upright', Georgia, serif",
    fontWeight: 700,
    fontStyle: 'normal',
    lineHeight: 1.1,
    letterSpacing: '0.1em',
    background: `linear-gradient(105deg, transparent 0%, transparent 38%, rgba(255,255,255,0.92) 50%, transparent 62%, transparent 100%), linear-gradient(180deg, #FBE9B0 0%, #E4C173 46%, #B8862A 54%, #F0D48E 100%)`,
    backgroundSize: '300% 100%, 100% 100%',
    backgroundPosition: `${shimmerPos}% 0, 0 0`,
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    filter:
      'drop-shadow(10px 7px 7px rgba(0,0,0,0.55)) drop-shadow(0 0 24px rgba(228,193,115,0.42))',
  };

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: `${size}px`,
        position: 'relative',
        userSelect: 'none',
      }}
    >
      <span
        style={{
          ...letterStyle,
          zIndex: 1,
          transform: `translateX(${nX}em)`,
          opacity: sideOpacity,
          filter: `${letterStyle.filter} blur(${sideBlur}px)`,
        }}
      >
        N
      </span>
      <span style={{ ...letterStyle, zIndex: 2 }}>
        U
        <i
          style={{
            position: 'absolute',
            left: '50%',
            top: '0.06em',
            width: '0.46em',
            height: '0.055em',
            marginLeft: '-0.23em',
            borderRadius: '0.05em',
            background: 'linear-gradient(180deg, #FBE9B0 0%, #E4C173 100%)',
            boxShadow: '0 0 10px rgba(228,193,115,0.65)',
            display: 'block',
          }}
        />
      </span>
      <span
        style={{
          ...letterStyle,
          zIndex: 1,
          transform: `translateX(${rX}em)`,
          opacity: sideOpacity,
          filter: `${letterStyle.filter} blur(${sideBlur}px)`,
        }}
      >
        R
      </span>
    </div>
  );
};

/** App background layer: midnight indigo -> teal -> emerald + subtle khatam lattice + film grain. */
export const NurAmbientBackdrop: React.FC<{ frame: number; totalFrames: number }> = ({
  frame,
  totalFrames,
}) => {
  const driftY = interpolate(frame, [0, totalFrames], [0, -160]);
  const grainSeed = boilStep(frame, 3);
  const rand = seededRandom(900 + grainSeed);

  // Subtle chalk/film dust specks (40 points)
  const dust = React.useMemo(() => {
    const r = seededRandom(4242);
    return Array.from({ length: 42 }, (_, idx) => ({
      x: r() * 1080,
      y: r() * 1920,
      size: 1.2 + r() * 2.2,
      alpha: 0.08 + r() * 0.16,
      speed: 0.25 + r() * 0.6,
      phase: idx * 0.7,
    }));
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      {/* App dark theme gradient */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(160deg, #060A22 0%, #0A0F33 28%, #0E1F52 52%, #0B3D47 78%, #0C4B3F 100%)',
        }}
      />

      {/* Soft top-center ambient lift */}
      <div
        style={{
          position: 'absolute',
          top: '-18%',
          left: '15%',
          width: '760px',
          height: '760px',
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(228,193,115,0.12) 0%, transparent 68%)',
          filter: 'blur(90px)',
        }}
      />

      {/* Very subtle khatam geometric background from Landing.jsx */}
      <svg
        style={{
          position: 'absolute',
          left: 0,
          top: `${driftY}px`,
          width: '100%',
          height: '2400px',
          opacity: 0.055,
        }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern id="nurKhatamBg" width="120" height="120" patternUnits="userSpaceOnUse">
            <rect x="30" y="30" width="60" height="60" fill="none" stroke={NUR_THEME.gold} strokeWidth="1" />
            <rect
              x="30"
              y="30"
              width="60"
              height="60"
              fill="none"
              stroke={NUR_THEME.gold}
              strokeWidth="1"
              transform="rotate(45 60 60)"
            />
            <circle cx="60" cy="60" r="12" fill="none" stroke={NUR_THEME.gold} strokeWidth="1" />
            <path
              d="M0 0 L30 30 M120 0 L90 30 M0 120 L30 90 M120 120 L90 90"
              fill="none"
              stroke={NUR_THEME.gold}
              strokeWidth="0.9"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#nurKhatamBg)" />
      </svg>

      {/* Hairline center crosshairs */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '140px',
          bottom: '180px',
          width: '1px',
          background: 'linear-gradient(180deg, transparent, rgba(228,193,115,0.08) 25%, rgba(228,193,115,0.08) 75%, transparent)',
        }}
      />

      {/* Subtle floating dust specks */}
      <svg width="1080" height="1920" style={{ position: 'absolute', inset: 0 }}>
        {dust.map((p, idx) => {
          const y = (p.y - frame * p.speed + 1920) % 1920;
          const x = p.x + Math.sin(frame * 0.02 + p.phase) * 8 + (rand() - 0.5) * 0.2;
          return (
            <circle
              key={idx}
              cx={x}
              cy={y}
              r={p.size}
              fill={idx % 3 === 0 ? NUR_THEME.goldLight : NUR_THEME.ivory}
              opacity={p.alpha}
            />
          );
        })}
      </svg>

      {/* Edge vignette */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse at 50% 48%, transparent 48%, rgba(4, 7, 22, 0.45) 78%, rgba(2, 4, 15, 0.86) 100%)',
        }}
      />
    </div>
  );
};

/**
 * Spring helper bounded cleanly between 0 and 1.
 */
export function animSpring(frame: number, start: number, fps: number, damping = 16): number {
  if (frame < start) return 0;
  return spring({
    frame: frame - start,
    fps,
    config: { damping, stiffness: 110 },
  });
}
