/**
 * Opening a form is timed (bw-pjwd.4, docs/design/action-latency.md "Forms"): `beadweaver.mergeReviewBead` to the
 * decision form, `beadweaver.openBead` to the bead panel, `beadweaver.answerAsk` to the ask form. Budget class
 * "local form".
 *
 * Each of those panels sets its page with a content digest (`PaintChannel.setHtml(build, digest)`) and the page
 * acks it back with its paint ack: `{beadId, kind, loaded}` as JSON. A sample's expectation is the real form for
 * its bead: `loaded` true and the form's own `kind`. A placeholder (`loaded: false`) satisfies none, so it never
 * closes the shown mark. A page that says it cannot show the bead (`kind: 'message'`, with the `error` it shows) ends
 * the sample as `failed` with that text as the reason. Nothing here asks a panel to render or paint: it reads the
 * acks and responsive reports that happen anyway. No `vscode` import.
 */

import type { ActionLatency, ActionSample } from './actionLatency';

/** What a form page reports it shows. */
export interface FormDigest {
  beadId: string;
  /** The form: 'decision' | 'bead' | 'ask', or 'message' for the page that says why the bead cannot be shown. */
  kind: string;
  /** False for a loading placeholder: not the real content. */
  loaded: boolean;
  /** For `kind: 'message'`: the text the page shows. */
  error?: string;
  /** What the page shows of the beads a state action is waiting on (bw-pjwd.5). */
  states?: unknown;
}

export const FORM_CLASS = 'local form';

/** `states`: what the page shows of the beads with an open state action (bw-pjwd.5, stateLatency.ts); a form sample ignores it. */
export const formDigest = (beadId: string, kind: string, loaded = true, error?: string, states?: unknown): FormDigest => ({ beadId, kind, loaded, ...(error === undefined ? {} : { error }), ...(states === undefined ? {} : { states }) });

/** The digest string a page's ack carried, or undefined when it is not one of ours. */
export function parseFormDigest(raw: unknown): FormDigest | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  try {
    const d = JSON.parse(raw) as Partial<FormDigest> | null;
    return d && typeof d.beadId === 'string' && typeof d.kind === 'string' && typeof d.loaded === 'boolean'
      ? { beadId: d.beadId, kind: d.kind, loaded: d.loaded, ...(typeof d.error === 'string' ? { error: d.error } : {}) }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Starts form samples and routes their paint acks, responsive reports and refusals. */
export class FormLatency {
  private readonly open = new Map<string, ActionSample>();

  constructor(private readonly latency: ActionLatency) {}

  /** The clock starts now: `action` was invoked for `beadId`, to be answered by `view` showing a `kind` form. */
  begin(action: string, view: string, kind: string, beadId: string): ActionSample {
    const sample = this.latency.begin({
      action,
      beadId,
      class: FORM_CLASS,
      awaitResponsive: true,
      views: [{ view, expect: [{ tag: 'confirmed', matches: (c) => isReal(c, beadId, kind) }] }],
    });
    this.forget();
    this.open.set(key(view, beadId), sample);
    return sample;
  }

  /** The action refused before any form could show: the error with its reason was shown instead. */
  refused(action: string, view: string, beadId: string, reason: string): void {
    this.latency.begin({ action, beadId, class: FORM_CLASS, views: [{ view, expect: [] }] }).fail(reason);
  }

  /** Paint-ack entry point: the digest a page reported with its ack. */
  onPaint(view: string, digest: string | undefined): void {
    const d = parseFormDigest(digest);
    if (d?.kind === 'message' && d.error !== undefined) {
      const sample = this.open.get(key(view, d.beadId));
      this.open.delete(key(view, d.beadId));
      sample?.fail(d.error);
      return;
    }
    this.latency.onPaint(view, d);
  }

  onResponsive(view: string): void {
    this.latency.onResponsive(view);
    this.forget();
  }

  private forget(): void {
    for (const [k, s] of this.open) {
      if (!s.open) {
        this.open.delete(k);
      }
    }
  }
}

const key = (view: string, beadId: string): string => `${view}\0${beadId}`;

const isReal = (content: unknown, beadId: string, kind: string): boolean => {
  const d = content as Partial<FormDigest> | undefined;
  return d?.beadId === beadId && d.kind === kind && d.loaded === true;
};
