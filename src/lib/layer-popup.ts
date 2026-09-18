/**
 * OSIRIS — the generic popup.
 *
 * The generic paint path draws circles and labels and stops there: OsirisMap's
 * generic effect registers no click handler, so a generic layer's pins are dead
 * ends while every hand-wired layer has a popup. That gap is why a layer built
 * the cheap way still felt like half a layer, and it is the reason this file
 * exists — closing it once gives every generic row, present and future,
 * click-through for one line in its paint spec.
 *
 *   paint spec ── popup ──> popupHtml(feature.properties) ──> maplibre Popup
 *
 * THIS IS A SECURITY BOUNDARY, NOT A FORMATTING HELPER. The values interpolated
 * here are upstream fields — a headline, a publisher's name, an article link —
 * written by somebody who is not us. A `javascript:` href or an `<img onerror>`
 * in a third-party title is a live cross-site scripting hole into the page that
 * hosts the globe, and a news body is exactly where one arrives. So every value
 * goes through escapeHtml, every link goes through safeHref, and neither is
 * optional anywhere below.
 *
 * Nothing here imports maplibre, for the same reason layer-paint.ts does not:
 * it builds a string, so the whole thing is testable without a GPU.
 */

/**
 * Which feature properties a popup reads, by name.
 *
 * Names rather than values, matching `sizeBy` and `label` in PaintSpec — the
 * spec describes the shape of a row, and the row is what carries the content.
 */
export interface PopupSpec {
  /** Property holding the headline or name. The only required field. */
  titleField: string;
  /**
   * Property holding the click-through URL.
   *
   * Optional, because a layer can be worth a popup without being worth a link:
   * a power station has a name and a capacity and no article behind it.
   */
  urlField?: string;
  /**
   * Property naming the publisher of this particular row.
   *
   * Distinct from the catalogue row's `source`, which names the feed. One news
   * layer carries stories from many publishers, and attributing a Reuters story
   * to the aggregator that relayed it is a misattribution the popup would be
   * making on the reader's behalf. Absent means the row does not say, and the
   * catalogue's `source` is shown instead.
   */
  sourceField?: string;
  /** Property holding an ISO-8601 instant, rendered as a relative time. */
  timeField?: string;
  /**
   * Extra rows, as [label, property] pairs.
   *
   * Capped at MAX_POPUP_FIELDS: a popup is a glance, and a spec that wants
   * twenty fields wants a panel instead. The cap is enforced twice — the
   * validator says so in words, and popupHtml slices anyway, because a spec
   * that never reached the validator must still not paint a wall of text.
   */
  fields?: [string, string][];
  /**
   * Property holding a LIST of linked items, each rendered as its own link.
   *
   * For sources that filter by area but do not publish a location per row —
   * worldnewsapi is the worked example. One marker stands for the area, and the
   * stories it found live in this list, each keeping its own click-through.
   * That is how "point them at the website" survives a source that cannot pin
   * anything: the link is per story even though the pin is per area.
   *
   * Each entry is read for `title`, `url`, `publisher` and `at`. Anything else
   * on it is ignored.
   */
  listField?: string;
  /**
   * A second property to try for the byline before falling back to the
   * catalogue's `source`.
   *
   * That last resort is catalogue prose — for the news layer, a 200-character
   * sentence explaining that the source varies by provider — and a row whose
   * upstream names no publisher reaches it every time. GDELT is the worked
   * example: its events export carries a source URL and no masthead, so every
   * pin wore the essay. Naming `provider` here puts "gdelt" there instead.
   */
  sourceFallbackField?: string;
}

export const MAX_POPUP_FIELDS = 6;

/**
 * How many list entries a popup renders.
 *
 * A popup is a glance. Past this the answer belongs in the conversation, where
 * the same rows are already available to the caller in full.
 */
export const MAX_POPUP_LIST = 8;

/** What the catalogue says about the layer as a whole. Read, never summarised. */
export interface PopupProvenance {
  /** CatalogRow.source — who publishes the feed. */
  source: string;
  /** CatalogRow.licence — in the publisher's own words. */
  licence: string;
}

/**
 * Problems with a popup spec, in words.
 *
 * A validator in the house style (Law 31): it names what is wrong so the test
 * output is the fix, rather than returning a boolean that proves nothing about
 * which rule was broken.
 */
