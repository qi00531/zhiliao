import { z } from 'zod'
import type { GithubRelayTask } from './relay-client'
import type {
  GithubControlEvent,
  GithubObjectType,
  GithubUserRelation,
  NormalizedGithubEvent,
  NormalizedGithubTask,
} from './types'

export type GithubNormalizationErrorCode =
  | 'UNSUPPORTED_EVENT'
  | 'UNSUPPORTED_ACTION'
  | 'MISSING_STABLE_ID'
  | 'INVALID_EVENT_PAYLOAD'
  | 'INVALID_SOURCE_URL'
  | 'FIELD_TOO_LONG'
  | 'ACTION_MISMATCH'
  | 'INSTALLATION_MISMATCH'
  | 'REPOSITORY_MISMATCH'

export class GithubNormalizationError extends Error {
  constructor(readonly code: GithubNormalizationErrorCode) {
    super(code)
    this.name = 'GithubNormalizationError'
  }
}

export interface NormalizeOptions {
  githubHost?: string
  maxTitleChars?: number
  maxBodyChars?: number
  maxActorChars?: number
  maxRepositoryChars?: number
  maxUrlChars?: number
}

const DEFAULT_OPTIONS: Required<NormalizeOptions> = {
  githubHost: 'github.com',
  maxTitleChars: 1_000,
  maxBodyChars: 20_000,
  maxActorChars: 100,
  maxRepositoryChars: 200,
  maxUrlChars: 2_000,
}

const ACTIONS: Record<string, Set<string>> = {
  issues: new Set([
    'assigned', 'closed', 'deleted', 'demilestoned', 'edited', 'labeled', 'locked',
    'milestoned', 'opened', 'pinned', 'reopened', 'status_changed', 'transferred',
    'unassigned', 'unlocked', 'unpinned', 'unlabeled', 'typed', 'untyped',
  ]),
  issue_comment: new Set(['created', 'deleted', 'edited']),
  pull_request: new Set([
    'assigned', 'auto_merge_disabled', 'auto_merge_enabled', 'closed', 'converted_to_draft',
    'dequeued', 'demilestoned', 'edited', 'enqueued', 'labeled', 'locked', 'milestoned',
    'opened', 'ready_for_review', 'reopened', 'review_request_removed', 'review_requested',
    'synchronize', 'unassigned', 'unlabeled', 'unlocked',
  ]),
  pull_request_review: new Set(['dismissed', 'edited', 'submitted']),
  pull_request_review_comment: new Set(['created', 'deleted', 'edited']),
  release: new Set(['created', 'deleted', 'edited', 'prereleased', 'published', 'released', 'unpublished']),
  workflow_run: new Set(['completed', 'in_progress', 'requested']),
  installation: new Set(['created', 'deleted', 'new_permissions_accepted', 'suspend', 'unsuspend']),
  installation_repositories: new Set(['added', 'removed']),
}

const idSchema = z.union([z.number().int().positive(), z.string().regex(/^\d+$/)])
const userSchema = z.object({ login: z.string().min(1) })
const installationSchema = z.object({ id: idSchema })
const repositorySchema = z.object({ id: idSchema, full_name: z.string().min(1) })

const issueCoreSchema = z.object({
  id: idSchema,
  number: z.number().int().positive(),
  title: z.string().min(1),
  body: z.string().nullable().optional(),
  html_url: z.string().min(1),
  user: userSchema.optional(),
  assignee: userSchema.nullable().optional(),
  assignees: z.array(userSchema).optional(),
  updated_at: z.string().optional(),
  created_at: z.string().optional(),
})

const pullRequestCoreSchema = z.object({
  id: idSchema,
  number: z.number().int().positive(),
  title: z.string().min(1),
  body: z.string().nullable().optional(),
  html_url: z.string().min(1),
  user: userSchema.optional(),
  assignee: userSchema.nullable().optional(),
  assignees: z.array(userSchema).optional(),
  requested_reviewers: z.array(userSchema).optional(),
  updated_at: z.string().optional(),
  created_at: z.string().optional(),
})

const issuesSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  issue: issueCoreSchema,
  sender: userSchema,
})

const issueCommentSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  issue: issueCoreSchema,
  comment: z.object({
    id: idSchema,
    body: z.string().nullable().optional(),
    html_url: z.string().min(1),
    user: userSchema,
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
  }),
  sender: userSchema,
})

const pullRequestSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  pull_request: pullRequestCoreSchema,
  sender: userSchema,
})

const pullRequestReviewSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  pull_request: pullRequestCoreSchema,
  review: z.object({
    id: idSchema,
    body: z.string().nullable().optional(),
    html_url: z.string().min(1),
    user: userSchema,
    submitted_at: z.string().optional(),
    updated_at: z.string().optional(),
  }),
  sender: userSchema,
})

const pullRequestReviewCommentSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  pull_request: pullRequestCoreSchema,
  comment: z.object({
    id: idSchema,
    body: z.string().nullable().optional(),
    html_url: z.string().min(1),
    user: userSchema,
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
  }),
  sender: userSchema,
})

const releaseSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  release: z.object({
    id: idSchema,
    tag_name: z.string().min(1),
    name: z.string().nullable().optional(),
    body: z.string().nullable().optional(),
    html_url: z.string().min(1),
    draft: z.boolean().optional(),
    prerelease: z.boolean().optional(),
    author: userSchema.optional(),
    published_at: z.string().optional(),
    created_at: z.string().optional(),
  }),
  sender: userSchema,
})

const workflowRunSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repository: repositorySchema,
  workflow_run: z.object({
    id: idSchema,
    name: z.string().min(1),
    html_url: z.string().min(1),
    status: z.string().optional(),
    conclusion: z.string().nullable().optional(),
    head_branch: z.string().nullable().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    pull_requests: z.array(z.object({
      id: idSchema.optional(),
      number: z.number().int().positive().optional(),
    })).nullable().optional(),
  }),
  sender: userSchema,
})

const installationEventSchema = z.object({
  action: z.string().min(1),
  installation: z.object({
    id: idSchema,
    account: z.object({
      login: z.string().min(1).optional(),
      id: idSchema.optional(),
    }).nullable().optional(),
  }),
})

const repositorySelectionSchema = z.object({
  action: z.string().min(1),
  installation: installationSchema,
  repositories_added: z.array(z.object({ id: idSchema })).optional(),
  repositories_removed: z.array(z.object({ id: idSchema })).optional(),
})

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function idString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string') {
    const normalized = value.replace(/^0+/, '')
    if (normalized.length > 0) return normalized
  }
  return null
}

function resolveOptions(options: NormalizeOptions): Required<NormalizeOptions> {
  return { ...DEFAULT_OPTIONS, ...options }
}

function assertAction(event: string, action: string): void {
  const allowed = ACTIONS[event]
  if (!allowed) throw new GithubNormalizationError('UNSUPPORTED_EVENT')
  if (!allowed.has(action)) throw new GithubNormalizationError('UNSUPPORTED_ACTION')
}

function sameLogin(value: string | null | undefined, current: string | null): boolean {
  return Boolean(value && current && value.toLowerCase() === current.toLowerCase())
}

function bounded(value: string | null | undefined, max: number): string {
  const text = value ?? ''
  if (text.length > max) throw new GithubNormalizationError('FIELD_TOO_LONG')
  return text
}

function boundedTitle(value: string, max: number): string {
  const title = value.trim()
  if (!title) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  return bounded(title, max)
}

function boundedLogin(value: string, max: number): string {
  if (!value || value.length > max) {
    throw new GithubNormalizationError(value ? 'FIELD_TOO_LONG' : 'INVALID_EVENT_PAYLOAD')
  }
  return value
}

function validatedUrl(value: string, options: Required<NormalizeOptions>): string {
  if (value.length > options.maxUrlChars) throw new GithubNormalizationError('FIELD_TOO_LONG')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new GithubNormalizationError('INVALID_SOURCE_URL')
  }
  if (url.protocol !== 'https:' || url.hostname !== options.githubHost || url.username || url.password) {
    throw new GithubNormalizationError('INVALID_SOURCE_URL')
  }
  return url.toString()
}

function timeOf(value: unknown, fallback: Date): Date {
  if (typeof value === 'string') {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date
  }
  return fallback
}

function taskTime(task: GithubRelayTask): Date {
  const date = new Date(task.occurredAt)
  if (Number.isNaN(date.getTime())) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  return date
}

function issueRelation(
  issue: z.infer<typeof issueCoreSchema>,
  senderLogin: string,
  current: string | null,
  commentLogin?: string,
): GithubUserRelation {
  if (!current) return 'none'
  if (sameLogin(issue.assignee?.login, current)) return 'assignee'
  if (issue.assignees?.some((user) => sameLogin(user.login, current))) return 'assignee'
  if (sameLogin(issue.user?.login, current)) return 'author'
  if (sameLogin(commentLogin, current) || sameLogin(senderLogin, current)) return 'participant'
  return 'none'
}

function pullRequestRelation(
  pullRequest: z.infer<typeof pullRequestCoreSchema>,
  senderLogin: string,
  current: string | null,
  reviewerLogin?: string,
): GithubUserRelation {
  if (!current) return 'none'
  if (pullRequest.requested_reviewers?.some((user) => sameLogin(user.login, current))) return 'reviewer'
  if (sameLogin(reviewerLogin, current)) return 'reviewer'
  if (sameLogin(pullRequest.assignee?.login, current)) return 'assignee'
  if (pullRequest.assignees?.some((user) => sameLogin(user.login, current))) return 'assignee'
  if (sameLogin(pullRequest.user?.login, current)) return 'author'
  if (sameLogin(senderLogin, current)) return 'participant'
  return 'none'
}

