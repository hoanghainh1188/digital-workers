import { parseWorkerText } from '@/lib/chat';

/**
 * A worker's text as data (design D5): paragraphs, line breaks and simple lists rendered as
 * React text nodes only — never HTML, links stay plain text.
 */
export function WorkerText({ text }: { readonly text: string }) {
  const blocks = parseWorkerText(text);
  return (
    <>
      {blocks.map((block, index) =>
        block.kind === 'list' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional and never reorder.
          <ul key={index}>
            {block.items.map((item, itemIndex) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: items are positional.
              <li key={itemIndex}>{item}</li>
            ))}
          </ul>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positional and never reorder.
          <p key={index}>{block.lines.join('\n')}</p>
        ),
      )}
    </>
  );
}