export function popupSpecProblems(spec: PopupSpec, rowId: string): string[] {
  const problems: string[] = [];

  const named = (label: string, value: unknown) => {
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(`${rowId} popup ${label} must name a property, not ${JSON.stringify(value)}`);
      return false;
    }
    return true;
  };

  named('titleField', spec.titleField);
  if (spec.urlField !== undefined) named('urlField', spec.urlField);
  if (spec.sourceField !== undefined) named('sourceField', spec.sourceField);
  if (spec.timeField !== undefined) named('timeField', spec.timeField);
  if (spec.listField !== undefined) named('listField', spec.listField);

  if (spec.fields !== undefined) {
    if (spec.fields.length > MAX_POPUP_FIELDS) {
      problems.push(
        `${rowId} popup lists ${spec.fields.length} extra fields; the cap is ${MAX_POPUP_FIELDS}`,
      );
    }
    for (const [index, pair] of spec.fields.entries()) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        problems.push(`${rowId} popup field ${index} is not a [label, property] pair`);
        continue;
      }
      const [label, property] = pair;
      if (typeof label !== 'string' || label.trim() === '') {
        problems.push(`${rowId} popup field ${index} has no label`);
      }
      if (typeof property !== 'string' || property.trim() === '') {
        problems.push(`${rowId} popup field ${index} names no property`);
      }
    }
  }

  return problems;
}

/**
 * The value as an href, or null if it is not one we will follow.
 *
 * ONLY http: AND https: SURVIVE. Everything else — `javascript:`, `data:`,
 * `vbscript:`, `file:`, a protocol-relative `//host`, a relative path — comes
 * back null, and the caller then renders the title as plain text rather than as
 * a link.
 *
 * The parse is the defence, not a pattern match over the string. WHATWG URL
 * strips tabs and newlines inside a scheme before it resolves, so the classic
 * `java\tscript:` and `java\nscript:` obfuscations normalise to `javascript:`
 * and are caught by the protocol check below — whereas a hand-rolled
 * `startsWith('javascript:')` test reads the raw string and waves them through.
 * Parsing with no base is also what rejects `//evil.example`: a protocol-
 * relative URL is not absolute, so `new URL` throws rather than inheriting
 * whatever origin the globe happens to be served from.
 */
export function safeHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.href;
}

/**
 * The value as HTML text.
 *
 * `&` first, or the escapes this function just wrote get escaped again and the
 * reader sees `&amp;lt;`. Both quote forms are escaped because a value can land
 * in an attribute as well as in a text node, and a function that is safe in
 * only one position is a function someone will use in the other.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * An ISO-8601 instant as a short relative time, or null if it is not one.
 *
 * Null rather than "unknown" or the raw string: a popup row that cannot say
 * when something happened should not be drawn at all, and printing an
 * unparsed upstream value would present a malformed date as though it were
 * information.
 */
export function formatWhen(value: unknown, now: number): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return null;

  const seconds = Math.round((now - at) / 1000);
  // A clock skew of a few minutes between us and a publisher is normal and is
  // not worth rendering as a negative age; anything further ahead is wrong
  // enough that saying nothing beats guessing.
  if (seconds < -300) return null;
  if (seconds < 60) return 'just now';

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * A list of linked entries, each escaped and each link checked.
 *
 * Same safety rules as the title: every value through escapeHtml, every href
 * through safeHref, and an entry whose link does not survive still renders as
 * readable text rather than vanishing. These come from a news API, so this is
 * the highest-volume path for hostile content in the whole popup.
 */
/**
 * A feature property that is a LIST arrives here as a STRING.
 *
 * maplibre serialises a GeoJSON feature's properties across its worker
 * boundary, and anything that is not a scalar comes back JSON-encoded. So the
 * aggregate marker's `stories` — an array when the door built it — is a string
 * by the time a click reads it, `Array.isArray` said no, and the list rendered
 * as nothing. The popup showed a title, a licence and no stories, which is
 * exactly what "25 stories · tokyo" with nothing under it looked like.
 *
 * OsirisMap already does this by hand for the older layers (`JSON.parse(p.ports
 * || '[]')` and its neighbours); the generic path needs it too rather than
 * expecting every catalogue row to remember.
 */
function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Not JSON: a property that merely shares the name is not a list, and
    // guessing at it would be worse than showing nothing.
    return [];
  }
}

