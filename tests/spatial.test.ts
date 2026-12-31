import { describe, expect, it } from 'vitest';
import { pickNext } from '../src/ui/spatial';

const rect = (x: number, y: number, w = 100, h = 40) => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect;

describe('pickNext (TV remote focus)', () => {
  // a row of three buttons and one below the middle
  const from = rect(200, 100);
  const cands = [{ rect: rect(0, 100) }, { rect: rect(400, 100) }, { rect: rect(200, 200) }, { rect: rect(600, 100) }];

  it('moves right to the nearest neighbour on the same row', () => {
    expect(pickNext(from, cands, 'right')).toBe(1);
  });
  it('moves left', () => {
    expect(pickNext(from, cands, 'left')).toBe(0);
  });
  it('moves down', () => {
    expect(pickNext(from, cands, 'down')).toBe(2);
  });
  it('returns -1 when nothing lies in that direction', () => {
    expect(pickNext(from, cands, 'up')).toBe(-1);
  });
  it('prefers aligned targets over closer diagonal ones', () => {
    const c = [{ rect: rect(330, 260) }, { rect: rect(200, 300) }];
    expect(pickNext(from, c, 'down')).toBe(1);
  });
});
