import type { HarnessEvent, RunRecord } from '@forge/shared';
import { expect, test } from './dashboard.ts';

const recordedRun: RunRecord = {
  id: 'run-01',
  worker: 'refiner',
  harness: 'pi',
  model: 'anthropic/claude-opus-4',
  reasoningEffort: null,
  startTime: '2026-09-21T10:00:00.000Z',
  endTime: '2026-09-21T10:03:20.000Z',
  status: 'success',
  costStatus: 'billed',
  costUsd: 0.1234,
  costEstimated: false,
  unconfirmedEstimateUsd: 0,
  listPrice: null,
  inputTokens: 4200,
  outputTokens: 850,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  transcriptRef: 'run-01.jsonl',
  sessionId: 'sess-abc',
  error: null,
  ticket: null,
  aliveAt: null,
  harnessStartTime: null,
  timeoutSeconds: null,
  maxCostUsd: null,
  exceededLimit: null,
  unrecognizedModel: null,
  counters: null,
};

test('given a dashboard serving a real store with one recorded run, when the runs list is opened, then the run is visible', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);

  await page.goto('/workloads?range=any');

  const row = page.getByRole('row', { name: /refiner/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('anthropic/claude-opus-4');
  await expect(row).toContainText('$0.1234');
  await expect(row.getByRole('link', { name: 'refiner' })).toHaveAttribute('href', '/runs/run-01');
});

test('given a running workload with an estimated cost and a finished one whose cost is both estimated and unconfirmed, when the runs list is opened on a desktop screen, then every cost badge shows without the table scrolling sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'running', status: 'running', endTime: null, costStatus: 'pending', costUsd: 1.234567, costEstimated: true });
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'given-up', model: 'anthropic/claude-opus-5.5', costStatus: 'unconfirmed', costUsd: 0.5, costEstimated: true, ticket: { repository: 'forge', number: 158, url: 'https://github.com/rameezk/forge/issues/158' } });

  await page.goto('/workloads?range=any');

  await expect(page.locator('table [data-badge="estimated"]')).toHaveCount(2);
  await expect(page.locator('table [data-badge="unconfirmed"]')).toBeVisible();
  const card = page.locator('table').locator('..');
  expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test.describe('with JS disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('given the same dashboard, when the runs list is opened, then it renders fully', async ({ dashboard, page }) => {
    dashboard.store.runs.insertRun(recordedRun);

    await page.goto('/workloads?range=any');

    await expect(page.getByRole('heading', { name: 'Workloads' })).toBeVisible();
    await expect(page.getByRole('row', { name: /refiner/ })).toBeVisible();
    await expect(page.locator('[data-tile="workloads"]')).toHaveText(/^\s*Workloads\s+1\s+of\s+1\s*$/);
    await expect(page.locator('[data-tile="cost"]')).toContainText('$0.12');
  });
});

