import React from 'react';
import { CalculateMetadataFunction, Composition, registerRoot } from 'remotion';
import { DailyHadithStoryboard } from './DailyHadithStoryboard';
import { DailyHadithProps } from './types';

const DEFAULT_PROPS: DailyHadithProps = {
  spec: {
    id: 'muslim-2564',
    archetype: 'pillars_to_core',
    hookTitle: 'WHAT THE WORLD MEASURES',
    pivotTitle: 'MEASURING WHAT TRULY MATTERS',
    hadithText:
      'Allah does not look at your appearance or your wealth, but at your hearts and your deeds.',
    emphasisWords: ['hearts', 'deeds'],
    reference: 'SAHIH MUSLIM • 2564',
    hookTags: ['STATUS', 'WEALTH', 'IMAGE'],
    dismissTags: ['APPEARANCE', 'WEALTH'],
    coreLeftTag: 'HEART • NIYYAH',
    coreRightTag: 'DEEDS • AMAL',
    outroAppName: 'NŪR ISLAMIC AI',
    outroTagline: 'ASK • READ • VERIFY',
    outroWebsite: 'nurislamicai.app',
  },
  timings: {
    hookEndFrame: 225,
    pivotEndFrame: 470,
    hadithStartFrame: 490,
    hadithEndFrame: 665,
    citationFrame: 745,
    outroStartFrame: 864,
    totalFrames: 995,
  },
  words: [],
  audioPath: '',
};

const calculateMetadata: CalculateMetadataFunction<DailyHadithProps> = ({ props }) => ({
  durationInFrames: props.timings?.totalFrames || 995,
});

registerRoot(() => {
  return (
    <Composition
      id="DailyHadithStoryboard"
      component={DailyHadithStoryboard}
      durationInFrames={DEFAULT_PROPS.timings.totalFrames}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={calculateMetadata}
    />
  );
});
