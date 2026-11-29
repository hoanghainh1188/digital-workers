import { describe, expect, it } from 'vitest';
import { taskVisibility } from './visibility.ts';

describe('taskVisibility (design D9)', () => {
  it('no private data and no choice → group', () => {
    expect(taskVisibility([], null)).toBe('group');
    expect(taskVisibility(['group', 'group'], 'group')).toBe('group');
  });

  it('the model may choose private', () => {
    expect(taskVisibility(['group'], 'private')).toBe('private');
  });

  it('private data wins over the model choosing group', () => {
    expect(taskVisibility(['group', 'private'], 'group')).toBe('private');
    expect(taskVisibility(['private'], null)).toBe('private');
  });
});