test('given a workload whose calls are billed, estimated and flagged as cache misses with long served model names, when its detail page is opened on a desktop screen, then every cost badge shows and the page does not scroll sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, transcriptRef: null, reasoningEffort: 'high', model: 'anthropic/claude-opus-5.5' });
  const usage = (cacheReadTokens: number, cacheWriteTokens: number) => ({ inputTokens: 120, outputTokens: 450, cacheReadTokens, cacheWriteTokens });
  [usage(0, 20000), usage(20000, 800), usage(0, 20800)].forEach((tokens, index) =>
    dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId: `gen-0${index}`, subagent: null, kind: 'message', usage: tokens, estimatedCostUsd: 0.14, createdAt: `2026-09-21T10:0${index}:10.000Z` }),
  );
  const [first] = dashboard.store.runs.unsettledGenerations();
  dashboard.store.runs.recordLookups(
    [{ id: first!.id, billing: { costUsd: 0.1021, usage: null, reasoningTokens: 812, provider: 'Google Vertex', model: 'anthropic/claude-opus-5.5-20260921' } }],
    '2026-09-21T10:30:00.000Z',
  );

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();

  await expect(page.locator('[data-trace] [data-step] [data-badge="billed"]')).toHaveCount(1);
  await expect(page.locator('[data-trace] [data-step] [data-badge="estimated"]')).toHaveCount(2);
  await expect(page.locator('[data-trace] [data-step] [data-badge="cache-miss"]')).toHaveCount(1);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given a workload with message, compaction and cache-warm generations, when its detail page is opened, then each step carries its kind badge, and the page does not scroll sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, transcriptRef: null, model: 'anthropic/claude-opus-5.5' });
  const usage = { inputTokens: 120, outputTokens: 450, cacheReadTokens: 20000, cacheWriteTokens: 800 };
  (['message', 'compaction', 'message', 'cache_warm'] as const).forEach((kind, index) =>
    dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId: `gen-0${index}`, subagent: null, kind, usage, estimatedCostUsd: 0.14, createdAt: `2026-09-21T10:0${index}:10.000Z` }),
  );

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();

  const rows = page.locator('[data-trace] [data-step]');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAttribute('data-step-kind', 'generation');
  await expect(rows.nth(1).locator('[data-badge="compaction"]')).toHaveText('compaction');
  await expect(rows.nth(2)).toHaveAttribute('data-step-kind', 'generation');
  await expect(rows.nth(3).locator('[data-badge="cache-warm"]')).toHaveText('cache warm');
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given a run whose agent loaded skills from its prompt, in the parent and in review subagents, when its page is opened on a phone screen, then the Skills section lists each skill with where it loaded, badges the partial one and the page does not scroll sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  dashboard.appendEvents('run-01.jsonl', { type: 'message', role: 'user', text: 'work', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, generationId: null });
  const load = (skill: string, source: 'prompt' | 'read', subagent: string | null, coveredLines = 142) =>
    dashboard.store.runs.recordSkillLoad({ runId: 'run-01', skill, source, subagent, loadedAt: '2026-09-21T10:00:01.000Z', coverage: { coveredLines, totalLines: 142 } });
  load('work-on', 'prompt', null);
  load('code-review', 'read', 'call_1', 60);
  load('security-review', 'read', 'call_2');
  load('security-review', 'read', 'call_3');
  await page.setViewportSize({ width: 390, height: 800 });

  await page.goto('/runs/run-01');

  const skills = page.locator('[data-skills] [data-skill]');
  await expect(skills).toHaveText([/code-review\s*1 subagent\s*partial · 60\/142/, /security-review\s*2 subagents/, /work-on\s*prompt/]);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given a run with a subagent that loaded two skills and one that loaded none, when its page is opened on a phone screen, then the first header carries both chips, the second shows unclassified, and nothing scrolls sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };
  dashboard.appendEvents(
    'run-01.jsonl',
    { type: 'tool_call', id: 'call_1', name: 'subagent', arguments: { task: 'Review the change for standards and for security' } },
    { type: 'tool_call', id: 'call_2', name: 'subagent', arguments: { task: 'Summarise the change' } },
    { type: 'message', role: 'assistant', text: 'reviewing', usage, generationId: null, subagent: 'call_1' },
    { type: 'message', role: 'assistant', text: 'summarising', usage, generationId: null, subagent: 'call_2' },
    { type: 'tool_result', id: 'call_1', isError: false, text: 'No findings.' },
    { type: 'tool_result', id: 'call_2', isError: false, text: 'A summary.' },
  );
  const load = (skill: string, subagent: string) =>
    dashboard.store.runs.recordSkillLoad({ runId: 'run-01', skill, source: 'read', subagent, loadedAt: '2026-09-21T10:00:01.000Z', coverage: null });
  load('security-review', 'call_1');
  load('code-review', 'call_1');
  await page.setViewportSize({ width: 390, height: 800 });

  await page.goto('/runs/run-01/transcript');

  const headers = page.locator('[data-subagent-call] summary');
  await expect(headers.nth(0).locator('[data-subagent-kind]')).toHaveText(['code-review', 'security-review']);
  await expect(headers.nth(1).locator('[data-subagent-kind]')).toHaveText(['unclassified']);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given a claude-code run whose two Agent subagents loaded a skill and none, when its page is opened on a phone screen, then each header is titled by its prompt with its skill chips, and nothing scrolls sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, harness: 'claude-code', model: 'claude-opus-4-5', costStatus: 'subscription', costUsd: 0 });
  const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const agent = (id: string, prompt: string) => ({
    type: 'tool_call' as const,
    id,
    name: 'Agent',
    arguments: { description: 'Subagent', subagent_type: 'general-purpose', prompt },
  });
  dashboard.appendEvents(
    'run-01.jsonl',
    agent('toolu_alpha', 'Review the change for standards'),
    agent('toolu_beta', 'Summarise the change'),
    { type: 'message', role: 'assistant', text: 'reviewing', usage, generationId: null, subagent: 'toolu_alpha' },
    { type: 'tool_call', id: 'toolu_skill', name: 'Skill', arguments: { skill: 'code-review' }, subagent: 'toolu_alpha' },
    { type: 'tool_result', id: 'toolu_skill', isError: false, text: 'Launching skill: code-review', subagent: 'toolu_alpha' },
    { type: 'message', role: 'assistant', text: 'summarising', usage, generationId: null, subagent: 'toolu_beta' },
    { type: 'tool_result', id: 'toolu_alpha', isError: false, text: 'No findings.' },
    { type: 'tool_result', id: 'toolu_beta', isError: false, text: 'A summary.' },
  );
  dashboard.store.runs.recordSkillLoad({ runId: 'run-01', skill: 'code-review', source: 'read', subagent: 'toolu_alpha', loadedAt: '2026-09-21T10:00:01.000Z', coverage: { coveredLines: 142, totalLines: 142 } });
  await page.setViewportSize({ width: 390, height: 800 });

  await page.goto('/runs/run-01/transcript');

  const headers = page.locator('[data-subagent-call] > details > summary');
  await expect(headers.nth(0).locator('[data-subagent-task]')).toHaveText('Review the change for standards');
  await expect(headers.nth(0).locator('[data-subagent-kind]')).toHaveText(['code-review']);
  await expect(headers.nth(1).locator('[data-subagent-task]')).toHaveText('Summarise the change');
  await expect(headers.nth(1).locator('[data-subagent-kind]')).toHaveText(['unclassified']);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

  await page.goto('/runs/run-01');

  await expect(page.locator('[data-skills] [data-skill]')).toHaveText([/code-review\s*1 subagent/]);
});

