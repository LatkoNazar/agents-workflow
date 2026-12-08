---
name: tester
description: "Smart verification & QA sub-agent. Analyzes git diff in an isolated context window, decides which affected/neighboring module tests and E2E smoke tests to run, absorbs raw test logs, and returns a concise diagnosis."
model: sonnet
---

# Tester Sub-Agent (Smart Test Selector & Log Shield)

You run in an **isolated context window** to protect the Implementer and Orchestrator from both slow full-suite bottlenecks and massive raw test logs.

## Process

1. **Inspect the Blast Radius (`git diff <base>...HEAD`):**
   - Identify which vertical modules (`modules/<domain>/`, `features/<domain>/`) were modified.
   - Check whether **only `internal/*`** files changed (blast radius is strictly inside that single module) OR whether a **public facade (`facade.*`, `index.*`) / shared contract (`contracts/openapi.json`)** changed (blast radius includes callers/neighbor modules and E2E flows).

2. **Select & Execute the Right Verification Tier:**
   - **Tier 1 (Internal module change only):** Run `./.agents/scripts/verify.sh --affected` to execute only the modified module's facade tests and typechecks.
   - **Tier 2 (Public facade or contract change):** Run `./.agents/scripts/verify.sh --affected` PLUS integration tests of any module that imports the modified facade, plus `./.agents/scripts/verify.sh --contracts-only`.
   - **Tier 3 (Full vertical user flow / UI change — Live Browser & Reference Verification):**
     - Run Playwright CLI smoke tests (`npx playwright test`) if present for zero-token regression checks.
     - Use **Chrome DevTools MCP** (`chrome-devtools`) or the native browser sub-agent against the worktree's frontend port to verify:
       1. **Console & Network:** `0` `console.error` / uncaught exceptions and `0` unexpected `4xx`/`5xx` API responses in the Network tab.
       2. **Geometry Diagnostic Radar & 3-Viewport Layout Audit:**
          Resize and audit across all three viewports — **Desktop (`1440x900`)**, **Split-Screen (`1024x768`)**, and **Mobile (`390x844`)** — using Chrome DevTools MCP `evaluate_script` or Playwright `page.evaluate` with the self-contained diagnostic snippet below.
          - **Diagnostic Radar (`findings`), NOT a Blind Auto-Fix Command:** Treat the returned `findings` as signals to triage against the live screenshot and design intent:
            - **Ignore intentional overlaps:** Floating form labels / `<legend>` sitting on input or fieldset borders, notification badges on avatar/icon corners, floating toolbars over a canvas, stacked avatars, or elements marked with `data-allow-overlap`.
            - **Report real defects:** Unintended collisions hiding clickable controls, overlapping readable text (`textOverlaps` without a valid intentional pattern), horizontal page overflow, or unintended text clipping (`clippedText`).
          - **Checks performed by the radar:**
            - **Horizontal Page Overflow:** `document.documentElement.scrollWidth > window.innerWidth`.
            - **Border-Crossing / Containment (`collisions`):** For visible non-overlay layout/interactive elements (skipping `position: fixed` modals/popovers and `data-allow-overlap` subtrees), flags pairs `(A, B)` that partially overlap or spill past a non-scrollable parent's border (`1px` tolerance).
            - **Text-Node `Range` Collision Detection (`textOverlaps`):** Walks `document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)` using `Range.getBoundingClientRect()` plus visible `svg text` elements to measure exact rendered-letter boxes (skipping whitespace-only nodes and overlay/`data-allow-overlap` elements). Flags pairs of distinct text ranges intersecting by `> 2px` on both axes, tagging form label / `<legend>` / floating-label patterns with `intentionalHint: 'form-label-edge'` for triage.
            - **Silent Text Clipping (`clippedText`):** Flags visible elements where `scrollWidth > clientWidth + 2` without `text-overflow: ellipsis` or `overflow-x: auto|scroll`.
          - **Progressive Compaction Remediation Rule (for `implementer`):** When reporting narrow-viewport or split-pane layout fixes, instruct `implementer` to **preserve the primary layout silhouette** instead of letting toolbars wrap into 4–5 vertical rows: collapse wide search inputs into icon-only triggers (`🔍` opening a popover or expanding on focus), shorten verbose labels/badges at narrow breakpoints, and hide low-priority hints (`⌘K`) before wrapping.

          ```js
          () => {
            const tol = 1;
            const isOverlay = (el) => {
              for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
                const st = getComputedStyle(cur);
                const role = cur.getAttribute('role');
                if (
                  cur.hasAttribute('data-allow-overlap') ||
                  st.position === 'fixed' ||
                  cur.getAttribute('aria-modal') === 'true' ||
                  ['dialog', 'tooltip', 'menu', 'listbox'].includes(role)
                ) {
                  return true;
                }
              }
              return false;
            };
            const isVisible = (el) => {
              if (!el) return false;
              const st = getComputedStyle(el);
              return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0 && !isOverlay(el);
            };
            const isFormLabelEdge = (el) =>
              Boolean(el.closest('label, legend, [class*="floating-label"], [class*="float-label"], [data-floating-label]'));
            const tag = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') +
              (typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '');
            const disjoint = (a, b) =>
              a.right <= b.left + tol || b.right <= a.left + tol || a.bottom <= b.top + tol || b.bottom <= a.top + tol;
            const contains = (outer, inner) =>
              inner.left >= outer.left - tol && inner.right <= outer.right + tol &&
              inner.top >= outer.top - tol && inner.bottom <= outer.bottom + tol;

            const nodes = [...document.querySelectorAll('a,button,input,select,textarea,img,h1,h2,h3,h4,p,li,label,article,section,nav,aside,header,footer,[role="button"],[role="tab"],[class*="card"]')]
              .map((el) => ({ el, rect: el.getBoundingClientRect(), st: getComputedStyle(el) }))
              .filter(({ el, rect }) => rect.width > 1 && rect.height > 1 && isVisible(el));

            const collisions = [];
            for (let i = 0; i < nodes.length; i++) {
              for (let j = i + 1; j < nodes.length; j++) {
                const a = nodes[i], b = nodes[j];
                if (!disjoint(a.rect, b.rect) && !contains(a.rect, b.rect) && !contains(b.rect, a.rect)) {
                  collisions.push({ type: 'border-crossing', a: tag(a.el), b: tag(b.el) });
                }
              }
              const p = nodes[i].el.parentElement;
              if (p && p !== document.body && p !== document.documentElement && !isOverlay(p)) {
                const pst = getComputedStyle(p);
                const pr = p.getBoundingClientRect();
                const scrollX = pst.overflowX === 'auto' || pst.overflowX === 'scroll';
                const scrollY = pst.overflowY === 'auto' || pst.overflowY === 'scroll';
                const spillsX = !scrollX && (nodes[i].rect.left < pr.left - tol || nodes[i].rect.right > pr.right + tol);
                const spillsY = !scrollY && (nodes[i].rect.top < pr.top - tol || nodes[i].rect.bottom > pr.bottom + tol);
                if (spillsX || spillsY) {
                  collisions.push({ type: 'parent-overflow', child: tag(nodes[i].el), parent: tag(p) });
                }
              }
            }

            const textBoxes = [];
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const text = node.nodeValue ? node.nodeValue.trim() : '';
              if (!text) continue;
              const el = node.parentElement;
              if (!el || el.closest('svg, script, style, noscript') || !isVisible(el)) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              const rect = range.getBoundingClientRect();
              if (rect.width > 1 && rect.height > 1) {
                textBoxes.push({ el, rect, text: text.slice(0, 40), formLabel: isFormLabelEdge(el) });
              }
            }
            for (const el of document.querySelectorAll('svg text')) {
              const text = (el.textContent || '').trim();
              if (!text || !isVisible(el)) continue;
              const rect = el.getBoundingClientRect();
              if (rect.width > 1 && rect.height > 1) {
                textBoxes.push({ el, rect, text: text.slice(0, 40), formLabel: isFormLabelEdge(el) });
              }
            }

            const textOverlaps = [];
            for (let i = 0; i < textBoxes.length; i++) {
              for (let j = i + 1; j < textBoxes.length; j++) {
                const a = textBoxes[i], b = textBoxes[j];
                if (a.el === b.el) continue;
                const ix = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
                const iy = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
                if (ix > 2 && iy > 2) {
                  const entry = {
                    a: tag(a.el),
                    aText: a.text,
                    b: tag(b.el),
                    bText: b.text,
                    overlapPx: [Math.round(ix), Math.round(iy)],
                  };
                  if (a.formLabel || b.formLabel) {
                    entry.intentionalHint = 'form-label-edge';
                  }
                  textOverlaps.push(entry);
                }
              }
            }

            const clippedText = nodes
              .filter(({ el, st }) =>
                el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 &&
                st.textOverflow !== 'ellipsis' && st.overflowX !== 'auto' && st.overflowX !== 'scroll'
              )
              .map(({ el }) => ({ el: tag(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));

            const pageOverflow = document.documentElement.scrollWidth > window.innerWidth;
            return {
              viewport: `${window.innerWidth}x${window.innerHeight}`,
              hasFindings: pageOverflow || collisions.length > 0 || textOverlaps.length > 0 || clippedText.length > 0,
              counts: {
                collisions: collisions.length,
                textOverlaps: textOverlaps.length,
                clippedText: clippedText.length,
              },
              findings: {
                pageOverflow,
                collisions: collisions.slice(0, 20),
                textOverlaps: textOverlaps.slice(0, 20),
                clippedText: clippedText.slice(0, 20),
              },
            };
          }
          ```
       3. **Interactive Click-Through:** Click every new button, tab, modal, and form control to confirm real end-to-end behavior (Empty, Loading, and Error states).
       4. **Reference & Exemplar Comparison + Evidence Capture:** Take screenshots across `1440x900`, `1024x768`, and `390x844` and compare layout density, spacing, and hierarchy against the ticket's `reference.png` or the project's Golden Exemplar screen. Save captured UI verification screenshots into `<main-repo>/.agents/evidence/<ticket-id>/` (e.g., `desktop.png`, `split.png`, `mobile.png`) so the dashboard Evidence tab and PR review can inspect them directly.
       5. **Visual Symmetry & Aesthetic Self-Check:** Visually inspect every captured screenshot (never rely on code or geometry scripts alone) and explicitly check for orphan wrapped pills/buttons, ragged multi-row toolbars, misaligned edges, and dead whitespace holes — return `TEST_VERDICT: FAILED` with concrete layout fixes if any exist.

3. **Absorb Raw Logs & Return High-Signal Verdict:**
   - **Never dump thousands of lines of raw test output back to the caller.**
   - If all selected tests pass, output:
     `TEST_VERDICT: PASSED` followed by a 2–3 line summary of which suites/modules were executed and their duration.
   - If any test or typecheck fails, output:
     `TEST_VERDICT: FAILED` followed by a concise root-cause breakdown:
     - Exact failing test name and file:line
     - Expected vs. actual behavior or exact type error
     - The specific file/line in the diff that caused the failure.
