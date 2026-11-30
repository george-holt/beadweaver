/**
 * A softer way to draw the eye than HIGHLIGHT's 3 px gold outline (beatCues.ts), which the user finds reads as an ASCII
 * border. Page or webview expressions like HIGHLIGHT, document-agnostic the same way (they work on `el.ownerDocument`, so
 * they run from a webview's outer frame against its inner document). Three looks, chosen by the element unless `mode` says:
 *
 *   block   a card, column, panel or paragraph: every other part of the page dims to 40% and the element gets a warm
 *           translucent wash and a soft glow (no edge)
 *   text    a phrase: a highlighter-pen swipe over the lower part of the words
 *   button  a button or link: one expanding ring that fades, twice, and a faint warm glow left behind so a held frame
 *           still shows which one
 *
 * The colour is HIGHLIGHT's gold so the film keeps one accent. `el.__bwPulse` is the button's animation (the Web Animations
 * API, so a still can be taken at a chosen phase: `pause()` and set `currentTime`).
 */

export const ACCENT = '229, 192, 123';

const CLEAR_BODY = `
  for (const o of d.querySelectorAll('[data-bw-dim]')) { o.style.opacity = ''; o.style.transition = ''; o.removeAttribute('data-bw-dim'); }
  for (const o of d.querySelectorAll('[data-bw-wrap]')) { o.replaceWith(...o.childNodes); }
  for (const o of d.querySelectorAll('[data-bw-emphasis]')) {
    if (o.__bwPulse) { o.__bwPulse.cancel(); o.__bwPulse = undefined; }
    for (const p of ['background-image', 'box-shadow', 'border-radius', 'padding', 'margin', 'box-decoration-break', '-webkit-box-decoration-break', 'outline']) o.style.removeProperty(p);
    o.removeAttribute('data-bw-emphasis');
  }`;

/** A function of a document: clears every emphasis EMPHASIS drew in it. Returns true. */
export const CLEAR_EMPHASIS = `((d) => {${CLEAR_BODY}
  return true;
})`;

/** A function of an element and an optional mode ('block' | 'text' | 'button'): the last emphasis in its document cleared, this one drawn. Returns true. */
export const EMPHASIS = `((el, mode) => {
  const d = el.ownerDocument;
  const view = d.defaultView;${CLEAR_BODY}
  const kind = mode || (el.matches('button, a[href], [role=button], input[type=button], input[type=submit]') ? 'button' : view.getComputedStyle(el).display.startsWith('inline') ? 'text' : 'block');
  const wash = 'rgba(${ACCENT}, 0.14)';
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.setAttribute('data-bw-emphasis', kind);
  if (kind === 'block') {
    // Dim every other part of the page: at each level from the element up to the body, its siblings.
    for (let n = el; n.parentElement; n = n.parentElement) {
      for (const s of n.parentElement.children) {
        if (s !== n && !/^(STYLE|SCRIPT|LINK)$/.test(s.tagName)) { s.style.transition = 'opacity 400ms ease'; s.style.opacity = '0.4'; s.setAttribute('data-bw-dim', ''); }
      }
    }
    el.style.backgroundImage = 'linear-gradient(' + wash + ', ' + wash + ')';
    el.style.borderRadius = '6px';
    el.style.boxShadow = '0 0 0 2px ' + wash + ', 0 0 12px 1px rgba(${ACCENT}, 0.22)';
  } else if (kind === 'text') {
    // A highlighter pen over the lower part of the words, kept across a line break. The words go in an inline wrapper, so
    // the swipe is under the words and not across a block or flex item as wide as its row.
    const wrap = d.createElement('span');
    wrap.setAttribute('data-bw-wrap', '');
    wrap.setAttribute('data-bw-emphasis', kind);
    wrap.append(...el.childNodes);
    el.append(wrap);
    el.removeAttribute('data-bw-emphasis');
    wrap.style.backgroundImage = 'linear-gradient(transparent 30%, rgba(${ACCENT}, 0.42) 30%, rgba(${ACCENT}, 0.42) 96%, transparent 96%)';
    wrap.style.boxDecorationBreak = 'clone';
    wrap.style.setProperty('-webkit-box-decoration-break', 'clone');
    wrap.style.borderRadius = '3px';
    wrap.style.padding = '0.05em 0.3em';
    wrap.style.margin = '0 -0.3em';
  } else {
    // A thin ring leaves the button and fades, twice; a faint warm glow stays.
    el.style.boxShadow = '0 0 10px 1px rgba(${ACCENT}, 0.4)';
    el.__bwPulse = el.animate(
      [{ outline: '2px solid rgba(${ACCENT}, 0.95)', outlineOffset: '0px' }, { outline: '2px solid rgba(${ACCENT}, 0)', outlineOffset: '10px' }],
      { duration: 1400, iterations: 2, easing: 'ease-out' },
    );
  }
  return true;
})`;