test('given a subagent with a long narration, when its page is opened on a phone screen, then its header keeps the task and the truncated narration on one line each', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const narration = 'Reading every file under the runtime packages to map how the transcript view groups a subagent and where its header is drawn. '.repeat(3);
  dashboard.appendEvents(
    'run-01.jsonl',
    { type: 'tool_call', id: 'call_alpha', name: 'subagent', arguments: { task: 'Review the change for standards' } },
    { type: 'message', role: 'assistant', text: narration, usage, generationId: null, subagent: 'call_alpha' },
    { type: 'message', role: 'assistant', text: 'Final report.', usage, generationId: null, subagent: 'call_alpha' },
    { type: 'tool_result', id: 'call_alpha', isError: false, text: 'Final report.' },
  );
  await page.setViewportSize({ width: 390, height: 800 });

  await page.goto('/runs/run-01/transcript');

  const header = page.locator('[data-subagent-call] > details > summary');
  const line = header.locator('[data-subagent-narration]');
  await expect(line).toContainText('Reading every file');
  expect(await line.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect((await line.boundingBox())?.height ?? 0).toBeLessThan(20);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('given a claude-code run on subscription, when its page is opened, then the summary shows the claude-code harness and the anthropic provider', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({
    ...recordedRun,
    harness: 'claude-code',
    model: 'claude-opus-4-5',
    costStatus: 'subscription',
    costUsd: 0,
  });

  await page.goto('/runs/run-01');

  await expect(page.locator('[data-harness]')).toHaveText('claude-code');
  await expect(page.getByText('anthropic', { exact: true })).toBeVisible();
});

const seedWorkloads = (dashboard: { store: { runs: { insertRun: (run: RunRecord) => void } } }) => {
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'run-a', startTime: '2026-09-21T10:00:00.000Z', reasoningEffort: 'high', cacheReadTokens: 9000, ticket: { repository: 'forge', number: 377, url: 'https://github.com/rameezk/forge/issues/377' } });
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'run-b', worker: 'reviewer', status: 'error', startTime: '2026-09-22T10:00:00.000Z', model: 'anthropic/claude-sonnet-5.5', costUsd: 0.5 });
};

