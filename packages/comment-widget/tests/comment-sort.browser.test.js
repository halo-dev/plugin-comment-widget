import { assert, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { mockApi, until } from './browser-helpers.js';

const pageOf = (page) => ({
  page,
  size: 20,
  total: 60,
  totalPages: 3,
  hasNext: page < 3,
  hasPrevious: page > 1,
  items: [
    {
      metadata: { name: `page-${page}` },
      spec: {
        content: `page-${page}`,
        approved: true,
        owner: { kind: 'User', name: 'admin' },
      },
      owner: { displayName: 'Admin' },
      stats: { upvote: 0 },
    },
  ],
});

const aligned = (a, b) =>
  Math.abs(a.left - b.left) < 1 &&
  Math.abs(a.top - b.top) < 1 &&
  Math.abs(a.width - b.width) < 1 &&
  Math.abs(a.height - b.height) < 1;

test('comment list sorts from the header segmented control', async () => {
  const requests = [];
  mockApi((input) => {
    const url = new URL(String(input), location.href);
    const page = Number(url.searchParams.get('page'));
    requests.push({
      page,
      sort: url.searchParams.getAll('sort'),
    });
    return Response.json(pageOf(page));
  });
  history.replaceState(null, '', '?comment-page=2');
  await import('../src/comment-list.ts');
  const element = document.createElement('comment-list');
  element.scrollIntoView = () => {};
  document.body.append(element);
  await until(() => element.comments.items[0]?.metadata.name === 'page-2');
  await element.updateComplete;

  const header = element.shadowRoot.querySelector('.comment-list-header');
  const stats = header.querySelector('.comment-stats');
  const group = header.querySelector('[role="radiogroup"]');
  const indicator = group.querySelector('.comment-sort-indicator');
  const buttons = [...group.querySelectorAll('[role="radio"]')];
  assert.strictEqual(stats.textContent.trim(), '60 Comments');
  assert.strictEqual(group.getAttribute('aria-label'), 'Sort');
  assert.deepEqual(
    buttons.map((button) => button.textContent.trim()),
    ['Latest', 'Hottest', 'Oldest']
  );
  assert.deepEqual(
    buttons.map((button) => button.getAttribute('aria-checked')),
    ['true', 'false', 'false']
  );
  assert.deepEqual(
    buttons.map((button) => button.tabIndex),
    [0, -1, -1]
  );
  assert.deepEqual(requests[0], { page: 2, sort: [] });
  assert(
    header.contains(stats) &&
      header.contains(group) &&
      stats.getBoundingClientRect().right <= group.getBoundingClientRect().left,
    'Sort control sits to the right of the comment count'
  );
  assert.strictEqual(Math.round(group.getBoundingClientRect().height), 36);
  assert.strictEqual(Math.round(buttons[0].getBoundingClientRect().height), 28);
  assert.strictEqual(
    getComputedStyle(group).backgroundColor,
    'rgb(241, 245, 249)'
  );
  assert.strictEqual(
    getComputedStyle(indicator).backgroundColor,
    'rgb(255, 255, 255)'
  );
  assert(
    aligned(
      indicator.getBoundingClientRect(),
      buttons[0].getBoundingClientRect()
    ),
    'Selected indicator aligns with the active option'
  );

  const pushState = vi.spyOn(history, 'pushState');
  buttons[1].click();
  await until(
    () =>
      element.comments.items[0]?.metadata.name === 'page-1' &&
      requests.some(
        (request) =>
          request.page === 1 &&
          request.sort.join('|') ===
            'spec.top,desc|spec.priority,asc|status.replyCount,desc'
      )
  );
  await element.updateComplete;
  assert.strictEqual(
    new URL(location.href).searchParams.get('comment-page'),
    null
  );
  assert.strictEqual(
    pushState.mock.calls.length,
    0,
    'Resetting the page for a sort change must replace the current history entry'
  );
  assert.deepEqual(
    buttons.map((button) => button.getAttribute('aria-checked')),
    ['false', 'true', 'false']
  );
  assert.deepEqual(
    buttons.map((button) => button.tabIndex),
    [-1, 0, -1]
  );
  await until(() =>
    aligned(
      indicator.getBoundingClientRect(),
      buttons[1].getBoundingClientRect()
    )
  );

  document.documentElement.classList.add('color-scheme-dark');
  await until(
    () => getComputedStyle(indicator).backgroundColor === 'rgb(30, 41, 59)'
  );
  assert.strictEqual(
    getComputedStyle(group).backgroundColor,
    'rgb(51, 65, 85)'
  );
  document.documentElement.classList.remove('color-scheme-dark');

  const countBefore = requests.length;
  buttons[1].click();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(
    requests.length,
    countBefore,
    'Selecting the active sort must not reload'
  );

  buttons[1].focus();
  await userEvent.keyboard('{ArrowRight}');
  await until(
    () =>
      requests.some(
        (request) =>
          request.page === 1 &&
          request.sort.join('|') ===
            'spec.top,desc|spec.priority,asc|spec.creationTime,asc'
      ) && element.shadowRoot.activeElement === buttons[2]
  );
  await element.updateComplete;
  assert.strictEqual(buttons[2].getAttribute('aria-checked'), 'true');

  await userEvent.keyboard('{ArrowRight}');
  await until(
    () =>
      requests.some(
        (request) => request.page === 1 && request.sort.length === 0
      ) && element.shadowRoot.activeElement === buttons[0]
  );
  await element.updateComplete;
  assert.strictEqual(buttons[0].getAttribute('aria-checked'), 'true');

  await userEvent.keyboard('{End}');
  await until(
    () =>
      requests.filter(
        (request) =>
          request.page === 1 &&
          request.sort.join('|') ===
            'spec.top,desc|spec.priority,asc|spec.creationTime,asc'
      ).length >= 2 && element.shadowRoot.activeElement === buttons[2]
  );
  await element.updateComplete;
  assert.strictEqual(buttons[2].getAttribute('aria-checked'), 'true');

  await userEvent.keyboard('{Home}');
  await until(
    () =>
      requests.filter(
        (request) => request.page === 1 && request.sort.length === 0
      ).length >= 2 && element.shadowRoot.activeElement === buttons[0]
  );
  await element.updateComplete;
  assert.strictEqual(buttons[0].getAttribute('aria-checked'), 'true');
});

test('initial loading keeps the header and sort control mounted', async () => {
  let resolveComments;
  mockApi(
    () =>
      new Promise((resolve) => {
        resolveComments = () =>
          resolve(
            Response.json({
              page: 1,
              size: 20,
              total: 1,
              totalPages: 1,
              hasNext: false,
              hasPrevious: false,
              items: [
                {
                  metadata: { name: 'comment-1' },
                  spec: {
                    content: 'Comment',
                    approved: true,
                    owner: { kind: 'User', name: 'admin' },
                  },
                  owner: { displayName: 'Admin' },
                  stats: { upvote: 0 },
                },
              ],
            })
          );
      })
  );
  await import('../src/comment-list.ts');
  const element = document.createElement('comment-list');
  document.body.append(element);
  await until(
    () =>
      element.loading &&
      element.shadowRoot?.querySelector('.comment-list-header')
  );
  await element.updateComplete;

  const header = element.shadowRoot.querySelector('.comment-list-header');
  const headerRect = header.getBoundingClientRect();
  assert(header.querySelector('[role="radiogroup"]'));
  assert.strictEqual(
    element.shadowRoot.querySelectorAll('.comment-skeleton-item').length,
    3
  );
  assert.strictEqual(element.shadowRoot.querySelector('loading-block'), null);
  assert.strictEqual(element.shadowRoot.querySelector('comment-item'), null);

  resolveComments();
  await until(
    () => !element.loading && element.shadowRoot.querySelector('comment-item')
  );
  await element.updateComplete;
  const loadedHeader = element.shadowRoot.querySelector('.comment-list-header');
  assert.strictEqual(loadedHeader, header);
  assert(
    Math.abs(loadedHeader.getBoundingClientRect().top - headerRect.top) < 0.5 &&
      Math.abs(
        loadedHeader.getBoundingClientRect().height - headerRect.height
      ) < 0.5,
    'The header must not move when loading completes'
  );
  assert.strictEqual(
    element.shadowRoot.querySelectorAll('.comment-skeleton-item').length,
    0
  );
  assert(loadedHeader.querySelector('.comment-sort'));
});

test('sorting an empty list keeps the header and empty state stable', async () => {
  let calls = 0;
  let resolveSecond;
  const emptyList = () =>
    Response.json({
      page: 1,
      size: 20,
      total: 0,
      totalPages: 0,
      hasNext: false,
      hasPrevious: false,
      items: [],
    });
  mockApi(() => {
    calls++;
    if (calls === 1) return emptyList();
    return new Promise((resolve) => {
      resolveSecond = () => resolve(emptyList());
    });
  });
  await import('../src/comment-list.ts');
  const element = document.createElement('comment-list');
  document.body.append(element);
  await until(() => !element.loading && calls === 1);
  await element.updateComplete;

  const header = element.shadowRoot.querySelector('.comment-list-header');
  const headerRect = header.getBoundingClientRect();
  const empty = element.shadowRoot.querySelector('.comment-empty');
  const buttons = [
    ...element.shadowRoot.querySelectorAll('.comment-sort-option'),
  ];
  buttons[1].click();
  await element.updateComplete;
  await until(() => calls === 2);

  assert.strictEqual(element.loading, false);
  assert.strictEqual(
    element.shadowRoot.querySelector('.comment-list-header'),
    header
  );
  assert.strictEqual(element.shadowRoot.querySelector('.comment-empty'), empty);
  assert.strictEqual(
    element.shadowRoot.querySelector('.comment-list-loading'),
    null
  );
  assert.strictEqual(element.shadowRoot.querySelector('loading-block'), null);
  assert(
    Math.abs(header.getBoundingClientRect().top - headerRect.top) < 0.5 &&
      Math.abs(header.getBoundingClientRect().height - headerRect.height) < 0.5,
    'Sorting must not collapse the header'
  );

  resolveSecond();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await element.updateComplete;
  assert.strictEqual(buttons[1].getAttribute('aria-checked'), 'true');
  assert.strictEqual(
    element.shadowRoot.querySelector('.comment-list-header'),
    header
  );
  assert.strictEqual(element.shadowRoot.querySelector('.comment-empty'), empty);
});