function baseEvent(
  task: GithubRelayTask,
  options: Required<NormalizeOptions>,
  fields: {
    repository: string
    objectType: GithubObjectType
    objectId: string
    number: number | null
    title: string
    body: string
    actor: string
    occurredAt: Date
    sourceUrl: string
    currentUserRelation: GithubUserRelation
  },
  repositoryId: string,
  installationId: string,
): NormalizedGithubEvent {
  return {
    kind: 'event',
    deliveryId: task.deliveryId,
    eventType: task.event,
    action: task.action,
    installationId,
    repositoryId,
    repository: bounded(fields.repository, options.maxRepositoryChars),
    objectType: fields.objectType,
    objectId: fields.objectId,
    number: fields.number,
    title: fields.title,
    body: fields.body,
    actor: fields.actor,
    occurredAt: fields.occurredAt,
    sourceUrl: fields.sourceUrl,
    currentUserRelation: fields.currentUserRelation,
  }
}

function parseOrThrow<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload)
  if (!result.success) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  return result.data
}

function normalizeControl(task: GithubRelayTask): GithubControlEvent {
  const payload = recordOf(task.payload)
  if (!payload) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  if (typeof payload.action !== 'string') throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  if (payload.action !== task.action) throw new GithubNormalizationError('ACTION_MISMATCH')

  const installationId = idString(recordOf(payload.installation)?.id)
  if (!installationId) throw new GithubNormalizationError('MISSING_STABLE_ID')
  if (installationId !== task.installationId) {
    throw new GithubNormalizationError('INSTALLATION_MISMATCH')
  }

  if (task.event === 'installation') {
    const parsed = parseOrThrow(installationEventSchema, payload)
    const account = parsed.installation.account
    return {
      kind: 'control',
      controlType: 'installation',
      action: task.action,
      installationId,
      accountLogin: account?.login ?? null,
      accountId: account?.id === undefined ? null : idString(account.id),
    }
  }

  const parsed = parseOrThrow(repositorySelectionSchema, payload)
  const repositories = task.action === 'added' ? parsed.repositories_added : parsed.repositories_removed
  const repositoryIds = (repositories ?? []).map((repository) => idString(repository.id)).filter((id): id is string => Boolean(id))
  if (repositoryIds.length === 0) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  return {
    kind: 'control',
    controlType: 'installation_repositories',
    action: task.action as 'added' | 'removed',
    installationId,
    repositoryIds,
  }
}