test.describe('on a phone screen', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('given recorded workloads, when Workloads is opened, then each is a card with its fields linking to the run and no table is shown', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    await expect(page.locator('table')).toBeHidden();
    const cards = page.locator('[data-run-card]');
    await expect(cards).toHaveCount(2);
    const card = page.locator('[data-run-card="run-a"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('2026-09-21');
    await expect(card.locator('[data-status="success"]')).toBeVisible();
    await expect(card).toContainText('#377');
    await expect(card).toContainText('refiner');
    await expect(card).toContainText('anthropic/claude-opus-4');
    await expect(card.locator('[data-effort]')).toHaveText('high');
    await expect(card.locator('[data-duration]')).toHaveText('3m 20s');
    await expect(card.locator('[data-cache-hit]')).toContainText('68.2%');
    await expect(card.locator('[data-cost]')).toContainText('$0.1234');
    await expect(card.getByRole('link', { name: /refiner/ }).first()).toHaveAttribute('href', '/runs/run-a');
    const box = await card.boundingBox();
    const link = await card.locator('a[data-card-link]').boundingBox();
    expect(link).toEqual(box);
  });

  test('given the status chips, when Workloads is opened, then they sit in one row and the page does not scroll sideways', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    const tops = await page.locator('[data-status-chip]').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  test('given recorded workloads, when Workloads is opened, then each status chip lies fully within the visible area of the chip row', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    const row = await page.locator('[data-status-chips]').evaluate((element) => {
      const { top } = element.getBoundingClientRect();
      return { top: top + element.clientTop, bottom: top + element.clientTop + element.clientHeight };
    });
    const chips = await page.locator('[data-status-chip]').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
    expect(chips).toHaveLength(4);
    for (const chip of chips) {
      expect(chip.top).toBeGreaterThanOrEqual(row.top);
      expect(chip.bottom).toBeLessThanOrEqual(row.bottom);
    }
  });

  test('given recorded workloads, when Workloads is opened, then the Status chips are outside the closed Filters drawer, which opens to the Started chips, the stacked inputs and a full-width Apply', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    const drawer = page.locator('details[data-filters]');
    await expect(page.locator('[data-status-chips]')).toBeVisible();
    await expect(page.locator('[data-chip-label="status"]')).toBeVisible();
    await expect(page.locator('[data-range-presets]')).toBeHidden();
    await drawer.locator('summary').click();
    await expect(page.locator('[data-range-presets]')).toBeVisible();
    await expect(page.locator('[data-chip-label="started"]')).toBeVisible();
    const boxes = await page.locator('[data-range-presets], [data-filters] form input:not([type=hidden]), [data-filters] form select, [data-filters] form button').evaluateAll((elements) =>
      elements.map((element) => {
        const { top, left, width } = element.getBoundingClientRect();
        return { top, left, width, name: element.getAttribute('name') ?? (element.hasAttribute('data-range-presets') ? 'started-chips' : 'apply') };
      }),
    );
    expect(boxes.map(({ name }) => name)).toEqual(['started-chips', 'search', 'worker', 'repository', 'model', 'category', 'from', 'to', 'apply']);
    const tops = boxes.map(({ top }) => top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(tops.length);
    const form = (await page.locator('[data-filters] form').boundingBox())!;
    const apply = boxes.at(-1)!;
    expect(Math.round(apply.width)).toBe(Math.round(form.width));
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  test('given a started range in the address, when Workloads is opened, then the other filters are behind a collapsed Filters toggle showing the range, and opening it reveals them', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?from=2026-09-20&to=2026-09-30');

    const toggle = page.locator('details[data-filters]');
    await expect(toggle.locator('summary')).toContainText('Filters');
    await expect(toggle.locator('summary')).toContainText('2026-09-20 to 2026-09-30');
    await expect(page.getByPlaceholder('Worker, ticket or title')).toBeHidden();
    await expect(page.getByLabel('Model')).toBeHidden();
    await toggle.locator('summary').click();
    await expect(page.getByPlaceholder('Worker, ticket or title')).toBeVisible();
    await expect(page.locator('select[name="worker"]')).toBeVisible();
    await expect(page.locator('select[name="repository"]')).toBeVisible();
    await expect(page.locator('select[name="model"]')).toBeVisible();
    await expect(page.locator('select[name="category"]')).toBeVisible();
  });
});

