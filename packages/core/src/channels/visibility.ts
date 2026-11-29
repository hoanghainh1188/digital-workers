/**
 * Whether a group Task's answer may go to the group (#017, 0.2 #152, #160; change
 * add-channel-telegram design D9). Code labels every tool result by where its data came
 * from; the model may only make an answer more private, never less.
 */

export type Visibility = 'group' | 'private';

export function taskVisibility(
  toolResults: readonly Visibility[],
  modelChoice: Visibility | null,
): Visibility {
  if (toolResults.includes('private')) return 'private';
  return modelChoice === 'private' ? 'private' : 'group';
}