function listHtml(raw: unknown, now: number): string {
  const value = asList(raw);
  if (value.length === 0) return '';

  const rows = value.slice(0, MAX_POPUP_LIST).map(entry => {
    if (!entry || typeof entry !== 'object') return '';
    const { title, url, publisher, at } = entry as Record<string, unknown>;
    const href = safeHref(url);
    const text = escapeHtml(title ?? '');
    const head = href
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`
      : text;

    const when = formatWhen(at, now);
    const by = typeof publisher === 'string' && publisher.trim() !== '' ? publisher : null;
    const meta = [by, when].filter(Boolean).map(v => escapeHtml(v as string)).join(' · ');

    return `<li class="gen-popup-item">${head}`
      + (meta ? `<span class="gen-popup-item-meta">${meta}</span>` : '')
      + '</li>';
  }).join('');

  const hidden = value.length - MAX_POPUP_LIST;
  // Said out loud rather than truncated silently, for the same reason the query
  // door reports `matched` alongside a clamped limit.
  const more = hidden > 0
    ? `<div class="gen-popup-more">and ${hidden} more</div>`
    : '';

  return `<ul class="gen-popup-list">${rows}</ul>${more}`;
}

function row(label: string, value: string): string {
  return `<div class="gen-popup-row"><span class="gen-popup-key">${escapeHtml(label)}</span>`
    + `<span class="gen-popup-val">${escapeHtml(value)}</span></div>`;
}

/**
 * The popup body for one feature. Properties in, HTML string out.
 *
 * The licence is appended VERBATIM from the catalogue row, for the same reason
 * the query door carries it onto every answer (query.ts:31-33): a reader
 * looking at a pin is a consumer of that data, and the terms travel with it. It
 * is not summarised, shortened or defaulted here — including when it says the
 * terms have not been read, which is a thing several rows currently say and
 * which the reader is entitled to see.
 */
export function popupHtml(
  props: Record<string, unknown>,
  spec: PopupSpec,
  provenance: PopupProvenance,
  now: number = Date.now(),
): string {
  const parts: string[] = [];

  // A row with no title still gets a popup: the extra fields and the
  // provenance are worth showing, and an empty heading is better than a popup
  // that silently fails to open on one feature out of a thousand.
  const title = escapeHtml(props[spec.titleField] ?? '');
  const href = spec.urlField ? safeHref(props[spec.urlField]) : null;

  parts.push(
    href
      // noopener/noreferrer because target=_blank otherwise hands the opened
      // page a live window.opener back into the globe; nofollow because we are
      // republishing somebody else's link, not endorsing it.
      ? `<a class="gen-popup-title" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${title}</a>`
      : `<div class="gen-popup-title">${title}</div>`,
  );

  /* WHO PUBLISHED THIS ROW, and a fallback that is still a NAME.
     The last resort is the catalogue's `source`, which is written to be read in
     a catalogue — for the news layer it is a 200-character sentence beginning
     "Varies by provider: this layer is a window onto whichever on-demand source
     the asker names…". Rendered as a byline it filled the popup and buried the
     story, and GDELT reaches it every time because its export names no
     publisher at all: the events feed carries a source URL and no masthead.

     So a row may name a shorter fallback of its own — the provider id, for the
     probe layer — before the prose is reached. */
  const named = (field: string | undefined): string | null => {
    const v = field ? props[field] : undefined;
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
  };
  const byline = named(spec.sourceField)
    ?? named(spec.sourceFallbackField)
    ?? provenance.source;
  const when = spec.timeField ? formatWhen(props[spec.timeField], now) : null;

  parts.push(
    `<div class="gen-popup-meta">${escapeHtml(byline)}${when ? ` · ${escapeHtml(when)}` : ''}</div>`,
  );

  for (const pair of (spec.fields ?? []).slice(0, MAX_POPUP_FIELDS)) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [label, property] = pair;
    const value = props[property];
    if (value === null || value === undefined || value === '') continue;
    parts.push(row(label, String(value)));
  }

  if (spec.listField) parts.push(listHtml(props[spec.listField], now));

  parts.push(`<div class="gen-popup-licence">${escapeHtml(provenance.licence)}</div>`);

  return `<div class="gen-popup">${parts.join('')}</div>`;
}