test.describe('on a laptop screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('given recorded workloads, when Workloads is opened, then they are in the table and not cards, with the filters open', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    await expect(page.locator('table')).toBeVisible();
    await expect(page.locator('[data-run-card]').first()).toBeHidden();
    await expect(page.getByPlaceholder('Worker, ticket or title')).toBeVisible();
    await expect(page.locator('[data-filters] summary')).toBeHidden();
  });

  test('given workloads with long model names, when Workloads is opened, then the whole input row including Apply sits on one line and the page does not scroll sideways', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);
    const model = 'anthropic/claude-opus-4-with-a-remarkably-long-model-name-for-testing-the-select-width';
    dashboard.store.runs.insertRun({ ...recordedRun, id: 'run-long', model, startTime: '2026-09-23T10:00:00.000Z' });

    await page.goto('/workloads?range=any');

    const row = page.locator('[data-filters] form');
    const tops = await row.locator('input:not([type=hidden]), select, button').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
    expect(tops).toHaveLength(8);
    expect(new Set(tops).size).toBe(1);
    await page.goto('/workloads?status=failed');
    const filteredTops = await row.locator('input:not([type=hidden]), select, button, a[data-clear-filters]').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
    expect(filteredTops).toHaveLength(9);
    expect(filteredTops.map((top) => Math.abs(top - filteredTops[0]!)).every((offset) => offset <= 4)).toBe(true);
    const select = page.getByLabel('Model');
    expect((await select.boundingBox())!.width).toBeLessThanOrEqual(200);
    await expect(select.locator('option', { hasText: model })).toHaveText(model);
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  test('given recorded workloads, when Workloads is opened, then both chip rows come before the inputs and each carries its label', async ({ dashboard, page }) => {
    seedWorkloads(dashboard);

    await page.goto('/workloads?range=any');

    const top = (selector: string) => page.locator(selector).first().evaluate((element) => element.getBoundingClientRect().top);
    const order = [await top('[data-showing]'), await top('[data-chip-label="status"]'), await top('[data-status-chips]'), await top('[data-chip-label="started"]'), await top('[data-range-presets]'), await top('[data-filters] form'), await top('table')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

test('given a failed workload with a long error, when its page is opened and the reason is clicked, then the reason is cut off on one line until it is expanded to its full text', async ({
  dashboard,
  page,
}) => {
  const error = `build failed: ${'the compiler gave up after a very long chain of errors, '.repeat(12)}done`;
  dashboard.store.runs.insertRun({ ...recordedRun, transcriptRef: null, status: 'error', error, ticket: null });

  await page.goto('/runs/run-01');

  const summary = page.locator('[data-reason] summary');
  const lineHeight = await summary.evaluate((element) => parseFloat(element.ownerDocument.defaultView!.getComputedStyle(element).lineHeight));
  expect(await summary.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await summary.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(lineHeight * 2 + 20);

  await summary.click();

  await expect(page.locator('[data-reason] [data-markdown]')).toHaveText(error);
});

test('given a finished workload, when its page is opened at laptop width, then Run details starts open and Trace starts collapsed and opens on click', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, transcriptRef: null });
  dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId: 'gen-01', subagent: null, kind: 'message', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, estimatedCostUsd: 0.01, createdAt: '2026-09-21T10:01:00.000Z' });

  await page.goto('/runs/run-01');

  await expect(page.locator('[data-harness]')).toBeVisible();
  await expect(page.locator('[data-trace]')).toBeHidden();
  await page.locator('[data-trace-summary]').click();
  await expect(page.locator('[data-trace]')).toBeVisible();
  await expect(page.locator('[data-trace-note]')).toHaveText('Recorded before step timings');
  await expect(page.locator('[data-trace-view="time"]')).toBeDisabled();
});

