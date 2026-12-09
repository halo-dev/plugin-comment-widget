import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { ReplyVo } from '@halo-dev/api-client';
import { test } from 'vitest';
import {
  fetchCommentContent,
  fetchManagementPermission,
  getVisibleReplyCountDelta,
  manageComment,
  updateCommentContent,
} from '../src/utils/comment-management.ts';

const replyWithVisibility = (approved: boolean, hidden: boolean) =>
  ({ spec: { approved, hidden } }) as ReplyVo;

test('visible reply count delta follows reply visibility transitions', () => {
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(false, false), 'approve'),
    1
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(false, true), 'approve'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'approve'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'unapprove'),
    -1
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, true), 'unapprove'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'hide'),
    -1
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, true), 'hide'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, true), 'unhide'),
    1
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(false, true), 'unhide'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'unhide'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'delete'),
    -1
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, true), 'delete'),
    0
  );
  assert.equal(
    getVisibleReplyCountDelta(replyWithVisibility(true, false), 'pin'),
    0
  );
});

test('management permissions fail closed and mutations follow Halo contracts', async ({
  onTestFinished,
}) => {
  let permissions = ['system:comments:view'];
  let status = 200;
  const requests: {
    method?: string;
    url?: string;
    type?: string;
    body: unknown;
  }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      type: req.headers['content-type'],
      body: body ? JSON.parse(body) : undefined,
    });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ uiPermissions: permissions }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  assert.equal(await fetchManagementPermission(baseUrl), false);
  permissions = ['system:comments:manage'];
  assert.equal(await fetchManagementPermission(baseUrl), true);
  permissions = ['*'];
  assert.equal(await fetchManagementPermission(baseUrl), true);
  status = 403;
  assert.equal(await fetchManagementPermission(baseUrl), false);
  status = 200;
  for (const resource of ['comments', 'replies'] as const) {
    for (const action of [
      'approve',
      'unapprove',
      'hide',
      'unhide',
      'delete',
    ] as const) {
      await manageComment(baseUrl, resource, 'name/with space', action);
      const request = requests.at(-1);
      assert.ok(request);
      assert.equal(
        request.url,
        `/apis/content.halo.run/v1alpha1/${resource}/name%2Fwith%20space`
      );
      assert.equal(request.method, action === 'delete' ? 'DELETE' : 'PATCH');
      if (action === 'delete') {
        assert.equal(request.body, undefined);
      } else {
        assert.equal(request.type, 'application/json-patch+json');
        if (action === 'approve' || action === 'unapprove') {
          const body = request.body as {
            op: string;
            path: string;
            value: unknown;
          }[];
          assert.deepEqual(body[0], {
            op: 'add',
            path: '/spec/approved',
            value: action === 'approve',
          });
          assert.equal(body[1].path, '/spec/approvedTime');
          if (action === 'approve')
            assert.ok(Number.isFinite(Date.parse(body[1].value as string)));
          else assert.equal(body[1].value, '');
        } else {
          assert.deepEqual(request.body, [
            { op: 'add', path: '/spec/hidden', value: action === 'hide' },
          ]);
        }
      }
    }
  }
  for (const action of ['pin', 'unpin'] as const) {
    await manageComment(baseUrl, 'comments', 'name', action);
    assert.deepEqual(requests.at(-1), {
      method: 'PATCH',
      url: '/apis/content.halo.run/v1alpha1/comments/name',
      type: 'application/json-patch+json',
      body: [{ op: 'add', path: '/spec/top', value: action === 'pin' }],
    });
  }
  status = 403;
  const count = requests.length;
  await assert.rejects(manageComment(baseUrl, 'comments', 'name', 'delete'));
  assert.equal(requests.length, count + 1);
});

test('content editing endpoints follow Halo contracts', async ({
  onTestFinished,
}) => {
  const requests: {
    method?: string;
    url?: string;
    type?: string;
    body: unknown;
  }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      type: req.headers['content-type'],
      body: body ? JSON.parse(body) : undefined,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        metadata: { name: 'name', version: 7 },
        spec: { raw: '<p>hi</p>', content: '<p>hi</p>' },
      })
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  for (const resource of ['comments', 'replies'] as const) {
    const latest = await fetchCommentContent(
      baseUrl,
      resource,
      'name/with space'
    );
    assert.equal(latest.metadata.version, 7);
    assert.deepEqual(requests.at(-1), {
      method: 'GET',
      url: `/apis/content.halo.run/v1alpha1/${resource}/name%2Fwith%20space`,
      type: undefined,
      body: undefined,
    });

    await updateCommentContent(baseUrl, resource, 'name/with space', {
      raw: '<p>edited</p>',
      content: '<p>edited</p>',
      version: 7,
    });
    assert.deepEqual(requests.at(-1), {
      method: 'PUT',
      url: `/apis/api.console.halo.run/v1alpha1/${resource}/name%2Fwith%20space/content`,
      type: 'application/json',
      body: { raw: '<p>edited</p>', content: '<p>edited</p>', version: 7 },
    });
  }
});