export function normalizeGithubTask(
  task: GithubRelayTask,
  currentGithubLogin: string | null,
  options: NormalizeOptions = {},
): NormalizedGithubTask {
  assertAction(task.event, task.action)
  if (task.event === 'installation' || task.event === 'installation_repositories') {
    return normalizeControl(task)
  }

  const resolved = resolveOptions(options)
  const payload = recordOf(task.payload)
  if (!payload) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  if (typeof payload.action !== 'string') throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  if (payload.action !== task.action) throw new GithubNormalizationError('ACTION_MISMATCH')

  const installationId = idString(recordOf(payload.installation)?.id)
  if (!installationId) throw new GithubNormalizationError('MISSING_STABLE_ID')
  if (installationId !== task.installationId) {
    throw new GithubNormalizationError('INSTALLATION_MISMATCH')
  }

  const repositoryRecord = recordOf(payload.repository)
  const repositoryId = idString(repositoryRecord?.id)
  if (!repositoryId) throw new GithubNormalizationError('MISSING_STABLE_ID')
  if (task.repositoryId && repositoryId !== task.repositoryId) {
    throw new GithubNormalizationError('REPOSITORY_MISMATCH')
  }

  const repositoryName = typeof repositoryRecord?.full_name === 'string' ? repositoryRecord.full_name : ''
  if (!repositoryName) throw new GithubNormalizationError('INVALID_EVENT_PAYLOAD')
  const fallbackTime = taskTime(task)
  const currentUser = currentGithubLogin

  switch (task.event) {
    case 'issues': {
      if (!idString(recordOf(payload.issue)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(issuesSchema, payload)
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'issue',
        objectId: idString(parsed.issue.id) as string,
        number: parsed.issue.number,
        title: boundedTitle(parsed.issue.title, resolved.maxTitleChars),
        body: bounded(parsed.issue.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.issue.updated_at ?? parsed.issue.created_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.issue.html_url, resolved),
        currentUserRelation: issueRelation(parsed.issue, parsed.sender.login, currentUser),
      }, repositoryId, installationId)
    }
    case 'issue_comment': {
      if (!idString(recordOf(payload.issue)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(issueCommentSchema, payload)
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'issue',
        objectId: idString(parsed.issue.id) as string,
        number: parsed.issue.number,
        title: boundedTitle(parsed.issue.title, resolved.maxTitleChars),
        body: bounded(parsed.comment.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.comment.updated_at ?? parsed.comment.created_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.comment.html_url, resolved),
        currentUserRelation: issueRelation(parsed.issue, parsed.sender.login, currentUser, parsed.comment.user.login),
      }, repositoryId, installationId)
    }
    case 'pull_request': {
      if (!idString(recordOf(payload.pull_request)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(pullRequestSchema, payload)
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'pull_request',
        objectId: idString(parsed.pull_request.id) as string,
        number: parsed.pull_request.number,
        title: boundedTitle(parsed.pull_request.title, resolved.maxTitleChars),
        body: bounded(parsed.pull_request.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.pull_request.updated_at ?? parsed.pull_request.created_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.pull_request.html_url, resolved),
        currentUserRelation: pullRequestRelation(parsed.pull_request, parsed.sender.login, currentUser),
      }, repositoryId, installationId)
    }
    case 'pull_request_review': {
      if (!idString(recordOf(payload.pull_request)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(pullRequestReviewSchema, payload)
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'pull_request',
        objectId: idString(parsed.pull_request.id) as string,
        number: parsed.pull_request.number,
        title: boundedTitle(parsed.pull_request.title, resolved.maxTitleChars),
        body: bounded(parsed.review.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.review.submitted_at ?? parsed.review.updated_at ?? parsed.pull_request.updated_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.review.html_url, resolved),
        currentUserRelation: pullRequestRelation(parsed.pull_request, parsed.sender.login, currentUser, parsed.review.user.login),
      }, repositoryId, installationId)
    }
    case 'pull_request_review_comment': {
      if (!idString(recordOf(payload.pull_request)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(pullRequestReviewCommentSchema, payload)
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'pull_request',
        objectId: idString(parsed.pull_request.id) as string,
        number: parsed.pull_request.number,
        title: boundedTitle(parsed.pull_request.title, resolved.maxTitleChars),
        body: bounded(parsed.comment.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.comment.updated_at ?? parsed.comment.created_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.comment.html_url, resolved),
        currentUserRelation: pullRequestRelation(parsed.pull_request, parsed.sender.login, currentUser, parsed.comment.user.login),
      }, repositoryId, installationId)
    }
    case 'release': {
      if (!idString(recordOf(payload.release)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(releaseSchema, payload)
      const title = parsed.release.name?.trim() || parsed.release.tag_name
      const relation: GithubUserRelation = sameLogin(parsed.release.author?.login, currentUser)
        ? 'author'
        : sameLogin(parsed.sender.login, currentUser) ? 'participant' : 'none'
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: 'release',
        objectId: idString(parsed.release.id) as string,
        number: null,
        title: boundedTitle(title, resolved.maxTitleChars),
        body: bounded(parsed.release.body, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(parsed.release.published_at ?? parsed.release.created_at, fallbackTime),
        sourceUrl: validatedUrl(parsed.release.html_url, resolved),
        currentUserRelation: relation,
      }, repositoryId, installationId)
    }
    case 'workflow_run': {
      if (!idString(recordOf(payload.workflow_run)?.id)) throw new GithubNormalizationError('MISSING_STABLE_ID')
      const parsed = parseOrThrow(workflowRunSchema, payload)
      const run = parsed.workflow_run
      const associated = (run.pull_requests ?? []).find((pullRequest) => (
        idString(pullRequest.id) !== null && typeof pullRequest.number === 'number'
      ))
      const associatedId = associated ? idString(associated.id) : null
      const summary = [
        `workflow=${run.name}`,
        `status=${run.status ?? 'unknown'}`,
        `conclusion=${run.conclusion ?? 'none'}`,
        `branch=${run.head_branch ?? 'unknown'}`,
      ].join('; ')
      return baseEvent(task, resolved, {
        repository: parsed.repository.full_name,
        objectType: associatedId ? 'pull_request' : 'workflow_run',
        objectId: associatedId ?? (idString(run.id) as string),
        number: associated?.number ?? null,
        title: boundedTitle(run.name, resolved.maxTitleChars),
        body: bounded(summary, resolved.maxBodyChars),
        actor: boundedLogin(parsed.sender.login, resolved.maxActorChars),
        occurredAt: timeOf(run.updated_at ?? run.created_at, fallbackTime),
        sourceUrl: validatedUrl(run.html_url, resolved),
        currentUserRelation: 'none',
      }, repositoryId, installationId)
    }
    default:
      throw new GithubNormalizationError('UNSUPPORTED_EVENT')
  }
}