test('given a workload whose transcript carries arrival times, when its trace is opened and the operator switches to Cost and back, then the bars are a waterfall in Time and each step\'s cost against the most expensive step in Cost', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const at = (seconds: number): string => new Date(Date.parse('2026-09-21T10:00:00.000Z') + seconds * 1000).toISOString();
  const assistant = (generationId: string, seconds: number): HarnessEvent => ({ type: 'message', role: 'assistant', text: '', usage, generationId, at: at(seconds) });
  dashboard.appendEvents(
    'run-01.jsonl',
    { type: 'message', role: 'user', text: 'go', usage, generationId: null, at: at(0) },
    assistant('gen-01', 4),
    { type: 'tool_call', id: 'read-1', name: 'read', arguments: {}, at: at(4) },
    { type: 'tool_result', id: 'read-1', isError: false, text: '', at: at(6) },
    assistant('gen-02', 10),
  );
  (['gen-01', 'gen-02'] as const).forEach((generationId, index) =>
    dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId, subagent: null, kind: 'message', usage, estimatedCostUsd: 0.01 * (index + 1), createdAt: '2026-09-21T10:01:00.000Z' }),
  );

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();
  const bar = (kind: 'time' | 'cost', index: number) => page.locator('[data-trace] [data-step]').nth(index).locator(kind === 'time' ? '[data-step-time-bar]' : '[data-step-bar]');
  const share = async (kind: 'time' | 'cost', index: number): Promise<number> => {
    const [track, filled] = await Promise.all([bar(kind, index).locator('..').boundingBox(), bar(kind, index).boundingBox()]);
    return Math.round((filled!.width / track!.width) * 100);
  };

  await expect(page.locator('[data-trace-view="time"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-trace-note]')).toHaveCount(0);
  await expect(bar('time', 0)).toBeVisible();
  await expect(bar('cost', 0)).toBeHidden();
  expect([await share('time', 0), await share('time', 1), await share('time', 2)]).toEqual([40, 20, 40]);
  await expect(page.locator('[data-trace] [data-step-duration]')).toHaveText(['4.0s', '2.0s', '4.0s']);

  await page.locator('[data-trace-view="cost"]').click();

  await expect(page.locator('[data-trace-view="cost"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-trace-view="time"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(bar('cost', 0)).toBeVisible();
  await expect(bar('time', 0)).toBeHidden();
  expect([await share('cost', 0), await share('cost', 2)]).toEqual([50, 100]);

  await page.locator('[data-trace-view="time"]').click();

  await expect(bar('time', 0)).toBeVisible();
  await expect(bar('cost', 0)).toBeHidden();
});

test('given a workload whose generation started a subagent, when its trace is opened and the subagent branch is collapsed and expanded, then its steps are hidden and shown again', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const assistant = (generationId: string, subagent?: string): HarnessEvent => ({ type: 'message', role: 'assistant', text: '', usage, generationId, ...(subagent === undefined ? {} : { subagent }) });
  dashboard.appendEvents(
    'run-01.jsonl',
    assistant('gen-01'),
    { type: 'tool_call', id: 'call_a', name: 'subagent', arguments: {} },
    assistant('gen-02', 'call_a'),
    { type: 'tool_call', id: 'read-1', name: 'read', arguments: {}, subagent: 'call_a' },
  );
  (['gen-01', 'gen-02'] as const).forEach((generationId) =>
    dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId, subagent: generationId === 'gen-02' ? 'call_a' : null, kind: 'message', usage, estimatedCostUsd: 0.01, createdAt: '2026-09-21T10:01:00.000Z' }),
  );

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();
  const branch = page.locator('summary[data-step-kind="subagent"] [data-step-toggle]');
  const inside = page.locator('[data-step-kind="tool"]');

  await expect(inside).toBeVisible();
  await branch.click();
  await expect(inside).toBeHidden();
  await branch.click();
  await expect(inside).toBeVisible();
});

test('given billed workloads, when the list is opened on a desktop screen and at phone width, then the totals tiles fit their content, sit apart from the edge to edge card and never scroll the page sideways', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(recordedRun);
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'run-02', costStatus: 'unconfirmed', costUsd: 0.5, unconfirmedEstimateUsd: 0.36 });

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/workloads?range=any');

    const tiles = page.locator('[data-showing] [data-tile]');
    await expect(tiles).toHaveCount(2);
    const container = (await page.locator('[data-showing]').boundingBox())!;
    for (const box of await tiles.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()))) {
      expect(box.right).toBeLessThanOrEqual(container.x + container.width + 1);
      if (width > 600) expect(box.width).toBeLessThan(container.width / 2);
    }
    expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});

