import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { analyzeProject } from '@ng-census/core';
import type { AnalysisResult } from '@ng-census/core';
import { DATA_ELEMENT_ID, TAILWIND_CDN, renderHtml } from 'ng-census';

/**
 * The HTML report.
 *
 * Tested for the things that would be silently wrong: unescaped text from the
 * analyzed codebase, a number that disagrees with the terminal, and any
 * dependency on the network. Not tested: wording and layout, which change
 * constantly and whose tests would only ever be deleted.
 */

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', 'fixtures');
const V22 = join(FIXTURES, 'v22-project');
const WORKSPACE = join(FIXTURES, 'workspace');

async function report(projectRoot: string): Promise<string> {
  return renderHtml(await analyzeProject({ projectRoot }), projectRoot);
}

describe('the HTML report', () => {
  test('is a complete document', async () => {
    const html = await report(V22);
    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(html.includes('</html>'));
  });

  test('loads exactly one outside resource: a pinned Tailwind build', async () => {
    const html = await report(V22);

    // Pinned to an exact version. A floating one would restyle every old
    // report the day Tailwind ships a change.
    assert.match(TAILWIND_CDN, /@\d+\.\d+\.\d+$/);
    assert.ok(html.includes(`<script src="${TAILWIND_CDN}"></script>`));

    // Nothing else is fetched: no fonts, no images, no analytics.
    const urls = html.match(/https?:\/\/[^"'\s<)]+/g) ?? [];
    assert.deepEqual([...new Set(urls)], [TAILWIND_CDN]);

    // The only scripts are Tailwind and the data block, which never runs.
    const scripts = html.match(/<script[^>]*>/g) ?? [];
    assert.deepEqual(scripts, [
      `<script src="${TAILWIND_CDN}">`,
      `<script type="application/json" id="${DATA_ELEMENT_ID}">`,
    ]);
  });

  test('styles with classes, not a hand-written stylesheet', async () => {
    const html = await report(V22);
    // The only CSS left is the colour palette, handed to Tailwind as theme
    // values. Layout and spacing all come from utility classes.
    const styles = html.match(/<style[^>]*>/g) ?? [];
    assert.deepEqual(styles, ['<style type="text/tailwindcss">']);
    assert.ok(html.includes('class="mb-5 rounded-xl border border-line bg-surface p-5'));
  });

  test('embeds the full run as JSON that reads back unchanged', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const html = renderHtml(result, V22);

    const match = new RegExp(
      `<script type="application/json" id="${DATA_ELEMENT_ID}">([\\s\\S]*?)</script>`,
    ).exec(html);
    assert.ok(match?.[1], 'expected an embedded JSON block');

    // What a tool gets back is exactly what the analyzer produced.
    assert.deepEqual(JSON.parse(match[1]), JSON.parse(JSON.stringify(result)));
  });

  test('a file path cannot break out of the embedded JSON', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const entity = result.entities[0];
    assert.ok(entity);

    // The one real danger of JSON inside HTML: this text would end the block
    // early and turn everything after it into live markup.
    entity.filePath = 'src/</script><script>alert(1)</script>.ts';
    const html = renderHtml(result, V22);

    const block = html.slice(html.indexOf(`id="${DATA_ELEMENT_ID}"`));
    assert.equal(block.indexOf('</script>'), block.lastIndexOf('</script>'), 'data block closed early');
    assert.equal(html.includes('<script>alert'), false);

    const json = block.slice(block.indexOf('>') + 1, block.indexOf('</script>'));
    assert.equal((JSON.parse(json) as AnalysisResult).entities[0]?.filePath, entity.filePath);
  });

  test('leads with the migration burndown', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const html = renderHtml(result, V22);

    assert.ok(html.includes('of control flow is modern'));
    assert.ok(html.includes('What is left to migrate'));
    assert.ok(html.includes('Worth opening first'));
  });

  test('shows no score, grade or total anywhere', async () => {
    const html = (await report(V22)).toLowerCase();

    // PRODUCT.md section 8: the moment a single number exists, someone is
    // asked to raise it, and raising a number is easier than fixing anything.
    assert.equal(html.includes('overall score'), false);
    assert.equal(html.includes('health score'), false);
    assert.equal(html.includes('grade'), false);
  });

  test('escapes text that came out of the analyzed codebase', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const entity = result.entities[0];
    assert.ok(entity);

    // File paths and class names come from whatever is in the repository. A
    // component named like this must not become markup in a file somebody
    // opens in a browser.
    entity.filePath = 'src/app/<img src=x onerror=alert(1)>.component.ts';
    entity.findings.push({
      rule: 'legacy-control-flow',
      file: '"><script>alert(1)</script>',
      line: 1,
      col: 1,
      detail: '<b>not bold</b>',
    });

    const html = renderHtml(result, V22);

    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('<script>alert'), false);
    assert.equal(html.includes('<b>not bold</b>'), false);
    assert.ok(html.includes('&lt;img src=x'));
    assert.ok(html.includes('&lt;b&gt;not bold'));
  });

  test('agrees with the analyzer about the counts', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const html = renderHtml(result, V22);

    // Two reporters disagreeing about one run would undo the whole point of a
    // deterministic tool, so both read through interpret.ts.
    const legacy = result.entities
      .flatMap((e) => e.findings)
      .filter((f) => f.rule === 'legacy-control-flow').length;

    assert.ok(legacy > 0);
    assert.match(html, new RegExp(`Legacy control flow</th><td class="[^"]*">${legacy}</td>`));
    assert.ok(html.includes(`${result.entities.length} components`));
  });

  test('never prints a missing metric as zero', async () => {
    const result = await analyzeProject({ projectRoot: V22 });
    const html = renderHtml(result, V22);

    // BrokenTemplateComponent has an unreadable template, so its template
    // metrics are null. An em dash says "not measured"; a 0 would claim we
    // looked.
    assert.ok(html.includes('It never means zero'));
    assert.ok(html.includes('—'));
  });

  test('breaks a workspace down by folder', async () => {
    const html = await report(WORKSPACE);

    assert.ok(html.includes('By folder'));
    assert.ok(html.includes('projects/billing'));
    assert.ok(html.includes('projects/portal'));
  });

  test('says which project a scoped run covered', async () => {
    const result = await analyzeProject({ projectRoot: WORKSPACE, scope: 'projects/billing' });
    const html = renderHtml(result, WORKSPACE);

    assert.ok(html.includes('projects/billing'));
    assert.equal(html.includes('By folder'), false);
  });

  test('explains an empty run instead of showing empty tables', async () => {
    const result: AnalysisResult = await analyzeProject({
      projectRoot: V22,
      filter: 'no-such-folder',
    });
    const html = renderHtml(result, V22);

    assert.equal(result.entities.length, 0);
    assert.ok(html.includes('Everything was filtered out'));
    assert.equal(html.includes('Worth opening first'), false);
  });

  test('warns in the report when the Angular version was assumed', async () => {
    const result = await analyzeProject({ projectRoot: here });
    const html = renderHtml(result, here);

    assert.equal(result.run.angularMajorSource, 'assumed');
    assert.ok(html.includes('could not be detected'));
  });
});
