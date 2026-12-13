export type TextBlock = {
  section: number;
  paragraph: number;
  text: string;
  heading?: boolean;
  missing?: boolean;
};

export type TextCursor = {block: number; offset: number};
export type TextSlice = {block: number; start: number; end: number};
export type TextPage = {start: TextCursor; end: TextCursor};

export function compareCursor(a: TextCursor, b: TextCursor): number {
  return a.block - b.block || a.offset - b.offset;
}

/** Use the following nonempty block for paragraph ends, including trailing empties. */
export function normalizeCursor(blocks: readonly TextBlock[], cursor: TextCursor): TextCursor {
  let block = Math.max(0, Math.min(blocks.length, Math.trunc(cursor.block)));
  let offset = Math.max(0, Math.trunc(cursor.offset));
  while (block < blocks.length) {
    if (offset < blocks[block].text.length) return {block, offset};
    block++;
    offset = 0;
  }
  return {block: blocks.length, offset: 0};
}

function splitsSurrogate(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return false;
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
}

/** The only character-budget exception is one whole surrogate pair for progress. */
export function windowSlices(
  blocks: readonly TextBlock[],
  start: TextCursor,
  maxChars = 8000,
  maxBlocks = 96,
): {slices: TextSlice[]; end: TextCursor; eof: boolean} {
  let cursor = normalizeCursor(blocks, start);
  let remaining = Math.max(1, Math.floor(maxChars));
  const nodeLimit = Math.max(1, Math.floor(maxBlocks));
  const slices: TextSlice[] = [];
  while (cursor.block < blocks.length && remaining > 0 && slices.length < nodeLimit) {
    const text = blocks[cursor.block].text;
    let end = Math.min(text.length, cursor.offset + remaining);
    if (splitsSurrogate(text, end)) end--;
    if (end === cursor.offset) {
      // Defer a pair to the next window unless this window has no content yet.
      if (slices.length) break;
      end = cursor.offset + 2;
    }
    slices.push({block: cursor.block, start: cursor.offset, end});
    remaining -= end - cursor.offset;
    cursor = normalizeCursor(blocks, {block: cursor.block, offset: end});
  }
  return {slices, end: cursor, eof: cursor.block === blocks.length};
}

/** Backtrack only through nearby blocks so an anchored preview stays bounded. */
export function beforeCursor(
  blocks: readonly TextBlock[],
  target: TextCursor,
  maxChars: number,
  maxBlocks = 12,
): TextCursor {
  const cursor = normalizeCursor(blocks, target);
  let block = cursor.block;
  let offset = cursor.offset;
  let remaining = Math.max(0, Math.floor(maxChars));
  let priorBlocks = Math.max(0, Math.floor(maxBlocks));
  while (remaining > 0) {
    if (offset > 0) {
      const take = Math.min(offset, remaining);
      offset -= take;
      remaining -= take;
      if (splitsSurrogate(blocks[block].text, offset)) {
        offset++;
        break;
      }
    }
    if (remaining === 0 || block === 0 || priorBlocks === 0) break;
    block--;
    priorBlocks--;
    offset = blocks[block].text.length;
  }
  return normalizeCursor(blocks, {block, offset});
}

/** Locate a page without scanning a book's accumulated page boundaries. */
export function pageAt(pages: readonly TextPage[], cursor: TextCursor): number {
  let low = 0;
  let high = pages.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (compareCursor(pages[middle].start, cursor) <= 0) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

/** Book page numbers are stable; the viewport still decides how much text fits on each screen. */
export function referenceTextPages(blocks: readonly TextBlock[], pdfPages?: number): TextCursor[] {
  const first = normalizeCursor(blocks, {block:0, offset:0});
  if (pdfPages !== undefined) {
    const starts = new Map<number, TextCursor>();
    blocks.forEach(({section, text}, block) => {if (text.length && !starts.has(section)) starts.set(section, {block, offset:0});});
    let next = {block:blocks.length, offset:0};
    const pages = Array.from({length:Math.max(1,pdfPages)}, () => next);
    for (let section = pages.length - 1; section >= 0; section--) pages[section] = next = starts.get(section) ?? next;
    return pages;
  }
  const pages = [first];
  let cursor = blocks[first.block]?.paragraph === -1 ? normalizeCursor(blocks, {block:first.block+1,offset:0}) : first;
  while (cursor.block < blocks.length) {
    const {end,eof} = windowSlices(blocks,cursor,480,480);
    if (eof) break;
    pages.push(end);
    cursor = end;
  }
  return pages;
}

export function referencePageAt(starts: readonly TextCursor[], cursor: TextCursor): number {
  let low = 0, high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (compareCursor(starts[mid],cursor) <= 0) low = mid + 1; else high = mid;
  }
  return Math.max(0,low-1);
}

/** Join the displayed preview to the global index without repeating its text. */
export function relativeTextPage(
  pages: readonly TextPage[],
  display: TextPage,
  direction: number,
): TextPage | undefined {
  if (!pages.length || direction === 0) return undefined;
  if (direction > 0) {
    const start = display.end;
    if (compareCursor(start, pages[pages.length - 1].end) >= 0) return undefined;
    const end = pages[pageAt(pages, start)].end;
    return compareCursor(start, end) < 0 ? {start, end} : undefined;
  }
  const end = display.start;
  if (compareCursor(end, pages[0].start) <= 0) return undefined;
  let index = pageAt(pages, end);
  if (compareCursor(pages[index].start, end) === 0) index--;
  const start = pages[index]?.start;
  return start && compareCursor(start, end) < 0 ? {start, end} : undefined;
}

/** Keep unfinished trailing pages out of the global index until remeasured. */
export function sealPages(
  starts: readonly TextCursor[],
  end: TextCursor,
  eof: boolean,
  carry = 2,
): {pages: TextPage[]; next: TextCursor; needsMore: boolean} {
  const unique: TextCursor[] = [];
  for (const start of starts) {
    if (compareCursor(start, end) >= 0) continue;
    if (!unique.length || compareCursor(start, unique[unique.length - 1]) > 0) unique.push(start);
  }
  const count = eof ? unique.length : Math.max(0, unique.length - Math.max(0, Math.floor(carry)));
  const pages = unique.slice(0, count).map((start, index) => ({
    start,
    end: unique[index + 1] ?? end,
  }));
  const next = pages.length ? pages[pages.length - 1].end : starts[0] ?? end;
  return {pages, next, needsMore: !eof && pages.length === 0};
}