test('given a subscription workload whose list price puts a note under the Cost tile, when the list is opened on a desktop screen, then the totals tiles are the same height', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun({ ...recordedRun, harness: 'claude-code', model: 'claude-opus-4-5', costStatus: 'subscription', costUsd: 0 });
  dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId: 'gen-01', subagent: null, kind: 'message', usage: { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 }, estimatedCostUsd: null, listPriceEquivalentUsd: 0.05, createdAt: '2026-09-21T10:01:00.000Z' });
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/workloads?range=any');

  await expect(page.locator('[data-tile="cost"] [data-total="list-price-equivalent"]')).toBeVisible();
  const heights = await page.locator('[data-showing] [data-tile]').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  expect(heights).toHaveLength(2);
  expect(heights[0]).toBe(heights[1]);
});

const unconfirmedRun: RunRecord = { ...recordedRun, costStatus: 'unconfirmed', costUsd: 0, unconfirmedEstimateUsd: 0.36, transcriptRef: null };

test('given a run with an unconfirmed estimate, when its page is opened at laptop width, then the cost tile holds the whole figure inside its border', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(unconfirmedRun);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/runs/run-01');

  const clipped = await page.locator('[data-tile="cost"]').evaluate((tile) => {
    const edge = tile.getBoundingClientRect().right;
    return [...tile.querySelectorAll('[data-unconfirmed-estimate]')].some((element) => element.getBoundingClientRect().right > edge);
  });
  expect(clipped).toBe(false);
});

