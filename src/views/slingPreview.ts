/**
 * Sling preview (bw-jmqz.1): what Sling Epic… will get, before anything launches. Shows the epic's
 * customer value (customerValueOf, bw-ermd), its children in start order by blocker tier
 * (epicSlingIds/openBlockers, epicSling.ts), how many run at once under the concurrency cap, which
 * criteria are [review] and will need a human, and the estimate (estimate.ts) over this project's own
 * merged beads. Confirm calls the existing `DispatchActions.slingEpic` once; Cancel launches nothing.
 * Its own panel (slingPreviewHtml.ts, ./html.ts), not the Dispatch webview.
 */

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { logWebviewMessage } from './verbLog';
import { Issue } from '../backend/types';
import { BatchSlingResult } from '../dispatch/actions';
import { customerValueOf } from '../dispatch/conventions';
import type { BillingMode } from '../dispatch/billingMode';
import type { CapacityReading } from '../dispatch/capacity';
import { Estimate, estimateOf } from '../dispatch/estimate';
import { epicSlingIds, openBlockers } from '../dispatch/epicSling';
import { reviewCriteriaOf } from '../dispatch/verify';
import { esc } from './html';
import { renderSlingPreview } from './slingPreviewHtml';

export interface SlingPreviewChild {
  id: string;
  title: string;
  /** Wave index within this sling: 0 starts at once; n waits for every earlier tier to close first. */
  tier: number;
  reviewCriteria: number;
  /** Ids this child still waits on, restricted to others in this same sling -- an already-closed or outside blocker never shows here, since it does not delay the sling. */
  blockedBy: readonly string[];
}

export interface SlingPreview {
  epicId: string;
  epicTitle: string;
  customerValue?: string;
  /** In start order (epicSlingIds): blockers before the beads they block. */
  children: SlingPreviewChild[];
  /** Total [review] criteria across every child: what Merge will approve on the human's behalf, eventually. */
  reviewCount: number;
  /** The concurrent-session cap (DispatchPrefs.cap); how many of `children` start at once versus queue. */
  cap: number;
  estimate: Estimate;
  /** How a session started now is billed (bw-stxq.6): decides the unit the expected cost is shown in; undefined when unknown. */
  billingMode?: BillingMode;
  /** `beadweaver.cost.priceMultiplier`, applied to the expected charge in API billing; 1 when absent. */
  priceMultiplier?: number;
}

/** What the preview needs to state the expected cost in the user's own unit (bw-stxq.6). */
export interface SlingPreviewCostOptions {
  billingMode?: BillingMode;
  priceMultiplier?: number;
  /** The capacity reading history, oldest first, for a plan user's expected share of the window and week. */
  readings?: readonly CapacityReading[];
}

/** The preview Sling Epic shows before it launches anything; undefined when `epicId` names no known issue. */
export function buildSlingPreview(all: readonly Issue[], epicId: string, cap: number, cost: SlingPreviewCostOptions = {}): SlingPreview | undefined {
  const epic = all.find((i) => i.id === epicId);
  if (!epic) {
    return undefined;
  }
  const order = epicSlingIds(all, epicId);
  const byId = new Map(all.map((i): [string, Issue] => [i.id, i]));
  const tierOf = new Map<string, number>();
  const children: SlingPreviewChild[] = order.map((id) => {
    const issue = byId.get(id)!;
    const blockedBy = openBlockers(issue, all).filter((b) => order.includes(b));
    const tier = blockedBy.length === 0 ? 0 : 1 + Math.max(...blockedBy.map((b) => tierOf.get(b) ?? 0));
    tierOf.set(id, tier);
    return { id, title: issue.title, tier, reviewCriteria: reviewCriteriaOf(issue.acceptanceCriteria).length, blockedBy };
  });
  return {
    epicId,
    epicTitle: epic.title,
    customerValue: customerValueOf(epic.description),
    children,
    reviewCount: children.reduce((n, c) => n + c.reviewCriteria, 0),
    cap,
    estimate: estimateOf(all, cost.readings),
    ...(cost.billingMode ? { billingMode: cost.billingMode } : {}),
    ...(cost.priceMultiplier !== undefined ? { priceMultiplier: cost.priceMultiplier } : {}),
  };
}

