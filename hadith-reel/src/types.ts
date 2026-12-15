export type StoryboardArchetype =
  | 'pillars_to_core'
  | 'ripple_light'
  | 'balance_scales'
  | 'two_paths'
  | 'chain_lantern';

export type NarrativeFormat =
  | 'misconception_flip'
  | 'numbered_breakdown'
  | 'constellation_zoom'
  | 'cold_open';

export type VisualModule =
  | 'constellation_scan'
  | 'contrast_split'
  | 'rejection_flip'
  | 'radial_counter'
  | 'ripple_canopy'
  | 'storm_to_calm'
  | 'hourglass_ebb'
  | 'mirror_core'
  | 'isnad_beam';

export type ClauseVisualType =
  | 'rizq_vortex'
  | 'open_flow'
  | 'measure_cap'
  | 'lock_mirror'
  | 'arch_unlock'
  | 'pause_calm'
  | 'strike_myth'
  | 'truth_rise'
  | 'number_node'
  | 'seed_bloom'
  | 'constellation_dot';

export interface BreakdownClause {
  text: string;
  label: string;
  visual: ClauseVisualType;
  tone: 'gold' | 'blue' | 'emerald';
  highlightWords: string[];
  startFrame: number;
  endFrame: number;
  wordFrames?: number[];
}

export interface SimplyBeat {
  text: string;
  label: string;
  visual: ClauseVisualType;
  tone: 'gold' | 'blue' | 'emerald';
  highlightWords?: string[];
  startFrame: number;
  endFrame: number;
  wordFrames?: number[];
}

export interface HadithBreakdownPlan {
  partNumber: number;
  seriesTitle: string;
  hookSubtitle: string;
  hookHeadline?: string;
  hookVisual?: ClauseVisualType;
  hookWordFrames?: number[];
  pivotTag?: string;
  chapterLabel?: string;
  arabicExcerpt?: string;
  introEndFrame: number;
  summaryStartFrame: number;
  hadithHoldEndFrame?: number;
  simplyStartFrame?: number;
  followStartFrame?: number;
  followEndFrame?: number;
  followTag?: string;
  outroPrompt?: string;
  outroClosing?: string;
  clauses: BreakdownClause[];
  simplyBeats?: SimplyBeat[];
  goldWords?: string[];
  blueWords?: string[];
}

export interface SceneItem {
  label: string;
  sublabel?: string;
  cueWord?: string;
  tone?: 'gold' | 'blue' | 'emerald';
}

export interface AdaptiveScenePlan {
  format: NarrativeFormat;
  visualModule: VisualModule;
  chapterLabel?: string;
  arabicExcerpt?: string;
  falseBeliefLabel?: string;
  truthLabel?: string;
  counterValue?: number;
  counterUnit?: string;
  items?: SceneItem[];
  goldWords?: string[];
  blueWords?: string[];
  cueFrames?: number[];
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
  start_frame: number;
  end_frame: number;
}

export interface BeatTimings {
  hookEndFrame: number;
  pivotEndFrame: number;
  hadithStartFrame: number;
  hadithEndFrame: number;
  citationFrame: number;
  outroStartFrame: number;
  totalFrames: number;
}

export interface HadithStoryboardSpec {
  id: string;
  archetype: StoryboardArchetype;
  hookTitle: string;
  pivotTitle: string;
  hadithText: string;
  emphasisWords: string[];
  reference: string;
  hookTags: [string, string, string];
  dismissTags: [string, string];
  coreLeftTag: string;
  coreRightTag: string;
  outroAppName: string;
  outroTagline: string;
  outroWebsite: string;
  adaptive?: AdaptiveScenePlan;
  breakdown?: HadithBreakdownPlan;
}

export type DailyHadithProps = {
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  words: WordTiming[];
  audioPath: string;
  audioEnergy?: number[];
};
