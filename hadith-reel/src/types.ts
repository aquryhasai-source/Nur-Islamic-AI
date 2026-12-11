export type StoryboardArchetype =
  | 'pillars_to_core'
  | 'ripple_light'
  | 'balance_scales'
  | 'two_paths'
  | 'chain_lantern';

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
}

export type DailyHadithProps = {
  spec: HadithStoryboardSpec;
  timings: BeatTimings;
  words: WordTiming[];
  audioPath: string;
};