export const SLING_PREVIEW_VIEW_TYPE = 'beadweaver.slingPreview';

/** Everything the panel touches outside itself, so tests can substitute each. */
export interface SlingPreviewDeps {
  listIssues: () => Promise<Issue[]>;
  cap: () => number;
  /** Confirm's single call (docs/design/conventions.md); Cancel never reaches this. */
  slingEpic: (epicId: string) => Promise<BatchSlingResult[]>;
  showError: (message: string) => void;
  /**
   * The checks `enqueueMany` leaves out of its one-second budget (the store check, bw-pbhb), run while the human reads
   * the preview: a message replaces the preview when one fails. Optional so a fixture exercising none of this need not implement it.
   */
  preflight?: () => Promise<string | undefined>;
  /** The unit the expected cost is shown in (bw-stxq.6); absent means the plain list-price Cost row. Read when the preview is built. */
  costOptions?: () => SlingPreviewCostOptions;
  /** After a confirm actually ran `slingEpic`, so the caller can report what was slung and refresh. */
  onConfirmed?: (epicId: string, results: BatchSlingResult[]) => void;
}

/** Sling Epic…'s preview, in its own editor tab: Confirm calls `slingEpic` once; Cancel disposes without calling it. */
export class SlingPreviewPanel {
  readonly panel: vscode.WebviewPanel;
  private preview: SlingPreview | undefined;
  private confirmed = false;

  static async open(epicId: string, deps: SlingPreviewDeps): Promise<SlingPreviewPanel> {
    const p = new SlingPreviewPanel(epicId, deps);
    await p.render();
    return p;
  }

  private constructor(
    private readonly epicId: string,
    private readonly deps: SlingPreviewDeps,
  ) {
    this.panel = vscode.window.createWebviewPanel(SLING_PREVIEW_VIEW_TYPE, `Start preview: ${epicId}`, vscode.ViewColumn.Active, {
      enableScripts: true,
    });
    this.panel.webview.onDidReceiveMessage((m) => (logWebviewMessage('slingPreview', m), void this.handleMessage(m)));
  }

  /** Public for tests: a webview cannot be driven from the extension host. */
  async handleMessage(message: unknown): Promise<void> {
    const type = (message as { type?: unknown } | undefined)?.type;
    if (type === 'cancel') {
      this.panel.dispose();
      return;
    }
    if (type !== 'confirm' || this.confirmed || !this.preview) {
      return;
    }
    this.confirmed = true;
    // bw-pbhb: the panel says so at once; the write that follows is the only thing left to wait for.
    this.panel.webview.html = pendingHtml(`Queuing ${this.preview.children.length} children of ${this.epicId}…`);
    try {
      const results = await this.deps.slingEpic(this.epicId);
      this.deps.onConfirmed?.(this.epicId, results);
    } catch (err) {
      this.deps.showError(`Could not start ${this.epicId}: ${(err as Error).message}`);
    }
    this.panel.dispose();
  }

  private async render(): Promise<void> {
    let text = '';
    try {
      this.preview = buildSlingPreview(await this.deps.listIssues(), this.epicId, this.deps.cap(), this.deps.costOptions?.());
      if (!this.preview) {
        text = `${this.epicId} is not a known epic.`;
      } else {
        const problem = await this.deps.preflight?.();
        if (problem !== undefined) {
          this.preview = undefined;
          text = problem;
        }
      }
    } catch (err) {
      text = (err as Error).message;
    }
    this.panel.webview.html = this.preview ? renderSlingPreview(this.preview, crypto.randomBytes(16).toString('hex')) : pendingHtml(text);
  }
}

const pendingHtml = (text: string): string =>
  `<!DOCTYPE html><html><body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground)"><p>${esc(text)}</p></body></html>`;
