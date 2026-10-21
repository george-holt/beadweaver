import { describe, expect, it } from 'vitest';
import { slateColor } from '../Core';
import { CORE_BEATS } from '../timeline';

describe('placeholder slates', () => {
  it('give every shot in Core, 1-8, its own colour', () => {
    const labels = [...new Set(CORE_BEATS.flatMap((beat) => ('shotLabel' in beat ? [beat.shotLabel] : [])))];
    expect(labels.sort()).toEqual(['Shot 1', 'Shot 2', 'Shot 3', 'Shot 4', 'Shot 5', 'Shot 6', 'Shot 7', 'Shot 8']);

    const colors = labels.map(slateColor);
    colors.forEach((color) => expect(color).toMatch(/^#[0-9a-f]{6}$/));
    expect(new Set(colors).size).toBe(8);
  });
});
