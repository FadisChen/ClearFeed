const test = require('node:test');
const assert = require('node:assert');
const { parseCues, chunkTranscript, hasSponsorHint, mergeSegments } = require('../src/youtube/segments.js');
const { buildSegmentRequest } = require('../src/background/decisions.js');

const cue = (start, text) => ({ start, end: start + 5, text });

test('parseCues：略過沒有文字的事件，時間轉成秒', () => {
  const json = { events: [
    { tStartMs: 0, dDurationMs: 100 },
    { tStartMs: 1500, dDurationMs: 2000, segs: [{ utf8: '你' }, { utf8: '好' }] },
    { tStartMs: 3000, dDurationMs: 10, segs: [{ utf8: '\n' }] },
  ] };
  assert.deepEqual(parseCues(json), [{ start: 1.5, end: 3.5, text: '你好' }]);
});

test('chunkTranscript：30 秒一窗、重疊 5 秒，涵蓋到最後', () => {
  const windows = chunkTranscript(Array.from({ length: 12 }, (_, i) => cue(i * 5, `c${i}`)));
  assert.deepEqual(windows.map((w) => [w.start, w.end]), [[0, 30], [25, 55], [50, 60]]);
  assert.equal(windows[1].text, 'c5 c6 c7 c8 c9 c10');
});

test('chunkTranscript：沒有字幕的空檔不產生時間窗', () => {
  const windows = chunkTranscript([cue(0, 'a'), cue(200, 'b')]);
  assert.deepEqual(windows.map((w) => w.text), ['a', 'b']);
  assert.deepEqual(chunkTranscript([]), []);
});

test('hasSponsorHint：看轉錄稿與說明欄，不分大小寫', () => {
  assert.equal(hasSponsorHint('今天本集由某某贊助', ''), true);
  assert.equal(hasSponsorHint('hello', 'Use code ABC'), true);
  assert.equal(hasSponsorHint('This video is SPONSORED by X', ''), true);
  assert.equal(hasSponsorHint('一般內容', '追蹤我'), false);
  // 說明欄常見「商業合作請洽」，「合作」只看轉錄稿。
  assert.equal(hasSponsorHint('一般內容', '商業合作請洽信箱'), false);
  assert.equal(hasSponsorHint('這次跟某某合作', ''), true);
});

test('mergeSegments：依門檻取業配窗，重疊的合併，和非業配窗重疊的邊界裁掉', () => {
  const windows = [[0, 30], [25, 55], [50, 80], [75, 105], [200, 230]].map(([start, end]) => ({ start, end }));
  const p = [0.1, 0.9, 0.85, 0.2, 0.95].map((sponsor) => ({ sponsor }));
  assert.deepEqual(mergeSegments(windows, p, 0.8), [{ start: 30, end: 75 }, { start: 200, end: 230 }]);
  assert.deepEqual(mergeSegments(windows, p, 0.99), []);
});

test('buildSegmentRequest：每個時間窗一題', () => {
  const body = buildSegmentRequest([{ text: '甲' }, { text: '乙' }]);
  assert.deepEqual(Object.keys(body.questions), ['p1', 'p2']);
  assert.deepEqual(Object.keys(body.questions.p1.criteria), ['content', 'sponsor']);
  assert.match(body.input, /\[PART 1\]\n甲[\s\S]*\[PART 2\]\n乙/);
});

test('mergeSegments：沒有結果的鄰窗不裁，隔著空檔的鄰窗不影響', () => {
  const windows = [[0, 30], [25, 55], [50, 80], [150, 180]].map(([start, end]) => ({ start, end }));
  const p = [null, { sponsor: 0.9 }, { sponsor: 0.1 }, { sponsor: 0.9 }];
  assert.deepEqual(mergeSegments(windows, p, 0.8), [{ start: 25, end: 50 }, { start: 150, end: 180 }]);
});
