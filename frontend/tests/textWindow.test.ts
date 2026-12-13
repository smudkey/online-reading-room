import assert from 'node:assert/strict';
import {test} from 'node:test';

import * as helpers from '../src/textWindow.ts';
import type {TextPage} from '../src/textWindow.ts';
const blocks = (...texts: string[]) => texts.map((text, paragraph) => ({section: 0, paragraph, text}));

test('reference pages are independent of screen boundaries and keep PDF page numbers through OCR', () => {
  const pdf = [{section: 0, paragraph: 0, text:'cover'}, {section: 1, paragraph: 0, text:'waiting'}, {section: 2, paragraph: 0, text:'end'}];
  const first = helpers.referenceTextPages(pdf, 3);
  assert.deepEqual(first, [{block:0,offset:0},{block:1,offset:0},{block:2,offset:0}]);
  assert.deepEqual(helpers.referenceTextPages([{...pdf[0],text:'x'.repeat(8000)},...pdf.slice(1)], 3), first);
  const txt = blocks('a'.repeat(479)+'🤝'+'b'.repeat(480));
  assert.deepEqual(helpers.referenceTextPages(txt), [{block:0,offset:0},{block:0,offset:479},{block:0,offset:959}]);
});

test('cursors order paragraph positions before character offsets', () => {
  assert.ok(helpers.compareCursor({block: 4, offset: 0}, {block: 3, offset: 99}) > 0);
  assert.ok(helpers.compareCursor({block: 3, offset: 2}, {block: 3, offset: 9}) < 0);
  assert.equal(helpers.compareCursor({block: 3, offset: 2}, {block: 3, offset: 2}), 0);
});

test('normalization skips empty paragraphs and gives EOF one canonical cursor', () => {
  const book = blocks('', 'abc', '', 'xy', '');
  assert.deepEqual(helpers.normalizeCursor(book, {block: 0, offset: 0}), {block: 1, offset: 0});
  assert.deepEqual(helpers.normalizeCursor(book, {block: 1, offset: 3}), {block: 3, offset: 0});
  assert.deepEqual(helpers.normalizeCursor(book, {block: 3, offset: 200}), {block: 5, offset: 0});
  assert.deepEqual(helpers.normalizeCursor(book, {block: 99, offset: 200}), {block: 5, offset: 0});
  assert.deepEqual(helpers.normalizeCursor(book, {block: -1, offset: -3}), {block: 1, offset: 0});
  assert.deepEqual(helpers.normalizeCursor([], {block: 0, offset: 0}), {block: 0, offset: 0});
});

test('a huge paragraph is sliced at the character budget without losing the remainder', () => {
  const result = helpers.windowSlices(blocks('a'.repeat(50000)), {block: 0, offset: 17000}, 8000, 96);
  assert.deepEqual(result, {
    slices: [{block: 0, start: 17000, end: 25000}],
    end: {block: 0, offset: 25000}, eof: false,
  });
});

test('twelve thousand tiny paragraphs produce at most the requested number of nodes', () => {
  const book = blocks(...Array.from({length: 12000}, () => 'x'));
  const result = helpers.windowSlices(book, {block: 11900, offset: 0}, 8000, 96);
  assert.equal(result.slices.length, 96);
  assert.deepEqual(result.slices[0], {block: 11900, start: 0, end: 1});
  assert.deepEqual(result.end, {block: 11996, offset: 0});
  assert.equal(result.eof, false);
});

test('empty paragraphs do not create nodes and a final partial window reaches EOF', () => {
  const result = helpers.windowSlices(blocks('', 'abc', '', 'de', ''), {block: 0, offset: 0}, 20, 3);
  assert.deepEqual(result, {
    slices: [{block: 1, start: 0, end: 3}, {block: 3, start: 0, end: 2}],
    end: {block: 5, offset: 0}, eof: true,
  });
  assert.deepEqual(helpers.windowSlices([], {block: 0, offset: 0}), {
    slices: [], end: {block: 0, offset: 0}, eof: true,
  });
});

test('window boundaries keep surrogate pairs intact and still advance with a tiny budget', () => {
  const book = blocks('a😀b');
  assert.deepEqual(helpers.windowSlices(book, {block: 0, offset: 0}, 2, 1), {
    slices: [{block: 0, start: 0, end: 1}], end: {block: 0, offset: 1}, eof: false,
  });
  assert.deepEqual(helpers.windowSlices(book, {block: 0, offset: 1}, 1, 1), {
    slices: [{block: 0, start: 1, end: 3}], end: {block: 0, offset: 3}, eof: false,
  });
});

