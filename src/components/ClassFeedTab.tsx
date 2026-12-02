import {
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  Link2,
  MessageSquare,
  Paperclip,
  Pin,
  PinOff,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type { ClassPost, User } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface ClassFeedTabProps {
  classId: number;
  currentUser: User;
  canManage: boolean;
  onChanged: () => void;
  onSwitchTab?: (tab: 'exams' | 'assignments') => void;
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  return /^https?:\/\/.+/i.test(raw.trim());
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ClassFeedTab: React.FC<ClassFeedTabProps> = ({
  classId,
  currentUser,
  canManage,
  onChanged,
  onSwitchTab,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [posts, setPosts] = useState<ClassPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Composer state (Teacher / Admin)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [content, setContent] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [isPinned, setIsPinned] = useState(false);
  const [posting, setPosting] = useState(false);

  // Comments input map
  const [commentMap, setCommentMap] = useState<Record<number, string>>({});
  const [commentingPostId, setCommentingPostId] = useState<number | null>(null);

  // Confirm delete post / comment modals
  const [confirmDeletePost, setConfirmDeletePost] = useState<ClassPost | null>(null);
  const [confirmDeleteComment, setConfirmDeleteComment] = useState<{
    postId: number;
    commentId: number;
    authorName: string;
    content: string;
  } | null>(null);

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ posts: ClassPost[] }>(`/api/classes/${classId}/posts`);
      setPosts(res.posts);
    } catch (err) {
      setError(translateError(err, 'classes.feed.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [classId, translateError]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() && !file && !linkUrl.trim()) {
      setError(t('classes.feed.errors.needContent'));
      return;
    }
    setPosting(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('content', content.trim());
      formData.append('link_url', linkUrl.trim());
      formData.append('is_pinned', isPinned ? '1' : '0');
      if (file) {
        formData.append('file', file);
      }
      await apiUpload<{ id: number }>(`/api/classes/${classId}/posts`, formData);
      setContent('');
      setLinkUrl('');
      setFile(null);
      setIsPinned(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadPosts();
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.feed.errors.postFailed'));
    } finally {
      setPosting(false);
    }
  };

  const handleTogglePin = async (post: ClassPost) => {
    setError('');
    try {
      await apiFetch(`/api/classes/${classId}/posts/${post.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_pinned: post.is_pinned ? 0 : 1 }),
      });
      await loadPosts();
    } catch (err) {
      setError(translateError(err, 'classes.feed.errors.pinFailed'));
    }
  };

  const handleDeletePost = async () => {
    if (!confirmDeletePost) return;
    setError('');
    try {
      await apiFetch(`/api/classes/${classId}/posts/${confirmDeletePost.id}`, {
        method: 'DELETE',
      });
      setConfirmDeletePost(null);
      await loadPosts();
      onChanged();
    } catch (err) {
      const msg = translateError(err, 'classes.feed.errors.deletePostFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleAddComment = async (e: React.FormEvent, postId: number) => {
    e.preventDefault();
    const text = (commentMap[postId] || '').trim();
    if (!text) return;
    setCommentingPostId(postId);
    setError('');
    try {
      await apiFetch(`/api/classes/${classId}/posts/${postId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
      setCommentMap((prev) => ({ ...prev, [postId]: '' }));
      await loadPosts();
    } catch (err) {
      setError(translateError(err, 'classes.feed.errors.commentFailed'));
    } finally {
      setCommentingPostId(null);
    }
  };

  const handleDeleteComment = async () => {
    if (!confirmDeleteComment) return;
    setError('');
    try {
      await apiFetch(
        `/api/classes/${classId}/posts/${confirmDeleteComment.postId}/comments/${confirmDeleteComment.commentId}`,
        { method: 'DELETE' }
      );
      setConfirmDeleteComment(null);
      await loadPosts();
    } catch (err) {
      const msg = translateError(err, 'classes.feed.errors.deleteCommentFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}

      {canManage && (
        <form
          onSubmit={handleCreatePost}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <h3 className="font-display text-base font-bold text-slate-900">{t('classes.feed.createTitle')}</h3>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={t('classes.feed.postPlaceholder')}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex items-center gap-2 border border-slate-300 rounded-lg px-3 py-2 bg-slate-50/50">
              <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder={t('classes.feed.linkPlaceholder')}
                className="w-full text-sm bg-transparent focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-2 border border-slate-300 rounded-lg px-3 py-1.5 bg-slate-50/50">
              <label className="flex items-center gap-2 text-xs sm:text-sm text-slate-700 cursor-pointer truncate">
                <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                <span className="truncate">
                  {file ? file.name : t('classes.feed.attachPrompt')}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>
              {file && (
                <button
                  type="button"
                  onClick={() => {
                    setFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>{t('classes.feed.pinPost')}</span>
            </label>

            <button
              type="submit"
              disabled={posting}
              className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg flex items-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>{posting ? t('classes.feed.posting') : t('classes.feed.postBtn')}</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
          {t('classes.feed.loading')}
        </div>
      ) : posts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          <MessageSquare className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          {t('classes.feed.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <article
              key={post.id}
              className={`bg-white border rounded-xl p-5 space-y-4 ${
                post.is_pinned ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-slate-900">{post.author_name}</span>
                    {(post.author_role === 'teacher' || post.author_role === 'admin') && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-700 rounded">
                        {t('classes.feed.teacherBadge')}
                      </span>
                    )}
                    {post.is_pinned === 1 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
                        <Pin className="w-3 h-3" />
                        <span>{t('classes.feed.pinnedBadge')}</span>
                      </span>
                    )}
                    {post.post_type === 'exam_notice' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-md">
                        <ClipboardList className="w-3 h-3" />
                        <span>{t('classes.feed.examNoticeBadge')}</span>
                      </span>
                    )}
                    {post.post_type === 'assignment_notice' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md">
                        <FileText className="w-3 h-3" />
                        <span>{t('classes.feed.assignmentNoticeBadge')}</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {post.created_at ? formatDateTime(post.created_at) : ''}
                  </p>
                </div>

                {canManage && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTogglePin(post)}
                      className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors"
                      title={post.is_pinned ? t('classes.feed.unpinTooltip') : t('classes.feed.pinTooltip')}
                    >
                      {post.is_pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePost(post)}
                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                      title={t('classes.feed.deletePostTooltip')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">{post.content}</div>

              {(post.attachment_name || isSafeHttpUrl(post.link_url) || (onSwitchTab && post.post_type !== 'announcement')) && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {post.attachment_name && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadWithAuth(
                          `/api/classes/${classId}/posts/${post.id}/attachment`,
                          post.attachment_name
                        )
                      }
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5 text-blue-700" />
                      <span>{post.attachment_name}</span>
                      {post.attachment_size > 0 && (
                        <span className="text-slate-400 font-mono">
                          ({formatBytes(post.attachment_size)})
                        </span>
                      )}
                    </button>
                  )}

                  {isSafeHttpUrl(post.link_url) && (
                    <a
                      href={post.link_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 rounded-lg"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span className="max-w-[260px] truncate">{post.link_url}</span>
                    </a>
                  )}

                  {onSwitchTab && post.post_type === 'exam_notice' && (
                    <button
                      type="button"
                      onClick={() => onSwitchTab('exams')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg"
                    >
                      <span>{t('classes.feed.openExamsTab')}</span>
                    </button>
                  )}

                  {onSwitchTab && post.post_type === 'assignment_notice' && (
                    <button
                      type="button"
                      onClick={() => onSwitchTab('assignments')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                    >
                      <span>{t('classes.feed.openAssignmentsTab')}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Bình luận */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                {(post.comments || []).length > 0 && (
                  <div className="space-y-2">
                    {(post.comments || []).map((cmt) => {
                      const canDelComment = canManage || cmt.user_id === currentUser.id;
                      return (
                        <div
                          key={cmt.id}
                          className="flex items-start justify-between gap-3 bg-slate-50 rounded-lg px-3.5 py-2.5 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-slate-900">{cmt.full_name}</span>
                              {(cmt.role === 'teacher' || cmt.role === 'admin') && (
                                <span className="px-1.5 py-0.5 text-[10px] font-medium bg-blue-100 text-blue-800 rounded">
                                  {t('classes.feed.gvBadge')}
                                </span>
                              )}
                              <span className="text-slate-400 font-mono">
                                {cmt.created_at ? formatDateTime(cmt.created_at) : ''}
                              </span>
                            </div>
                            <p className="text-slate-700 whitespace-pre-wrap break-words">{cmt.content}</p>
                          </div>
                          {canDelComment && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteComment({
                                  postId: post.id,
                                  commentId: cmt.id,
                                  authorName: cmt.full_name,
                                  content: cmt.content,
                                })
                              }
                              className="text-slate-400 hover:text-red-600 p-1 shrink-0"
                              title={t('classes.feed.deleteCommentTooltip')}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <form onSubmit={(e) => handleAddComment(e, post.id)} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentMap[post.id] || ''}
                    onChange={(e) =>
                      setCommentMap((prev) => ({ ...prev, [post.id]: e.target.value }))
                    }
                    placeholder={t('classes.feed.commentPlaceholder')}
                    className="flex-1 px-3 py-1.5 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={commentingPostId === post.id || !(commentMap[post.id] || '').trim()}
                    className="px-3 py-1.5 text-xs sm:text-sm font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg whitespace-nowrap"
                  >
                    {commentingPostId === post.id ? t('classes.feed.sending') : t('classes.feed.sendComment')}
                  </button>
                </form>
              </div>
            </article>
          ))}
        </div>
      )}

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDeletePost)}
        title={t('classes.feed.deleteModal.title')}
        itemName={
          confirmDeletePost?.content
            ? `"${confirmDeletePost.content.slice(0, 60)}${confirmDeletePost.content.length > 60 ? '...' : ''}"`
            : undefined
        }
        description={t('classes.feed.deleteModal.body')}
        confirmLabel={t('classes.feed.deleteModal.confirmBtn')}
        onCancel={() => setConfirmDeletePost(null)}
        onConfirm={handleDeletePost}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDeleteComment)}
        title={t('confirmDelete.items.deleteCommentTitle')}
        itemName={
          confirmDeleteComment
            ? t('confirmDelete.items.deleteCommentName', { name: confirmDeleteComment.authorName })
            : undefined
        }
        description={
          confirmDeleteComment?.content ? (
            <p className="text-xs italic text-slate-600 dark:text-slate-300 line-clamp-2">
              "{confirmDeleteComment.content}"
            </p>
          ) : undefined
        }
        onCancel={() => setConfirmDeleteComment(null)}
        onConfirm={handleDeleteComment}
      />
    </div>
  );
};
