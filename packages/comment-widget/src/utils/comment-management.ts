import type {
  Comment,
  Reply,
  ReplyVo,
  UserPermission,
} from '@halo-dev/api-client';
import { ofetch } from 'ofetch';

export type ManagementAction =
  | 'approve'
  | 'unapprove'
  | 'hide'
  | 'unhide'
  | 'pin'
  | 'unpin'
  | 'delete';

export async function fetchManagementPermission(baseUrl: string) {
  try {
    const data = await ofetch<UserPermission>(
      `${baseUrl}/apis/api.console.halo.run/v1alpha1/users/-/permissions`
    );
    return (
      data.uiPermissions.includes('*') ||
      data.uiPermissions.includes('system:comments:manage')
    );
  } catch {
    return false;
  }
}

export async function manageComment(
  baseUrl: string,
  resource: 'comments' | 'replies',
  name: string,
  action: ManagementAction
) {
  const url = `${baseUrl}/apis/content.halo.run/v1alpha1/${resource}/${encodeURIComponent(name)}`;
  if (action === 'delete') {
    await ofetch(url, { method: 'DELETE', retry: 0 });
    return;
  }
  const approval = action === 'approve' || action === 'unapprove';
  await ofetch(url, {
    method: 'PATCH',
    retry: 0,
    headers: { 'Content-Type': 'application/json-patch+json' },
    body: approval
      ? [
          { op: 'add', path: '/spec/approved', value: action === 'approve' },
          {
            op: 'add',
            path: '/spec/approvedTime',
            value: action === 'approve' ? new Date().toISOString() : '',
          },
        ]
      : [
          {
            op: 'add',
            path:
              action === 'pin' || action === 'unpin'
                ? '/spec/top'
                : '/spec/hidden',
            value: action === 'pin' || action === 'hide',
          },
        ],
  });
}

export interface CommentContentUpdate {
  raw: string;
  content: string;
  version: number;
}

export async function fetchCommentContent(
  baseUrl: string,
  resource: 'comments' | 'replies',
  name: string
) {
  return ofetch<Comment | Reply>(
    `${baseUrl}/apis/content.halo.run/v1alpha1/${resource}/${encodeURIComponent(name)}`,
    { retry: 0 }
  );
}

export async function updateCommentContent(
  baseUrl: string,
  resource: 'comments' | 'replies',
  name: string,
  body: CommentContentUpdate
) {
  await ofetch(
    `${baseUrl}/apis/api.console.halo.run/v1alpha1/${resource}/${encodeURIComponent(name)}/content`,
    { method: 'PUT', body, retry: 0 }
  );
}

export interface CommentManagedDetail {
  action: ManagementAction | 'edit';
  restoreFocus: boolean;
  commentName?: string;
  visibleReplyCountDelta?: number;
}

export function getVisibleReplyCountDelta(
  reply: ReplyVo,
  action: ManagementAction
) {
  const visible = reply.spec.approved === true && reply.spec.hidden === false;
  switch (action) {
    case 'approve':
      return !reply.spec.approved && reply.spec.hidden === false ? 1 : 0;
    case 'unapprove':
    case 'hide':
    case 'delete':
      return visible ? -1 : 0;
    case 'unhide':
      return reply.spec.approved === true && reply.spec.hidden === true ? 1 : 0;
    default:
      return 0;
  }
}