test('given a workload with an unconfirmed estimate, when the list is opened at phone width, then its card keeps the whole cost inside it', async ({
  dashboard,
  page,
}) => {
  dashboard.store.runs.insertRun(unconfirmedRun);
  await page.setViewportSize({ width: 390, height: 800 });

  await page.goto('/workloads?range=any');

  const card = page.locator('[data-run-card]');
  const box = (await card.boundingBox())!;
  const cardRight = box.x + box.width;
  const costRight = await card.locator('[data-cost]').evaluate((element) => element.getBoundingClientRect().right);
  expect(costRight).toBeLessThanOrEqual(cardRight);
  expect(await page.locator('html').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});

const traceUsage = { inputTokens: 120, outputTokens: 450, cacheReadTokens: 20000, cacheWriteTokens: 800 };

const seedTraceWithTools = (dashboard: Parameters<Parameters<typeof test>[2]>[0]['dashboard']): void => {
  dashboard.store.runs.insertRun(recordedRun);
  dashboard.appendEvents(
    'run-01.jsonl',
    { type: 'message', role: 'user', text: 'fix the bug', usage: traceUsage, generationId: null },
    { type: 'message', role: 'assistant', text: 'looking at the files', usage: traceUsage, generationId: 'gen-01' },
    { type: 'tool_call', id: 'call_a', name: 'bash', arguments: { command: 'ls -la' } },
    { type: 'tool_result', id: 'call_a', isError: false, text: 'total 0' },
    { type: 'message', role: 'assistant', text: 'all done', usage: traceUsage, generationId: 'gen-02' },
  );
  (['gen-01', 'gen-02'] as const).forEach((generationId, index) =>
    dashboard.store.runs.recordGeneration({ runId: 'run-01', generationId, subagent: null, kind: 'message', usage: traceUsage, estimatedCostUsd: 0.14, createdAt: `2026-09-21T10:0${index}:10.000Z` }),
  );
};

test('given an open trace, when the operator selects a tool run and then a generation, then each one shows its details with a link to its anchor in the full transcript', async ({
  dashboard,
  page,
}) => {
  seedTraceWithTools(dashboard);

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();
  await expect(page.locator('[data-detail-empty]')).toBeVisible();

  await page.locator('[data-step-kind="tool"]').click();
  const tool = page.locator('[data-step-detail-kind="tool"]');
  await expect(tool).toBeVisible();
  await expect(tool.locator('[data-detail-request]')).toHaveText('ls -la');
  await expect(tool.locator('[data-detail-response]')).toHaveText('total 0');
  await expect(page.locator('[data-detail-empty]')).toBeHidden();
  await tool.locator('[data-detail-transcript]').click();
  await expect(page).toHaveURL(/\/runs\/run-01\/transcript#event-2$/);

  await page.goBack();
  await page.locator('[data-trace-summary]').click();
  await page.locator('[data-step-kind="generation"]').first().click();
  const generation = page.locator('[data-step-detail-kind="generation"]:visible');
  await expect(generation).toHaveCount(1);
  await expect(generation.locator('[data-detail-cost]')).toContainText('estimated');
  await expect(generation.locator('[data-token="cache-read"]')).toHaveText('20,000');
  await expect(generation.locator('[data-detail-request]')).toHaveText('fix the bug');
  await expect(generation.locator('[data-detail-response]')).toHaveText('looking at the files');
  await expect(generation.locator('[data-detail-transcript]')).toHaveAttribute('href', '/runs/run-01/transcript#event-1');
  await expect(tool).toBeHidden();
});

test('given an open trace with focus on a step, when the operator presses the down arrow and then Enter, then the next visible step is selected and its details show, skipping the steps of a collapsed branch', async ({
  dashboard,
  page,
}) => {
  seedTraceWithTools(dashboard);

  await page.goto('/runs/run-01');
  await page.locator('[data-trace-summary]').click();
  const steps = page.locator('[data-trace] [data-step]');
  await steps.first().focus();

  await page.keyboard.press('ArrowDown');
  await expect(steps.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(steps.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-step-detail-kind="tool"]')).toBeVisible();

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(steps.nth(1)).toHaveAttribute('aria-selected', 'false');
  await expect(steps.nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-step-detail-kind="generation"]:visible [data-detail-response]')).toHaveText('all done');

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await expect(steps.first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(steps.first()).toHaveAttribute('aria-expanded', 'false');
  await expect(steps.nth(1)).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(steps.nth(2)).toBeFocused();
});

test('given a dispatch saved with a long ticket title, when the runs list is viewed at desktop width and at phone width, then the table keeps the title on one line with an ellipsis, the card shows it whole and wrapped, and nothing scrolls sideways', async ({ dashboard, page }) => {
  const ticket = { repository: 'forge', number: 1155, url: 'https://github.com/rameezk/forge/issues/1155' };
  const title = `Show the title of each ticket in the list, however long it grows, ${'and_an_identifier_with_no_place_to_break_'.repeat(5)}and a little more after it`;
  dashboard.store.runs.insertRun({ ...recordedRun, id: 'long', model: 'anthropic/claude-opus-5.5', status: 'error', error: 'the harness stopped before it reported a result, '.repeat(4), costStatus: 'unconfirmed', costEstimated: true, ticket });
  dashboard.store.workloads.startDispatch(ticket, 'long', recordedRun.startTime, 1, null, { title, spec: null });
  const height = (element: { clientHeight: number }) => element.clientHeight;
  const overflow = (element: { scrollWidth: number; clientWidth: number }) => element.scrollWidth - element.clientWidth;

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/workloads?range=any');

  const cell = page.locator('table [data-ticket-title]');
  await expect(cell).toHaveText(title);
  await expect(cell).toHaveCSS('text-overflow', 'ellipsis');
  expect(await cell.evaluate(height)).toBeLessThan(30);
  expect(await cell.evaluate(overflow)).toBeGreaterThan(0);
  expect(await page.locator('table').locator('..').evaluate(overflow)).toBe(0);

  await page.setViewportSize({ width: 390, height: 800 });

  const card = page.locator('[data-run-card] [data-ticket-title]');
  await expect(card).toHaveText(title);
  expect(await card.evaluate(height)).toBeGreaterThan(50);
  expect(await card.evaluate(overflow)).toBe(0);
  expect(await page.locator('html').evaluate(overflow)).toBe(0);
  const worker = await page.locator('[data-run-card]').getByText(recordedRun.worker, { exact: true }).boundingBox();
  const subject = await page.locator('[data-run-card] [data-run-ticket]').boundingBox();
  expect(worker!.y - subject!.y).toBeLessThan(10);

  await card.click({ force: true });
  await expect(page).toHaveURL(/\/runs\/long$/);
});
