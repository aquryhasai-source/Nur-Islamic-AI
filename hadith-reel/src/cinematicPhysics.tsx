import React, { useEffect, useRef } from 'react';
import { interpolate, spring } from 'remotion';
import { NUR_THEME, seededRandom } from './storyboardPrimitives';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Multi-depth cinema backdrop with volumetric light rays, 3D parallax bokeh dust,
 * and subtle organic lens grain so scenes feel shot in depth rather than flat vector.
 */
export const CinematicAtmosphere: React.FC<{
  frame: number;
  totalFrames: number;
  energy: number;
}> = ({ frame, totalFrames, energy }) => {
  const dustRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = dustRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 1080, 1920);
    const rand = seededRandom(2591);

    // 3 depth layers of deterministic 3D-projected bokeh motes
    for (let i = 0; i < 68; i++) {
      const layer = i % 3; // 0 = far, 1 = mid, 2 = near out-of-focus foreground
      const baseX = rand() * 1080;
      const baseY = rand() * 1920;
      const speed = layer === 0 ? 0.35 : layer === 1 ? 0.75 : 1.35;
      const phase = rand() * Math.PI * 2;
      const radius = layer === 0 ? 1.4 + rand() * 1.4 : layer === 1 ? 2.4 + rand() * 2.4 : 5.5 + rand() * 6.5;

      const x = (baseX + Math.sin(frame * 0.014 * speed + phase) * (24 + layer * 18) + 1080) % 1080;
      const y = ((baseY - frame * 0.55 * speed) % 1920 + 1920) % 1920;
      const twinkle = 0.35 + 0.65 * Math.sin(frame * 0.05 + phase);
      const alpha = (layer === 2 ? 0.14 : layer === 1 ? 0.34 : 0.42) * twinkle * (0.85 + energy * 0.35);

      const isGold = i % 4 !== 0;
      const rgb = isGold ? '251, 233, 176' : '127, 221, 185';
      const grad = ctx.createRadialGradient(x, y, 0, x, y, radius * (layer === 2 ? 2.8 : 2.1));
      grad.addColorStop(0, `rgba(${rgb}, ${Math.min(0.85, alpha)})`);
      grad.addColorStop(0.55, `rgba(${rgb}, ${alpha * 0.35})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius * (layer === 2 ? 2.8 : 2.1), 0, Math.PI * 2);
      ctx.fill();
    }
  }, [frame, energy]);

  const rayDrift = Math.sin(frame * 0.015) * 45;
  const ambientPulse = 0.24 + energy * 0.14;
  const progressRatio = clamp01(frame / Math.max(1, totalFrames));

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      {/* Deep midnight obsidian -> emerald base */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `radial-gradient(circle at 50% ${36 - progressRatio * 6}%, rgba(16, 48, 86, 0.85) 0%, ${NUR_THEME.bgDeep} 58%, #030614 100%)`,
        }}
      />

      {/* Emerald subterranean glow anchored low */}
      <div
        style={{
          position: 'absolute',
          left: '-15%',
          right: '-15%',
          bottom: '-12%',
          height: '58%',
          background: `radial-gradient(ellipse at 50% 88%, rgba(12, 75, 63, ${0.42 + energy * 0.18}) 0%, rgba(11, 61, 71, 0.22) 48%, transparent 75%)`,
          filter: 'blur(26px)',
        }}
      />

      {/* Volumetric diagonal golden light beam */}
      <div
        style={{
          position: 'absolute',
          top: '-25%',
          left: `${18 + rayDrift * 0.12}%`,
          width: '64%',
          height: '140%',
          transform: 'rotate(-16deg)',
          background: `linear-gradient(180deg, rgba(228,193,115,${ambientPulse * 0.42}) 0%, rgba(127,221,185,0.08) 52%, transparent 88%)`,
          filter: 'blur(48px)',
        }}
      />

      {/* Subtle architectural geometric lattice texture */}
      <svg
        width="1080"
        height="1920"
        style={{ position: 'absolute', inset: 0, opacity: 0.055 }}
      >
        <defs>
          <pattern id="cinematic-tile" width="120" height="120" patternUnits="userSpaceOnUse">
            <path
              d="M60 0 L120 60 L60 120 L0 60 Z M60 18 L102 60 L60 102 L18 60 Z"
              fill="none"
              stroke={NUR_THEME.gold}
              strokeWidth="0.9"
            />
          </pattern>
        </defs>
        <rect width="1080" height="1920" fill="url(#cinematic-tile)" />
      </svg>

      {/* Depth-of-field bokeh particles */}
      <canvas
        ref={dustRef}
        width={1080}
        height={1920}
        style={{ position: 'absolute', inset: 0 }}
      />

      {/* Subtle cinema lens vignette */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse at 50% 48%, transparent 48%, rgba(2, 4, 14, 0.72) 100%)',
        }}
      />
    </div>
  );
};

