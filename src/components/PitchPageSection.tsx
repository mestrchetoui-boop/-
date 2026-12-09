import React from 'react';
import { PitchRibbon } from './PitchRibbon';

interface PitchPageSectionProps {
  channel?: number;
  lang: 'ar' | 'en';
}

export const PitchPageSection: React.FC<PitchPageSectionProps> = ({ channel = 1, lang }) => {
  return (
    <div className="space-y-4">
      <PitchRibbon channel={channel} lang={lang} />
    </div>
  );
};