test('backtracking respects both the character budget and the prior-paragraph budget', () => {
  const book = blocks('abcdefghij', 'klmnopqrst', 'uvwxyz');
  assert.deepEqual(helpers.beforeCursor(book, {block: 2, offset: 3}, 8, 12), {block: 1, offset: 5});
  assert.deepEqual(helpers.beforeCursor(book, {block: 2, offset: 3}, 100, 1), {block: 1, offset: 0});
  assert.deepEqual(helpers.beforeCursor(book, {block: 0, offset: 4}, 100, 12), {block: 0, offset: 0});
  assert.deepEqual(helpers.beforeCursor(book, {block: 3, offset: 0}, 3, 12), {block: 2, offset: 3});
  assert.deepEqual(helpers.beforeCursor(book, {block: 2, offset: 3}, 0, 12), {block: 2, offset: 3});
});

test('backtracking keeps a safe character boundary without exceeding its budget', () => {
  assert.deepEqual(helpers.beforeCursor(blocks('a😀b'), {block: 0, offset: 3}, 1, 12), {block: 0, offset: 3});
  const book = blocks(...Array.from({length: 12000}, () => 'x'));
  assert.deepEqual(helpers.beforeCursor(book, {block: 11000, offset: 0}, 8000), {block: 10988, offset: 0});
});

test('page lookup selects the next page at an exact boundary and the final page at EOF', () => {
  const pages = [
    {start: {block: 0, offset: 0}, end: {block: 0, offset: 10}},
    {start: {block: 0, offset: 10}, end: {block: 1, offset: 0}},
    {start: {block: 1, offset: 0}, end: {block: 2, offset: 0}},
  ];
  assert.equal(helpers.pageAt(pages, {block: 0, offset: 9}), 0);
  assert.equal(helpers.pageAt(pages, {block: 0, offset: 10}), 1);
  assert.equal(helpers.pageAt(pages, {block: 1, offset: 0}), 2);
  assert.equal(helpers.pageAt(pages, {block: 2, offset: 0}), 2);
  assert.equal(helpers.pageAt([], {block: 0, offset: 0}), 0);
});

test('looking up a late page reads logarithmically many boundaries', () => {
  let reads = 0;
  const pages = Array.from({length: 12000}, (_, block) => ({
    get start() {reads++; return {block, offset: 0};},
    end: {block: block + 1, offset: 0},
  }));
  assert.equal(helpers.pageAt(pages, {block: 11983, offset: 4}), 11983);
  assert.ok(reads <= 32, `page lookup read ${reads} boundaries`);
});

test('unfinished windows retain two pages for layout context and resume at the last sealed end', () => {
  assert.deepEqual(helpers.sealPages([0, 10, 20, 30].map(offset => ({block: 0, offset})), {block: 0, offset: 40}, false), {
    pages: [
      {start: {block: 0, offset: 0}, end: {block: 0, offset: 10}},
      {start: {block: 0, offset: 10}, end: {block: 0, offset: 20}},
    ], next: {block: 0, offset: 20}, needsMore: false,
  });
  assert.deepEqual(helpers.sealPages([{block: 0, offset: 20}], {block: 0, offset: 30}, false), {
    pages: [], next: {block: 0, offset: 20}, needsMore: true,
  });
});

test('EOF retains the final partial page and discards duplicate or empty page starts', () => {
  assert.deepEqual(helpers.sealPages([0, 0, 10, 20].map(offset => ({block: 0, offset})), {block: 0, offset: 20}, true), {
    pages: [
      {start: {block: 0, offset: 0}, end: {block: 0, offset: 10}},
      {start: {block: 0, offset: 10}, end: {block: 0, offset: 20}},
    ], next: {block: 0, offset: 20}, needsMore: false,
  });
  assert.deepEqual(helpers.sealPages([], {block: 0, offset: 0}, true), {
    pages: [], next: {block: 0, offset: 0}, needsMore: false,
  });
});

