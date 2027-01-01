import { css, html, LitElement } from 'lit';
import './icons/icon-loading';
import type { CommentWithReplyVoList } from '@halo-dev/api-client';
import { consume } from '@lit/context';
import { msg } from '@lit/localize';
import { state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import {
  baseUrlContext,
  configMapDataContext,
  groupContext,
  kindContext,
  nameContext,
  toastContext,
  versionContext,
} from './context';
import type { ToastManager } from './lit-toast';
import type { ConfigMapData } from './types';
import './comment-pagination';
import './comment-item';
import { when } from 'lit/directives/when.js';
import { ofetch } from 'ofetch';
import baseStyles from './styles/base';
import type { CommentManagedDetail } from './utils/comment-management';
import { getInitialReplySize } from './utils/reply-pagination';

type CommentSort = 'latest' | 'hottest' | 'oldest';

const COMMENT_SORT_ORDERS: Record<CommentSort, string[] | undefined> = {
  latest: undefined,
  hottest: ['spec.top,desc', 'spec.priority,asc', 'status.replyCount,desc'],
  oldest: ['spec.top,desc', 'spec.priority,asc', 'spec.creationTime,asc'],
};

export class CommentList extends LitElement {
  @consume({ context: baseUrlContext })
  @state()
  baseUrl = '';

  @consume({ context: groupContext })
  @state()
  group = '';

  @consume({ context: kindContext })
  @state()
  kind = '';

  @consume({ context: nameContext })
  @state()
  name = '';

  @consume({ context: versionContext })
  @state()
  version = '';

  @consume({ context: configMapDataContext })
  @state()
  configMapData: ConfigMapData | undefined;

  @consume({ context: toastContext, subscribe: true })
  @state()
  toastManager: ToastManager | undefined;

  @state()
  comments: CommentWithReplyVoList = {
    page: 1,
    size: 20,
    total: 0,
    items: [],
    first: true,
    last: false,
    hasNext: false,
    hasPrevious: false,
    totalPages: 0,
  };

  @state()
  loading = false;

  @state()
  loadFailed = false;

  @state()
  sort: CommentSort = 'latest';

  private requestId = 0;

  private pageChangeShouldPush = false;

  private hasLoaded = false;

  private activeReplyItem?: { closeReplyForm(): void };

  private onReplyFormOpen(event: CustomEvent<{ closeReplyForm(): void }>) {
    event.stopPropagation();
    if (this.activeReplyItem === event.detail) {
      return;
    }
    this.activeReplyItem?.closeReplyForm();
    this.activeReplyItem = event.detail;
  }

  private onCommentManaged(event: CustomEvent<CommentManagedDetail>) {
    const { action, restoreFocus, commentName, visibleReplyCountDelta } =
      event.detail;
    if (action === 'delete' && restoreFocus) {
      this.tabIndex = -1;
      this.focus({ preventScroll: true });
    }
    return this.fetchComments({
      replyCountFor: commentName,
      visibleReplyCountDelta,
    });
  }

  override disconnectedCallback(): void {
    // Invalidate in-flight requests so a late response cannot rewrite the URL.
    this.requestId++;
    this.pageChangeShouldPush = false;
    window.removeEventListener('halo:comment:created', this.onCommentCreated);
    window.removeEventListener('popstate', this.onLocationChange);
    this.activeReplyItem?.closeReplyForm();
    this.activeReplyItem = undefined;
    super.disconnectedCallback();
  }

  get shouldDisplayPagination() {
    if (this.loading) {
      return false;
    }

    return this.comments.hasNext || this.comments.hasPrevious;
  }

  async onPageChange(e: CustomEvent) {
    const data = e.detail;
    this.comments.page = data.page;
    this.pageChangeShouldPush = true;
    await this.fetchComments({ scrollIntoView: true });
  }

  private onSortSelect(sort: CommentSort) {
    if (this.sort === sort) return;
    this.sort = sort;
    this.pageChangeShouldPush = false;
    void this.fetchComments({ page: 1 });
  }

  private async onSortKeydown(event: KeyboardEvent, index: number) {
    const options = this.sortOptions;
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        nextIndex = (index + 1) % options.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        nextIndex = (index - 1 + options.length) % options.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = options.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = options[nextIndex];
    if (!next) return;
    this.onSortSelect(next.value);
    await this.updateComplete;
    this.renderRoot
      .querySelector<HTMLButtonElement>(`[data-sort="${next.value}"]`)
      ?.focus({ preventScroll: true });
  }

  private get sortOptions(): { value: CommentSort; label: string }[] {
    return [
      { value: 'latest', label: msg('Latest') },
      { value: 'hottest', label: msg('Hottest') },
      { value: 'oldest', label: msg('Oldest') },
    ];
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.fetchComments({ page: this.readPageFromUrl() });

    // Handle halo:comment:created event, then reload the comment list
    window.addEventListener('halo:comment:created', this.onCommentCreated);
    window.addEventListener('popstate', this.onLocationChange);
  }

  private onCommentCreated = () => {
    this.fetchComments({ page: 1, scrollIntoView: true });
  };

  private onLocationChange = () => {
    this.pageChangeShouldPush = false;
    const page = this.readPageFromUrl() ?? 1;
    if (page !== this.comments.page) {
      void this.fetchComments({ page, scrollIntoView: true });
    }
  };

  private readPageFromUrl() {
    const page = Number(
      new URL(location.href).searchParams.get('comment-page')
    );
    return Number.isInteger(page) && page > 0 ? page : undefined;
  }

  private syncPageToUrl() {
    const url = new URL(location.href);
    const current = url.searchParams.get('comment-page');
    const next = this.comments.page > 1 ? String(this.comments.page) : null;
    if (current === next) {
      this.pageChangeShouldPush = false;
      return;
    }
    if (next === null) {
      url.searchParams.delete('comment-page');
    } else {
      url.searchParams.set('comment-page', next);
    }
    if (this.pageChangeShouldPush) {
      history.pushState(history.state, '', url);
    } else {
      history.replaceState(history.state, '', url);
    }
    this.pageChangeShouldPush = false;
  }

  async fetchComments(options?: {
    page?: number;
    scrollIntoView?: boolean;
    replyCountFor?: string;
    visibleReplyCountDelta?: number;
  }) {
    const { page, scrollIntoView, replyCountFor, visibleReplyCountDelta } =
      options || {};
    const requestId = ++this.requestId;
    try {
      if (!this.hasLoaded) {
        this.loading = true;
      }

      if (page) {
        this.comments.page = page;
      }

      const replySize = this.configMapData?.basic.replySize ?? 10;
      const withReplySize = this.configMapData?.basic.withReplySize ?? 5;

      const data = await ofetch<CommentWithReplyVoList>(
        `${this.baseUrl}/apis/api.halo.run/v1alpha1/comments`,
        {
          query: {
            group: this.group,
            kind: this.kind,
            name: this.name,
            page: this.comments.page,
            size: this.configMapData?.basic.size || 20,
            version: this.version,
            withReplies: this.configMapData?.basic.withReplies || false,
            replySize: getInitialReplySize(withReplySize, replySize),
            sort: COMMENT_SORT_ORDERS[this.sort],
          },
        }
      );

      if (requestId !== this.requestId) return;

      const lastPage = Math.max(1, data.totalPages);
      if (data.page > lastPage) {
        await this.fetchComments({ ...options, page: lastPage });
        return;
      }

      if (replyCountFor) {
        const previousVisibleReplyCount =
          this.comments.items.find(
            (item) => item.metadata.name === replyCountFor
          )?.status?.visibleReplyCount ?? 0;
        const comment = data.items.find(
          (item) => item.metadata.name === replyCountFor
        );
        if (comment) {
          comment.status = {
            ...comment.status,
            visibleReplyCount: Math.max(
              0,
              previousVisibleReplyCount + (visibleReplyCountDelta ?? 0)
            ),
          };
        }
      }
      if (requestId !== this.requestId) return;
      this.loadFailed = false;
      this.comments = data;
      this.syncPageToUrl();
    } catch (_error) {
      if (requestId !== this.requestId) return;
      this.pageChangeShouldPush = false;
      this.loadFailed = true;
      console.error(_error);
      this.toastManager?.error(
        msg('Failed to load comment list, please try again later')
      );
    } finally {
      if (requestId === this.requestId) {
        this.loading = false;
        this.hasLoaded = true;

        if (scrollIntoView) {
          this.scrollIntoView({
            block: 'start',
            inline: 'start',
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
              ? 'instant'
              : 'smooth',
          });
        }
      }
    }
  }

  override render() {
    const sortOptions = this.sortOptions;
    const sortIndex = sortOptions.findIndex(
      (option) => option.value === this.sort
    );
    return html`
      <div class="comment-list-main mt-5">
        <div class="comment-list-header my-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 class="comment-stats font-medium text-sm text-text-1">
            ${
              this.loading
                ? html`<span class="comment-count-skeleton" aria-hidden="true"></span>
                    <span class="sr-only" role="status" aria-live="polite">${msg('Loading…')}</span>`
                : html`<span role="status" aria-live="polite">${msg(html`${this.comments.total} Comments`)}</span>`
            }
          </h3>
          <div
            class="comment-sort"
            style=${`--sort-count: ${sortOptions.length}; --sort-index: ${sortIndex}`}
            role="radiogroup"
            aria-label=${msg('Sort')}
            aria-orientation="horizontal"
          >
            <span class="comment-sort-indicator" aria-hidden="true"></span>
            ${sortOptions.map((option, index) => {
              const selected = this.sort === option.value;
              return html`<button
                type="button"
                role="radio"
                data-sort=${option.value}
                aria-checked=${selected}
                tabindex=${selected ? '0' : '-1'}
                class="comment-sort-option"
                @click=${() => this.onSortSelect(option.value)}
                @keydown=${(event: KeyboardEvent) =>
                  this.onSortKeydown(event, index)}
              >${option.label}</button>`;
            })}
          </div>
        </div>

        ${
          this.loading
            ? this.renderLoadingSkeleton()
            : html`
              ${when(
                this.comments.total === 0 && !this.loadFailed,
                () =>
                  html`<p class="comment-empty text-sm text-text-3 py-4">${msg('No comments yet')}</p>`
              )}
              <div class="comment-list" @reply-form-open=${this.onReplyFormOpen} @comment-managed=${this.onCommentManaged}>
                ${repeat(
                  this.comments.items,
                  (item) => item.metadata.name,
                  (item) =>
                    html` <comment-item .comment=${item}></comment-item>`
                )}
              </div>
            `
        }
      </div>
    ${when(
      this.shouldDisplayPagination,
      () => html`<comment-pagination
            .total=${this.comments.total}
            .page=${this.comments.page}
            .size=${this.comments.size}
            @page-change=${this.onPageChange}
          ></comment-pagination>
        `
    )}
    `;
  }

  private renderLoadingSkeleton() {
    return html`<div class="comment-list comment-list-loading" aria-hidden="true">
      ${Array.from(
        { length: 3 },
        () => html`<div class="comment-skeleton-item">
          <div class="comment-skeleton-avatar"></div>
          <div class="comment-skeleton-main">
            <div class="comment-skeleton-line comment-skeleton-meta"></div>
            <div class="comment-skeleton-line comment-skeleton-content"></div>
            <div class="comment-skeleton-line comment-skeleton-content-short"></div>
            <div class="comment-skeleton-actions">
              <div class="comment-skeleton-pill"></div>
              <div class="comment-skeleton-pill"></div>
            </div>
          </div>
        </div>`
      )}
    </div>`;
  }

  static override styles = [
    ...baseStyles,
    css`
    .comment-count-skeleton {
      display: inline-block;
      width: 4.5em;
      height: 0.875em;
      border-radius: var(--halo-cw-base-rounded, 0.5em);
      background-color: var(--halo-cw-muted-3-color, #f1f5f9);
      vertical-align: middle;
    }

    .comment-skeleton-item {
      display: flex;
      gap: 0.75em;
      padding: 1em 0;
    }

    .comment-skeleton-avatar {
      flex: none;
      width: var(--halo-cw-avatar-size, 2.25em);
      height: var(--halo-cw-avatar-size, 2.25em);
      border-radius: var(--halo-cw-avatar-rounded, 9999px);
      background-color: var(--halo-cw-muted-3-color, #f1f5f9);
    }

    .comment-skeleton-main {
      flex: 1 1 auto;
      min-width: 0;
    }

    .comment-skeleton-line,
    .comment-skeleton-pill {
      height: 1.25em;
      border-radius: var(--halo-cw-base-rounded, 0.5em);
      background-color: var(--halo-cw-muted-3-color, #f1f5f9);
    }

    .comment-skeleton-meta {
      width: 25%;
      height: 1em;
    }

    .comment-skeleton-content {
      width: 70%;
      margin-top: 0.5em;
    }

    .comment-skeleton-content-short {
      width: 45%;
      margin-top: 0.5em;
    }

    .comment-skeleton-actions {
      display: flex;
      gap: 0.75em;
      margin-top: 0.5em;
    }

    .comment-skeleton-pill {
      width: 2.5em;
    }

    .comment-sort {
      position: relative;
      isolation: isolate;
      display: inline-grid;
      grid-auto-flow: column;
      grid-auto-columns: 1fr;
      align-items: center;
      gap: 0.143em;
      width: max-content;
      padding: 0.286em;
      border-radius: var(--halo-cw-base-rounded, 0.5em);
      background-color: var(--halo-cw-muted-3-color, #f1f5f9);
      font-size: 0.875em;
    }

    .comment-sort-indicator {
      position: absolute;
      top: 0.286em;
      left: 0.286em;
      z-index: 0;
      width: calc(
        (100% - 2 * 0.286em - (var(--sort-count) - 1) * 0.143em) /
          var(--sort-count)
      );
      height: calc(100% - 2 * 0.286em);
      border-radius: calc(var(--halo-cw-base-rounded, 0.5em) - 2px);
      background-color: var(--halo-cw-surface-color, #ffffff);
      box-shadow: var(--ui-shadow-xs, 0 1px 2px 0 rgb(0 0 0 / 0.05));
      pointer-events: none;
      transform: translateX(calc(var(--sort-index) * (100% + 0.143em)));
      transition: transform 200ms ease-out;
    }

    .comment-sort-option {
      position: relative;
      z-index: 10;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 2em;
      padding-inline: 0.714em;
      border-radius: calc(var(--halo-cw-base-rounded, 0.5em) - 2px);
      color: color-mix(
        in oklab,
        var(--halo-cw-text-3-color, #475569) 75%,
        var(--halo-cw-text-1-color, #0f172a)
      );
      font-size: 1em;
      font-weight: 500;
      line-height: 1.429em;
      white-space: nowrap;
      cursor: pointer;
      transition: color 150ms ease-out;
    }

    .comment-sort-option:hover,
    .comment-sort-option[aria-checked='true'] {
      color: var(--halo-cw-text-1-color, #0f172a);
    }

    .comment-sort-option:focus-visible {
      outline: 2px solid var(--halo-cw-primary-1-color, #4ccba0);
      outline-offset: -2px;
    }

    @unocss-placeholder;
  `,
  ];
}

customElements.get('comment-list') ||
  customElements.define('comment-list', CommentList);

declare global {
  interface HTMLElementTagNameMap {
    'comment-list': CommentList;
  }
}