/**
 * 3D Camera Rig wrapping foreground scenes with gentle parallax drift, continuous push-in,
 * and damped spring impulse micro-shake on impact cues.
 */
export const CinematicCameraStage: React.FC<{
  frame: number;
  impulseFrames: number[];
  children: React.ReactNode;
}> = ({ frame, impulseFrames, children }) => {
  let shakeX = 0;
  let shakeY = 0;
  let shakeRot = 0;
  for (const tf of impulseFrames) {
    const dt = frame - tf;
    if (dt >= 0 && dt < 22) {
      const decay = Math.exp(-dt * 0.24);
      shakeX += Math.sin(dt * 2.1) * 7.5 * decay;
      shakeY += Math.cos(dt * 2.7) * 5.5 * decay;
      shakeRot += Math.sin(dt * 1.9) * 0.45 * decay;
    }
  }

  const floatX = Math.sin(frame * 0.022) * 4.5;
  const floatY = Math.cos(frame * 0.018) * 5.0;
  const rotY = Math.sin(frame * 0.016) * 1.15;
  const rotX = Math.cos(frame * 0.014) * 0.85;
  const dolly = 1.0 + Math.sin(frame * 0.008) * 0.012;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        perspective: '1400px',
        transformStyle: 'preserve-3d',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transformStyle: 'preserve-3d',
          transform: `translate3d(${(floatX + shakeX).toFixed(2)}px, ${(floatY + shakeY).toFixed(2)}px, 0px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${shakeRot.toFixed(2)}deg) scale(${dolly.toFixed(4)})`,
        }}
      >
        {children}
      </div>
    </div>
  );
};

export type ParticleMode = 'vortex_loop' | 'ember_rise' | 'impact_sparks' | 'portal_surge';

/**
 * Real deterministic particle physics canvas (gravity, air drag, orbital curvature, glow trails).
 */