test('repeated overlapping windows seal every character once without gaps or duplicate pages', () => {
  // One measured page per five characters; windows deliberately end mid-page.
  const book = blocks('abcdefghijklmnopqrstuvwxyz');
  let cursor = {block: 0, offset: 0};
  const collected: TextPage[] = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    const window = helpers.windowSlices(book, cursor, 17, 96);
    assert.ok(window, 'windowSlices must provide a measurable window');
    const start = cursor.offset;
    const stop = window.eof ? 26 : window.end.offset;
    const starts = [];
    for (let offset = start; offset < stop; offset += 5) starts.push({block: 0, offset});
    const sealed = helpers.sealPages(starts, window.end, window.eof);
    assert.equal(sealed.needsMore, false);
    collected.push(...sealed.pages);
    if (window.eof) break;
    assert.ok(helpers.compareCursor(sealed.next, cursor) > 0, 'each nonfinal pass advances');
    cursor = sealed.next;
  }
  assert.deepEqual(collected, [
    {start: {block: 0, offset: 0}, end: {block: 0, offset: 5}},
    {start: {block: 0, offset: 5}, end: {block: 0, offset: 10}},
    {start: {block: 0, offset: 10}, end: {block: 0, offset: 15}},
    {start: {block: 0, offset: 15}, end: {block: 0, offset: 20}},
    {start: {block: 0, offset: 20}, end: {block: 0, offset: 25}},
    {start: {block: 0, offset: 25}, end: {block: 1, offset: 0}},
  ]);
});

const {relativeTextPage} = helpers;
const indexedPages: TextPage[] = [
  {start: {block: 0, offset: 0}, end: {block: 0, offset: 10}},
  {start: {block: 0, offset: 10}, end: {block: 1, offset: 4}},
  {start: {block: 1, offset: 4}, end: {block: 2, offset: 0}},
];

test('advancing a local preview starts at its displayed end within the containing global page', () => {
  const display = {start: {block: 0, offset: 3}, end: {block: 0, offset: 14}};
  assert.deepEqual(relativeTextPage(indexedPages, display, 1), {
    start: {block: 0, offset: 14}, end: {block: 1, offset: 4},
  });
  assert.deepEqual(display, {start: {block: 0, offset: 3}, end: {block: 0, offset: 14}});
});

test('returning from a local preview ends at its displayed start within the containing global page', () => {
  assert.deepEqual(relativeTextPage(indexedPages, {
    start: {block: 0, offset: 14}, end: {block: 1, offset: 8},
  }, -1), {
    start: {block: 0, offset: 10}, end: {block: 0, offset: 14},
  });
});

test('navigation from exact global boundaries selects positive neighboring intervals', () => {
  assert.deepEqual(relativeTextPage(indexedPages, indexedPages[0], 1), indexedPages[1]);
  assert.deepEqual(relativeTextPage(indexedPages, indexedPages[2], -1), indexedPages[1]);
});

test('relative navigation stops at document edges and handles an empty index', () => {
  assert.equal(typeof relativeTextPage, 'function');
  assert.equal(relativeTextPage(indexedPages, indexedPages[0], -1), undefined);
  assert.equal(relativeTextPage(indexedPages, indexedPages[2], 1), undefined);
  assert.equal(relativeTextPage([], indexedPages[1], 1), undefined);
  assert.equal(relativeTextPage([], indexedPages[1], -1), undefined);
  assert.equal(relativeTextPage(indexedPages, indexedPages[1], 0), undefined);
});

test('successive moves after an unmatched preview cover contiguous source intervals without repeats', () => {
  assert.ok(relativeTextPage);
  const preview = {start: {block: 0, offset: 3}, end: {block: 0, offset: 7}};
  const forward: TextPage[] = [preview];
  for (let attempt = 0; attempt < 8; attempt++) {
    const previous = forward[forward.length - 1];
    const next = relativeTextPage(indexedPages, previous, 1);
    if (!next) break;
    assert.deepEqual(next.start, previous.end);
    assert.ok(helpers.compareCursor(next.start, next.end) < 0);
    forward.push(next);
  }
  assert.deepEqual(forward, [
    preview,
    {start: {block: 0, offset: 7}, end: {block: 0, offset: 10}},
    indexedPages[1], indexedPages[2],
  ]);

  const backward: TextPage[] = [preview];
  for (let attempt = 0; attempt < 8; attempt++) {
    const previous = backward[backward.length - 1];
    const next = relativeTextPage(indexedPages, previous, -1);
    if (!next) break;
    assert.deepEqual(next.end, previous.start);
    assert.ok(helpers.compareCursor(next.start, next.end) < 0);
    backward.push(next);
  }
  assert.deepEqual(backward, [
    preview,
    {start: {block: 0, offset: 0}, end: {block: 0, offset: 3}},
  ]);
});
