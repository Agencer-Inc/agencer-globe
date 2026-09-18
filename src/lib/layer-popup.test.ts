import { describe, it, expect } from 'vitest';
import {
  safeHref, escapeHtml, formatWhen, popupHtml, popupSpecProblems,
  MAX_POPUP_FIELDS, MAX_POPUP_LIST, type PopupSpec, type PopupProvenance,
} from './layer-popup';

const spec = (over: Partial<PopupSpec> = {}): PopupSpec => ({
  titleField: 'title',
  urlField: 'url',
  sourceField: 'publisher',
  timeField: 'at',
  ...over,
});

const provenance: PopupProvenance = {
  source: 'The World Resources Institute Global Power Plant Database.',
  licence: 'NOT READ. GEM states its terms on its own site and they must be read before any of this data lands.',
};

const NOW = Date.parse('2026-09-17T12:00:00Z');

describe('safeHref', () => {
  it('passes an ordinary http and https link through', () => {
    expect(safeHref('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    expect(safeHref('http://example.com/')).toBe('http://example.com/');
  });

  /* PIN POPUP-XSS: these are the values a hostile or careless upstream puts in
     a link field. Every one of them must come back null, because the caller
     renders a null href as plain text and an accepted href into an <a>. */
  it('PIN POPUP-XSS: refuses every scheme that is not http or https', () => {
    const hostile = [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      '  javascript:alert(1)  ',
      // WHATWG URL strips tabs and newlines inside a scheme, so these normalise
      // to javascript: and are caught by the protocol check. A startsWith test
      // over the raw string would wave them through.
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'java\rscript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'file:///etc/passwd',
      'blob:https://example.com/abc',
    ];
    for (const value of hostile) {
      expect(safeHref(value), value).toBeNull();
    }
  });

  /* PIN POPUP-XSS: a protocol-relative URL is not absolute. Accepting one
     would inherit whatever origin the globe is served from. */
  it('PIN POPUP-XSS: refuses a protocol-relative or relative URL', () => {
    for (const value of ['//evil.example/x', '/local/path', 'example.com', '../up']) {
      expect(safeHref(value), value).toBeNull();
    }
  });

  it('refuses anything that is not a non-empty string', () => {
    for (const value of [null, undefined, 42, {}, [], '', '   ']) {
      expect(safeHref(value), JSON.stringify(value)).toBeNull();
    }
  });
});

describe('escapeHtml', () => {
  /* PIN POPUP-XSS: the tag-breaking characters, in both text and attribute
     position. A function safe in only one of those is one somebody will use in
     the other. */
  it('PIN POPUP-XSS: neutralises every character that can break out', () => {
    expect(escapeHtml(`<img src=x onerror="alert('1')">`))
      .toBe('&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;');
  });

  it('escapes the ampersand first, so an escape is not escaped twice', () => {
    expect(escapeHtml('a & <b>')).toBe('a &amp; &lt;b&gt;');
  });

  it('reads null and undefined as nothing rather than as their names', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('formatWhen', () => {
  it('renders an age at each scale it has words for', () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    expect(formatWhen(at(30_000), NOW)).toBe('just now');
    expect(formatWhen(at(20 * 60_000), NOW)).toBe('20m ago');
    expect(formatWhen(at(5 * 3_600_000), NOW)).toBe('5h ago');
    expect(formatWhen(at(3 * 86_400_000), NOW)).toBe('3d ago');
  });

  it('falls back to a plain date once a relative age stops meaning anything', () => {
    expect(formatWhen(new Date(NOW - 200 * 86_400_000).toISOString(), NOW)).toBe('2026-03-01');
  });

  /* An unparsed upstream value printed raw would present a malformed date as
     though it were information. */
  it('says nothing rather than printing a value it could not read', () => {
    for (const value of ['not a date', '', null, undefined, {}, []]) {
      expect(formatWhen(value, NOW), JSON.stringify(value)).toBeNull();
    }
  });

  it('tolerates small clock skew but says nothing about the far future', () => {
    expect(formatWhen(new Date(NOW + 60_000).toISOString(), NOW)).toBe('just now');
    expect(formatWhen(new Date(NOW + 86_400_000).toISOString(), NOW)).toBeNull();
  });
});

describe('popupSpecProblems', () => {
  it('finds nothing wrong with a well-formed spec', () => {
    expect(popupSpecProblems(spec(), 'news')).toEqual([]);
  });

  /* Each case below breaks exactly one rule. A validator nobody proved rejects
     anything is a validator that passes everything (Law 31). */
  it('names a title field that is missing or blank', () => {
    expect(popupSpecProblems(spec({ titleField: '' }), 'news').join(' ')).toContain('titleField');
    expect(popupSpecProblems({ titleField: undefined } as unknown as PopupSpec, 'news'))
      .toHaveLength(1);
  });

  it('names an optional field that is present but empty', () => {
    expect(popupSpecProblems(spec({ urlField: '  ' }), 'news').join(' ')).toContain('urlField');
    expect(popupSpecProblems(spec({ sourceField: '' }), 'news').join(' ')).toContain('sourceField');
    expect(popupSpecProblems(spec({ timeField: '' }), 'news').join(' ')).toContain('timeField');
  });

  it('says how many extra fields a spec listed and what the cap is', () => {
    const tooMany = Array.from({ length: MAX_POPUP_FIELDS + 1 }, (_, i) => [`L${i}`, `p${i}`]) as [string, string][];
    const problems = popupSpecProblems(spec({ fields: tooMany }), 'news');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(String(MAX_POPUP_FIELDS + 1));
    expect(problems[0]).toContain(String(MAX_POPUP_FIELDS));
  });

  it('names a malformed extra-field pair by its index', () => {
    const fields = [['Fuel', 'fuel'], ['no property', ''], ['x']] as unknown as [string, string][];
    const problems = popupSpecProblems(spec({ fields }), 'news');
    expect(problems.join(' ')).toContain('field 1');
    expect(problems.join(' ')).toContain('field 2');
  });
});

describe('popupHtml', () => {
  const props = {
    title: 'Grid operator reports outage',
    url: 'https://news.example/story-1',
    publisher: 'Reuters',
    at: new Date(NOW - 3 * 3_600_000).toISOString(),
    fuel: 'coal',
  };

  it('links the title when the row carries a followable URL', () => {
    const html = popupHtml(props, spec(), provenance, NOW);
    expect(html).toContain('href="https://news.example/story-1"');
    expect(html).toContain('Grid operator reports outage');
  });

  /* PIN POPUP-XSS: target=_blank hands the opened page a live window.opener
     back into the globe unless both tokens are present. */
  it('PIN POPUP-XSS: every link carries noopener and noreferrer', () => {
    const html = popupHtml(props, spec(), provenance, NOW);
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  /* PIN POPUP-XSS: a hostile href must not silently become a dead <a>; the
     title has to survive as readable text instead. */
  it('PIN POPUP-XSS: renders the title as text when the URL is not followable', () => {
    const html = popupHtml({ ...props, url: 'javascript:alert(1)' }, spec(), provenance, NOW);
    expect(html).not.toContain('<a');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Grid operator reports outage');
  });

  it('PIN POPUP-XSS: escapes a headline that contains markup', () => {
    const html = popupHtml(
      { ...props, title: '<img src=x onerror=alert(1)>' }, spec(), provenance, NOW,
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('prefers the row publisher and falls back to the catalogue source', () => {
    expect(popupHtml(props, spec(), provenance, NOW)).toContain('Reuters');
    expect(popupHtml({ ...props, publisher: '' }, spec(), provenance, NOW))
      .toContain('World Resources Institute');
    expect(popupHtml(props, spec({ sourceField: undefined }), provenance, NOW))
      .toContain('World Resources Institute');
  });

  /* The query door carries licence verbatim onto every answer. A reader
     looking at a pin is a consumer of that data too — including when the
     licence says the terms have not been read. */
  it('emits the catalogue licence verbatim, unread terms included', () => {
    expect(popupHtml(props, spec(), provenance, NOW)).toContain('NOT READ.');
  });

  it('renders extra fields and skips the ones the row has no value for', () => {
    const html = popupHtml(
      props,
      spec({ fields: [['Fuel', 'fuel'], ['Capacity', 'capacityMw']] }),
      provenance,
      NOW,
    );
    expect(html).toContain('Fuel');
    expect(html).toContain('coal');
    expect(html).not.toContain('Capacity');
  });

  it('slices extra fields at the cap even when the validator never ran', () => {
    const fields = Array.from({ length: MAX_POPUP_FIELDS + 3 }, (_, i) => [`L${i}`, `p${i}`]) as [string, string][];
    const row = Object.fromEntries(fields.map(([, p], i) => [p, `v${i}`]));
    const html = popupHtml({ ...props, ...row }, spec({ fields }), provenance, NOW);
    expect(html).toContain(`L${MAX_POPUP_FIELDS - 1}`);
    expect(html).not.toContain(`L${MAX_POPUP_FIELDS}`);
  });

  it('still opens for a feature with no title rather than failing on one row', () => {
    const html = popupHtml({}, spec(), provenance, NOW);
    expect(html).toContain('gen-popup');
    expect(html).toContain(provenance.source);
  });
});

describe('popupHtml list, for a source that filters by area', () => {
  const listSpec = spec({ titleField: 'label', listField: 'stories', urlField: undefined });
  const stories = [
    { title: 'First story', url: 'https://a.example/1', publisher: 'Reuters', at: new Date(NOW - 3_600_000).toISOString() },
    { title: 'Second story', url: 'https://b.example/2', publisher: 'AP', at: null },
    { title: 'Third story', url: null, publisher: null, at: null },
  ];
  const props = { label: '3 stories · krakow', stories };

  /* The whole point of the aggregate marker: worldnewsapi cannot pin a story,
     but every story still keeps its own click-through. */
  it('gives every entry its own link', () => {
    const html = popupHtml(props, listSpec, provenance, NOW);
    expect(html).toContain('href="https://a.example/1"');
    expect(html).toContain('href="https://b.example/2"');
    expect(html).toContain('First story');
    expect(html).toContain('Second story');
  });

  it('renders an entry with no link as readable text, not a dead anchor', () => {
    const html = popupHtml(props, listSpec, provenance, NOW);
    expect(html).toContain('Third story');
    expect(html.match(/<a /g) ?? []).toHaveLength(2);
  });

  /* PIN POPUP-XSS: a news list is the highest-volume path for hostile content
     in the whole popup, and it is the one most likely to be added later without
     the title's care. */
  it('PIN POPUP-XSS: escapes list titles and refuses list hrefs that are not http', () => {
    const hostile = [{ title: '<script>alert(1)</script>', url: 'javascript:alert(1)', publisher: null, at: null }];
    const html = popupHtml({ ...props, stories: hostile }, listSpec, provenance, NOW);

    expect(html).not.toContain('<script');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;script&gt;');
  });

  it('PIN POPUP-XSS: every list link carries noopener and noreferrer', () => {
    const html = popupHtml(props, listSpec, provenance, NOW);
    const anchors = html.match(/<a [^>]*>/g) ?? [];
    expect(anchors.length).toBeGreaterThan(0);
    for (const a of anchors) expect(a).toContain('rel="noopener noreferrer nofollow"');
  });

  /* Said out loud rather than truncated silently, for the same reason the query
     door reports `matched` alongside a clamped limit. */
  it('caps the list and says how many it did not show', () => {
    const many = Array.from({ length: MAX_POPUP_LIST + 4 }, (_, i) => ({
      title: `Story ${i}`, url: `https://x.example/${i}`, publisher: null, at: null,
    }));
    const html = popupHtml({ ...props, stories: many }, listSpec, provenance, NOW);

    expect(html).toContain(`Story ${MAX_POPUP_LIST - 1}`);
    expect(html).not.toContain(`Story ${MAX_POPUP_LIST}`);
    expect(html).toContain('and 4 more');
  });

  it('renders nothing for a missing or empty list, rather than an empty box', () => {
    for (const value of [undefined, null, [], 'not a list', 42]) {
      const html = popupHtml({ ...props, stories: value }, listSpec, provenance, NOW);
      expect(html, JSON.stringify(value)).not.toContain('gen-popup-list');
    }
  });

  it('skips a malformed entry without dropping the rest of the list', () => {
    const mixed = [null, 'not an entry', stories[0]];
    const html = popupHtml({ ...props, stories: mixed }, listSpec, provenance, NOW);
    expect(html).toContain('First story');
  });

  it('reports a listField that names no property', () => {
    expect(popupSpecProblems(spec({ listField: '' }), 'news').join(' ')).toContain('listField');
  });
});

/* ── WHAT THE OPERATOR ACTUALLY SAW, AND WHY IT READ AS A DEAD FEATURE ──
   Two rendering faults, screenshotted from the running app, each of which made
   a working source look like a broken one. Both are here because neither was
   visible as a fault: the popup opened, it was laid out correctly, and what it
   contained was catalogue prose and nothing else. */
describe('the popup faults that looked like missing news', () => {
  const newsProvenance: PopupProvenance = {
    // The real news_probe row. Written to be read in a catalogue.
    source: 'Varies by provider: this layer is a window onto whichever on-demand source the asker names, and each answer carries that source and its licence verbatim.',
    licence: 'Varies by provider and is carried on each answer rather than stated here, because this row has more than one upstream and they do not share terms.',
  };

  const newsSpec = spec({
    titleField: 'label',
    sourceField: 'publisher',
    sourceFallbackField: 'provider',
    listField: 'stories',
  });

  /* GDELT's events export carries a source URL and no masthead, so `publisher`
     is null on every row and the byline fell through to the sentence above.
     Every pin wore a 200-character essay where a name belongs. */
  it('does not print the catalogue essay as a byline', () => {
    const html = popupHtml(
      { label: 'Athens, AttikiR, Greece', publisher: null, provider: 'gdelt', geoPrecision: 'point' },
      newsSpec, newsProvenance, NOW,
    );

    expect(html).toContain('gdelt');
    expect(html, 'the catalogue prose was rendered as the byline')
      .not.toContain('window onto whichever on-demand source');
  });

  it('still prefers a real publisher when the row has one', () => {
    const html = popupHtml(
      { label: 'A story', publisher: 'Reuters', provider: 'worldnews' },
      newsSpec, newsProvenance, NOW,
    );
    expect(html).toContain('Reuters');
  });

  /* maplibre serialises feature properties across its worker boundary, so the
     aggregate marker's `stories` ARRIVES AS A JSON STRING. Array.isArray said
     no, the list rendered as nothing, and "25 stories · tokyo" opened with an
     empty body — which reads as a source that returned nothing rather than a
     list that was never parsed. */
  it('renders the stories when they arrive JSON-encoded, as maplibre sends them', () => {
    const stories = [
      { title: 'First story', url: 'https://example.com/1', publisher: 'Reuters', at: null },
      { title: 'Second story', url: 'https://example.com/2', publisher: 'AP', at: null },
    ];
    const html = popupHtml(
      { label: '2 stories · tokyo', publisher: null, provider: 'worldnews', stories: JSON.stringify(stories) },
      newsSpec, newsProvenance, NOW,
    );

    expect(html, 'the list was dropped because it was a string').toContain('First story');
    expect(html).toContain('Second story');
    expect(html).toContain('https://example.com/2');
  });

  it('renders them just the same when they arrive as a real array', () => {
    const html = popupHtml(
      { label: '1 story · tokyo', stories: [{ title: 'Only story', url: 'https://example.com/1', publisher: null, at: null }] },
      newsSpec, newsProvenance, NOW,
    );
    expect(html).toContain('Only story');
  });

  /* A property that merely shares the name is not a list, and guessing at one
     would be worse than showing nothing. */
  it('shows no list when the value is not a list at all', () => {
    for (const bad of ['not json', '{"a":1}', '', 42, null]) {
      const html = popupHtml({ label: 'x', stories: bad }, newsSpec, newsProvenance, NOW);
      expect(html, JSON.stringify(bad)).not.toContain('gen-popup-item');
    }
  });
});