export const ParticlePhysicsCanvas: React.FC<{
  mode: ParticleMode;
  frame: number;
  startFrame: number;
  energy: number;
  centerY?: number;
}> = ({ mode, frame, startFrame, energy, centerY = 500 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 1080, 960);
    const localF = Math.max(0, frame - startFrame);
    const tSec = localF / 30;
    const rand = seededRandom(mode.length * 997 + startFrame);

    if (mode === 'vortex_loop') {
      // Glowing figure-8 / upward fountain that curls back into infinity halo
      const count = 96;
      for (let i = 0; i < count; i++) {
        const phase = rand();
        const life = (tSec * 0.42 + phase) % 1; // 0..1 continuous cycle
        const dir = i % 2 === 0 ? 1 : -1;
        const spread = 0.65 + rand() * 0.55;

        // Parametric upward burst curving outward and circling back to source
        const theta = life * Math.PI * 2;
        const rx = Math.sin(theta) * (230 * spread) * dir;
        const ry = -Math.sin(life * Math.PI) * (215 * spread) + (1 - Math.cos(theta)) * 42;
        const px = 540 + rx;
        const py = centerY + 60 + ry;

        const prevLife = Math.max(0, life - 0.025);
        const pTheta = prevLife * Math.PI * 2;
        const prevX = 540 + Math.sin(pTheta) * (230 * spread) * dir;
        const prevY = centerY + 60 - Math.sin(prevLife * Math.PI) * (215 * spread) + (1 - Math.cos(pTheta)) * 42;

        const alpha = Math.sin(life * Math.PI) * (0.45 + energy * 0.45);
        const size = (1.8 + (i % 4) * 0.85) * (0.85 + energy * 0.35);
        const isEmerald = i % 5 === 0;
        const strokeCol = isEmerald ? `rgba(127, 221, 185, ${alpha})` : `rgba(255, 224, 138, ${alpha})`;

        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(px, py);
        ctx.stroke();

        ctx.fillStyle = isEmerald ? `rgba(127, 221, 185, ${alpha * 1.1})` : `rgba(255, 244, 200, ${alpha * 1.1})`;
        ctx.beginPath();
        ctx.arc(px, py, size * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }

      // Luminous golden core chalice + outward audio-reactive ripple
      const coreR = 34 + energy * 14;
      const g = ctx.createRadialGradient(540, centerY + 60, 4, 540, centerY + 60, coreR * 2.5);
      g.addColorStop(0, 'rgba(255, 240, 185, 0.95)');
      g.addColorStop(0.35, 'rgba(228, 193, 115, 0.45)');
      g.addColorStop(1, 'rgba(228, 193, 115, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(540, centerY + 60, coreR * 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (mode === 'ember_rise') {
      // Warm golden embers accelerating gently upward with buoyant drift
      const count = 72;
      for (let i = 0; i < count; i++) {
        const seedOffset = rand();
        const life = (tSec * (0.38 + rand() * 0.25) + seedOffset) % 1;
        const vx = (rand() - 0.5) * 180;
        const sway = Math.sin(tSec * 2.8 + i) * 18;
        const px = 540 + vx * life + sway;
        // Buoyancy upward acceleration: y = y0 - v0*t - 0.5*a*t^2
        const py = centerY + 70 - life * 260 - life * life * 90;
        const alpha = (1 - life) * Math.min(1, life * 4) * (0.65 + energy * 0.35);
        const r = (2.2 + rand() * 3.0) * (1 - life * 0.45);

        const grad = ctx.createRadialGradient(px, py, 0, px, py, r * 2.6);
        grad.addColorStop(0, `rgba(255, 232, 165, ${alpha})`);
        grad.addColorStop(0.5, `rgba(228, 193, 115, ${alpha * 0.4})`);
        grad.addColorStop(1, 'rgba(228, 193, 115, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (mode === 'impact_sparks') {
      // Collision burst sparks under gravity + drag after shield lock impact (~frame + 12)
      const impactT = Math.max(0, (localF - 10) / 30);
      if (impactT > 0) {
        const count = 48;
        for (let i = 0; i < count; i++) {
          const angle = rand() * Math.PI * 2;
          const v0 = 140 + rand() * 340;
          const drag = 1 - Math.exp(-impactT * 3.2);
          const px = 540 + Math.cos(angle) * v0 * drag * 0.55;
          const py = centerY + Math.sin(angle) * v0 * drag * 0.55 + 0.5 * 360 * impactT * impactT;
          const alpha = Math.max(0, 1 - impactT * 1.15);
          if (alpha <= 0.02) continue;

          ctx.fillStyle = i % 3 === 0 ? `rgba(248, 113, 113, ${alpha})` : `rgba(255, 224, 138, ${alpha})`;
          ctx.beginPath();
          ctx.arc(px, py, 2.5 + (1 - alpha) * 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (mode === 'portal_surge') {
      // Starlight particles streaming forward out of the open archway toward the viewer
      const count = 88;
      for (let i = 0; i < count; i++) {
        const seedZ = rand();
        const progress = (tSec * (0.45 + rand() * 0.35) + seedZ) % 1;
        const angle = (rand() - 0.5) * Math.PI * 1.15 - Math.PI / 2;
        const speed = 130 + rand() * 310;
        const px = 540 + Math.cos(angle) * speed * progress * (1 + progress * 0.9);
        const py = centerY + 35 + Math.sin(angle) * speed * progress * 0.75 + progress * 120;
        const alpha = Math.sin(progress * Math.PI) * (0.55 + energy * 0.4);
        const r = 1.6 + progress * 4.2;

        const col = i % 4 === 0 ? '127, 221, 185' : '251, 233, 176';
        ctx.fillStyle = `rgba(${col}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [mode, frame, startFrame, energy, centerY]);

  return (
    <canvas
      ref={ref}
      width={1080}
      height={960}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}
    />
  );
};

/**
 * Damped Harmonic Precision Balance Scale + descending emerald-slate limit ceiling.
 */
export const HarmonicBalanceScale: React.FC<{
  frame: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  energy: number;
}> = ({ frame, fps, startFrame, endFrame, energy }) => {
  const localF = Math.max(0, frame - startFrame);
  const tSec = localF / fps;
  const enter = spring({ frame: localF, fps, config: { stiffness: 110, damping: 14, mass: 0.9 } });

  // Damped harmonic tilt: swings dynamically, then settles into restrained tilt
  const tiltDeg = 18 * Math.exp(-tSec * 1.45) * Math.cos(tSec * 5.2) - 5.5 * clamp01(tSec / 1.4);
  const tiltRad = (tiltDeg * Math.PI) / 180;
  const armLen = 195;
  const cx = 540;
  const pivotY = 420;

  const lx = cx - Math.cos(tiltRad) * armLen;
  const ly = pivotY - Math.sin(tiltRad) * armLen;
  const rx = cx + Math.cos(tiltRad) * armLen;
  const ry = pivotY + Math.sin(tiltRad) * armLen;

  const capDrop = interpolate(
    frame,
    [startFrame + 14, Math.min(endFrame - 10, startFrame + 50)],
    [-95, 22],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return (
    <svg
      width="1080"
      height="780"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 32}px)`,
      }}
    >
      <defs>
        <linearGradient id="gold-beam" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={NUR_THEME.goldDeep} />
          <stop offset="50%" stopColor={NUR_THEME.goldLight} />
          <stop offset="100%" stopColor={NUR_THEME.goldDeep} />
        </linearGradient>
      </defs>

      {/* Center pillar */}
      <line x1={cx} y1={pivotY} x2={cx} y2={620} stroke="url(#gold-beam)" strokeWidth="4" />
      <path d={`M ${cx - 65} 620 L ${cx + 65} 620 L ${cx + 42} 604 L ${cx - 42} 604 Z`} fill="rgba(228,193,115,0.22)" stroke={NUR_THEME.gold} strokeWidth="2" />

      {/* Swinging balance beam */}
      <line
        x1={lx}
        y1={ly}
        x2={rx}
        y2={ry}
        stroke="url(#gold-beam)"
        strokeWidth="5.5"
        strokeLinecap="round"
        style={{ filter: `drop-shadow(0 0 12px ${NUR_THEME.goldGlow})` }}
      />
      <circle cx={cx} cy={pivotY} r="12" fill={NUR_THEME.bgDeep} stroke={NUR_THEME.goldLight} strokeWidth="3" />

      {/* Left pan (Giving freely - glowing gold) */}
      <line x1={lx} y1={ly} x2={lx - 38} y2={ly + 96} stroke={NUR_THEME.gold} strokeWidth="1.6" opacity="0.7" />
      <line x1={lx} y1={ly} x2={lx + 38} y2={ly + 96} stroke={NUR_THEME.gold} strokeWidth="1.6" opacity="0.7" />
      <path
        d={`M ${lx - 48} ${ly + 96} Q ${lx} ${ly + 128} ${lx + 48} ${ly + 96} Z`}
        fill="rgba(255, 224, 138, 0.28)"
        stroke="#FFE08A"
        strokeWidth="2.4"
      />
      <circle cx={lx} cy={ly + 82} r={14 + energy * 5} fill="#FFE08A" opacity="0.75" style={{ filter: `drop-shadow(0 0 14px ${NUR_THEME.goldGlow})` }} />

      {/* Right pan (Measured / Limited) */}
      <line x1={rx} y1={ry} x2={rx - 38} y2={ry + 96} stroke={NUR_THEME.slateBlue} strokeWidth="1.6" opacity="0.7" />
      <line x1={rx} y1={ry} x2={rx + 38} y2={ry + 96} stroke={NUR_THEME.slateBlue} strokeWidth="1.6" opacity="0.7" />
      <path
        d={`M ${rx - 48} ${ry + 96} Q ${rx} ${ry + 128} ${rx + 48} ${ry + 96} Z`}
        fill="rgba(127, 168, 214, 0.22)"
        stroke={NUR_THEME.slateBlue}
        strokeWidth="2.4"
      />

      {/* Descending glass/slate Limit Cap above right pan */}
      <g transform={`translate(${rx}, ${ry + 45 + capDrop})`}>
        <rect
          x={-72}
          y={-18}
          width={144}
          height={18}
          rx={6}
          fill="rgba(127, 168, 214, 0.25)"
          stroke={NUR_THEME.slateBlue}
          strokeWidth="2.4"
          style={{ filter: `drop-shadow(0 0 14px ${NUR_THEME.slateBlueDim})` }}
        />
        <line x1={-60} y1={0} x2={60} y2={0} stroke="#A8D0FF" strokeWidth="2" opacity="0.85" />
      </g>
    </svg>
  );
};

/**
 * Elastic Collision Vault Shields (slams inward with shockwave ring + tangential sparks).
 */
export const ElasticVaultLock: React.FC<{
  frame: number;
  fps: number;
  startFrame: number;
  energy: number;
}> = ({ frame, fps, startFrame, energy }) => {
  const localF = Math.max(0, frame - startFrame);
  const slamSpring = spring({
    frame: Math.max(0, localF - 3),
    fps,
    config: { stiffness: 210, damping: 15, mass: 1.1 },
  });
  const dist = (1 - slamSpring) * 230 + 68;
  const shockProg = clamp01((localF - 10) / 28);
  const shockR = 40 + shockProg * 230;
  const shockOp = (1 - shockProg) * 0.72;
  const cy = 480;

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <ParticlePhysicsCanvas mode="impact_sparks" frame={frame} startFrame={startFrame} energy={energy} centerY={cy} />
      <svg width="1080" height="820" style={{ position: 'absolute', left: 0, top: 0 }}>
        {shockProg > 0 && shockProg < 1 && (
          <circle
            cx={540}
            cy={cy}
            r={shockR}
            fill="none"
            stroke="#F87171"
            strokeWidth={3.5 * (1 - shockProg)}
            opacity={shockOp}
          />
        )}
        {[-1, 1].map((dir) => {
          const cx = 540 + dir * dist;
          return (
            <g key={dir} transform={`translate(${cx}, ${cy})`}>
              <rect
                x={-66}
                y={-82}
                width={132}
                height={164}
                rx={24}
                fill="rgba(16, 26, 56, 0.85)"
                stroke={NUR_THEME.slateBlue}
                strokeWidth={2.8}
                style={{ filter: 'drop-shadow(0 14px 28px rgba(0,0,0,0.65))' }}
              />
              <rect
                x={-54}
                y={-70}
                width={108}
                height={140}
                rx={16}
                fill="none"
                stroke="rgba(228,193,115,0.35)"
                strokeWidth={1.4}
              />
              {/* Padlock shackle + body */}
              <path
                d="M -22 -10 V -28 A 22 22 0 0 1 22 -28 V -10"
                fill="none"
                stroke={NUR_THEME.gold}
                strokeWidth={3.6}
              />
              <rect
                x={-30}
                y={-10}
                width={60}
                height={46}
                rx={10}
                fill="rgba(228, 193, 115, 0.16)"
                stroke={NUR_THEME.gold}
                strokeWidth={2.2}
              />
              <line
                x1={-26}
                y1={-40}
                x2={26}
                y2={38}
                stroke="#F87171"
                strokeWidth={3.2}
                strokeLinecap="round"
                opacity={clamp01((localF - 9) / 10)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/**
 * True CSS 3D Islamic Pointed Archway with Dual Swinging Filigree Doors & Volumetric God Rays.
 * Swings dynamically with each breakdown cue (open -> brief caution -> wide radiant open).
 */
export const ArchitecturalArch3D: React.FC<{
  frame: number;
  fps: number;
  startFrame: number;
  energy: number;
  openProgress: number; // 0 = closed, 1 = wide radiant open
}> = ({ frame, fps, startFrame, energy, openProgress }) => {
  const enterSpring = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { stiffness: 95, damping: 16, mass: 1.0 },
  });

  const doorAngle = 4 + openProgress * 78; // degrees rotated outward into 3D space
  const glowIntensity = 0.25 + openProgress * 0.72 + energy * 0.18;

  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '260px',
        width: '440px',
        height: '520px',
        marginLeft: '-220px',
        perspective: '1100px',
        transformStyle: 'preserve-3d',
        opacity: enterSpring,
        transform: `scale(${0.86 + enterSpring * 0.14})`,
        pointerEvents: 'none',
      }}
    >
      {/* Volumetric Radiant Interior Horizon */}
      <div
        style={{
          position: 'absolute',
          left: '48px',
          right: '48px',
          top: '54px',
          bottom: '28px',
          borderRadius: '180px 180px 12px 12px',
          background: `radial-gradient(ellipse at 50% 62%, rgba(255, 240, 185, ${Math.min(0.95, glowIntensity)}) 0%, rgba(228, 193, 115, ${glowIntensity * 0.55}) 38%, rgba(16, 185, 129, ${glowIntensity * 0.28}) 68%, rgba(6, 10, 34, 0.9) 100%)`,
          boxShadow: `0 0 ${45 + openProgress * 85}px rgba(228, 193, 115, ${glowIntensity * 0.65})`,
          overflow: 'hidden',
        }}
      >
        {/* Inner glowing volumetric rays fanning forward */}
        <div
          style={{
            position: 'absolute',
            inset: '-30%',
            background: `conic-gradient(from 180deg at 50% 65%, transparent 0deg, rgba(255,232,165,${glowIntensity * 0.45}) 20deg, transparent 42deg, rgba(127,221,185,${glowIntensity * 0.3}) 68deg, transparent 90deg)`,
            transform: `scale(${1 + openProgress * 0.25})`,
            filter: 'blur(10px)',
          }}
        />
      </div>

      {/* Archway Stone & Gold Pointed Frame */}
      <svg
        width="440"
        height="520"
        viewBox="0 0 440 520"
        style={{ position: 'absolute', inset: 0, zIndex: 5 }}
      >
        <path
          d="M 48 492 L 48 210 Q 48 92 220 38 Q 392 92 392 210 L 392 492"
          fill="none"
          stroke={NUR_THEME.goldLight}
          strokeWidth="4"
          style={{ filter: `drop-shadow(0 0 14px ${NUR_THEME.goldGlow})` }}
        />
        <path
          d="M 30 498 L 30 205 Q 30 74 220 18 Q 410 74 410 205 L 410 498"
          fill="none"
          stroke="rgba(228,193,115,0.45)"
          strokeWidth="2"
        />
        <line x1="16" y1="496" x2="424" y2="496" stroke={NUR_THEME.gold} strokeWidth="2.5" opacity="0.85" />
      </svg>

      {/* 3D Left & Right Swinging Carved Mashrabiya Doors */}
      <div
        style={{
          position: 'absolute',
          left: '48px',
          top: '175px',
          width: '172px',
          height: '317px',
          transformStyle: 'preserve-3d',
          zIndex: 8,
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: 'left center',
            transform: `rotateY(-${doorAngle.toFixed(2)}deg)`,
            background: 'linear-gradient(135deg, rgba(16, 28, 62, 0.94) 0%, rgba(7, 14, 38, 0.96) 100%)',
            border: `2px solid ${NUR_THEME.gold}`,
            borderRadius: '10px 0 0 6px',
            boxShadow: `inset 0 0 24px rgba(228,193,115,0.22), 8px 0 24px rgba(0,0,0,0.6)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="120" height="240" viewBox="0 0 120 240" opacity="0.72">
            <rect x="8" y="8" width="104" height="224" fill="none" stroke={NUR_THEME.gold} strokeWidth="1.5" />
            <polygon points="60,40 96,120 60,200 24,120" fill="none" stroke={NUR_THEME.goldLight} strokeWidth="1.5" />
            <circle cx="60" cy="120" r="22" fill="none" stroke={NUR_THEME.emerald} strokeWidth="1.5" />
          </svg>
        </div>
      </div>

      <div
        style={{
          position: 'absolute',
          right: '48px',
          top: '175px',
          width: '172px',
          height: '317px',
          transformStyle: 'preserve-3d',
          zIndex: 8,
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: 'right center',
            transform: `rotateY(${doorAngle.toFixed(2)}deg)`,
            background: 'linear-gradient(225deg, rgba(16, 28, 62, 0.94) 0%, rgba(7, 14, 38, 0.96) 100%)',
            border: `2px solid ${NUR_THEME.gold}`,
            borderRadius: '0 10px 6px 0',
            boxShadow: `inset 0 0 24px rgba(228,193,115,0.22), -8px 0 24px rgba(0,0,0,0.6)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="120" height="240" viewBox="0 0 120 240" opacity="0.72">
            <rect x="8" y="8" width="104" height="224" fill="none" stroke={NUR_THEME.gold} strokeWidth="1.5" />
            <polygon points="60,40 96,120 60,200 24,120" fill="none" stroke={NUR_THEME.goldLight} strokeWidth="1.5" />
            <circle cx="60" cy="120" r="22" fill="none" stroke={NUR_THEME.emerald} strokeWidth="1.5" />
          </svg>
        </div>
      </div>
    </div>
  );
};

/**
 * Multi-harmonic turbulent wave physics that either surges & gets struck down (myth/anger)
 * or exponentially damps into golden stillness with a rising Rub el Hizb star (self-mastery/truth).
 */
export const TurbulentWaveCanvas: React.FC<{
  mode: 'turbulent_strike' | 'damp_to_still';
  frame: number;
  startFrame: number;
  energy: number;
  centerY?: number;
}> = ({ mode, frame, startFrame, energy, centerY = 470 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 1080, 900);
    const localF = Math.max(0, frame - startFrame);
    const tSec = localF / 30;
    const damping = mode === 'damp_to_still' ? Math.exp(-tSec * 1.95) : 1.0 + Math.sin(tSec * 5) * 0.15;

    // 3 multi-harmonic wave ribbons
    for (let layer = 0; layer < 3; layer++) {
      const freq = 0.014 + layer * 0.008;
      const speed = (mode === 'turbulent_strike' ? 0.24 : 0.16) * (layer + 1);
      const amp = (44 - layer * 10 + energy * 18) * damping;

      ctx.beginPath();
      for (let x = 160; x <= 920; x += 6) {
        const envelope = Math.sin(((x - 160) / 760) * Math.PI);
        const y =
          centerY +
          (Math.sin(x * freq + localF * speed + layer) * 0.65 +
            Math.cos(x * freq * 1.9 - localF * speed * 1.4) * 0.35) *
            amp *
            envelope;
        if (x === 160) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      if (mode === 'turbulent_strike') {
        ctx.strokeStyle =
          layer === 0
            ? 'rgba(127, 168, 214, 0.88)'
            : layer === 1
              ? 'rgba(248, 113, 113, 0.55)'
              : 'rgba(127, 168, 214, 0.32)';
      } else {
        ctx.strokeStyle =
          layer === 0
            ? 'rgba(255, 224, 138, 0.92)'
            : layer === 1
              ? 'rgba(127, 221, 185, 0.62)'
              : 'rgba(228, 193, 115, 0.30)';
      }
      ctx.lineWidth = layer === 0 ? 3.5 : 2.1;
      ctx.stroke();
    }

    if (mode === 'turbulent_strike') {
      // Crimson kinetic slash striking out raw brute force
      const slashProg = clamp01((localF - 10) / 14);
      if (slashProg > 0) {
        const x1 = 330;
        const y1 = centerY - 95;
        const x2 = x1 + 420 * slashProg;
        const y2 = y1 + 190 * slashProg;
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.95)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    } else {
      // Serene rising golden core above the calmed horizon
      const rise = clamp01(localF / 24);
      const starY = centerY - 22 - rise * 42;
      const g = ctx.createRadialGradient(540, starY, 6, 540, starY, 95 + energy * 24);
      g.addColorStop(0, `rgba(255, 232, 165, ${0.85 * rise})`);
      g.addColorStop(0.45, `rgba(127, 221, 185, ${0.28 * rise})`);
      g.addColorStop(1, 'rgba(127, 221, 185, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(540, starY, 95 + energy * 24, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [mode, frame, startFrame, energy, centerY]);

  return (
    <canvas
      ref={ref}
      width={1080}
      height={900}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}
    />
  );
};

/**
 * Self-Mastery & Pause Physics Visualizer:
 * Scattered outer turbulent particles spiral inward and damp into serene concentric
 * golden-emerald orbital rings around a calm luminous Rub el Hizb core.
 */
export const HarmonicPauseOrb: React.FC<{
  frame: number;
  startFrame: number;
  energy: number;
  centerY?: number;
}> = ({ frame, startFrame, energy, centerY = 500 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 1080, 900);
    const localF = Math.max(0, frame - startFrame);
    const tSec = localF / 30;
    const calm = 1 - Math.exp(-tSec * 1.45); // 0 -> 1 smooth calming convergence
    const rand = seededRandom(6114);

    // Subtle breathing aura at center
    const corePulse = 78 + Math.sin(tSec * 2.2) * 10 + energy * 16;
    const g = ctx.createRadialGradient(540, centerY, 8, 540, centerY, corePulse * 2.1);
    g.addColorStop(0, `rgba(255, 232, 165, ${0.42 + calm * 0.45})`);
    g.addColorStop(0.45, `rgba(127, 221, 185, ${0.18 + calm * 0.22})`);
    g.addColorStop(1, 'rgba(12, 75, 63, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(540, centerY, corePulse * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // 3 concentric orbital equilibrium rings settling in radius & rotation speed
    [102, 148, 198].forEach((targetR, idx) => {
      const wobble = (1 - calm) * Math.sin(tSec * (9 - idx * 2) + idx) * 26;
      const r = targetR + wobble + Math.sin(tSec * 1.8 + idx) * 4;
      ctx.strokeStyle =
        idx === 0
          ? `rgba(255, 224, 138, ${0.45 + calm * 0.45})`
          : idx === 1
            ? `rgba(127, 221, 185, ${0.32 + calm * 0.38})`
            : `rgba(228, 193, 115, ${0.22 + calm * 0.28})`;
      ctx.lineWidth = idx === 0 ? 2.6 : 1.6;
      ctx.beginPath();
      ctx.arc(540, centerY, r, 0, Math.PI * 2);
      ctx.stroke();
    });

    // 64 particles spiraling from erratic outer chaos into calm circular harmony
    for (let i = 0; i < 64; i++) {
      const a0 = rand() * Math.PI * 2;
      const chaosR = 190 + rand() * 140;
      const orbitR = 102 + (i % 3) * 46;
      const speed = (1 - calm) * 1.9 + 0.35;
      const angle = a0 + tSec * speed * (i % 2 === 0 ? 1 : -0.6);
      const jitter = (1 - calm) * Math.sin(tSec * 12 + i) * 24;
      const r = chaosR * (1 - calm) + orbitR * calm + jitter;
      const px = 540 + Math.cos(angle) * r;
      const py = centerY + Math.sin(angle) * r;

      const isCalm = calm > 0.35;
      ctx.fillStyle =
        i % 4 === 0 && !isCalm
          ? `rgba(248, 113, 113, ${(1 - calm) * 0.85})`
          : i % 3 === 0
            ? `rgba(127, 221, 185, ${0.45 + calm * 0.45})`
            : `rgba(255, 224, 138, ${0.45 + calm * 0.5})`;
      ctx.beginPath();
      ctx.arc(px, py, 2.2 + calm * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center Rub el Hizb octagram emblem locking cleanly into stillness
    const rot = (1 - calm) * 0.55 + tSec * 0.14;
    const box = 46 + calm * 8;
    ctx.save();
    ctx.translate(540, centerY);
    ctx.strokeStyle = `rgba(255, 224, 138, ${0.5 + calm * 0.48})`;
    ctx.lineWidth = 2.4;
    for (const extraRot of [0, Math.PI / 4]) {
      ctx.save();
      ctx.rotate(rot + extraRot);
      ctx.strokeRect(-box, -box, box * 2, box * 2);
      ctx.restore();
    }
    ctx.restore();
  }, [frame, startFrame, energy, centerY]);

  return (
    <canvas
      ref={ref}
      width={1080}
      height={900}
      style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}
    />
  );
};
