// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { GithubNormalizationError, normalizeGithubTask } from './normalize'
import type { GithubRelayTask } from './relay-client'
import type { NormalizedGithubEvent } from './types'

const currentUser = 'me'

function task(
  event: string,
  action: string,
  payload: unknown,
  overrides: Partial<GithubRelayTask> = {},
): GithubRelayTask {
  return {
    taskId: '11111111-1111-4111-8111-111111111111',
    deliveryId: 'delivery-1',
    event,
    action,
    installationId: '123',
    repositoryId: '456',
    occurredAt: '2026-11-25T10:00:00.000Z',
    leaseId: '22222222-2222-4222-8222-222222222222',
    leaseUntil: '2026-11-25T10:05:00.000Z',
    payload,
    ...overrides,
  }
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(GithubNormalizationError)
    expect((error as GithubNormalizationError).code).toBe(code)
    return
  }
  throw new Error('expected normalization to fail')
}

const repository = { id: 456, full_name: 'octocat/test-repo' }
const installation = { id: 123 }

const issue = {
  id: 1001,
  number: 7,
  title: 'Fix the build',
  body: 'Details',
  html_url: 'https://github.com/octocat/test-repo/issues/7',
  user: { login: 'alice' },
  assignee: { login: 'me' },
  assignees: [{ login: 'me' }],
  updated_at: '2026-11-25T09:59:00.000Z',
}

const pullRequest = {
  id: 3001,
  number: 12,
  title: 'Add feature',
  body: 'PR body',
  html_url: 'https://github.com/octocat/test-repo/pull/12',
  user: { login: 'alice' },
  requested_reviewers: [{ login: 'me' }],
  assignees: [],
  updated_at: '2026-11-25T09:58:00.000Z',
}

const release = {
  id: 6001,
  tag_name: 'v1.0.0',
  name: 'Release 1.0.0',
  body: 'Release notes',
  html_url: 'https://github.com/octocat/test-repo/releases/tag/v1.0.0',
  draft: false,
  prerelease: false,
  author: { login: 'me' },
  published_at: '2026-11-25T09:57:00.000Z',
}

const workflowRun = {
  id: 7001,
  name: 'CI',
  html_url: 'https://github.com/octocat/test-repo/actions/runs/7001',
  status: 'completed',
  conclusion: 'failure',
  head_branch: 'feature',
  updated_at: '2026-11-25T09:56:00.000Z',
  pull_requests: [{ id: 3001, number: 12 }],
}

describe('normalizeGithubTask', () => {
  it('normalizes an assigned Issue for the current assignee', () => {
    const result = normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      kind: 'event',
      deliveryId: 'delivery-1',
      eventType: 'issues',
      action: 'assigned',
      installationId: '123',
      repositoryId: '456',
      repository: 'octocat/test-repo',
      objectType: 'issue',
      objectId: '1001',
      number: 7,
      title: 'Fix the build',
      body: 'Details',
      actor: 'alice',
      sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
      currentUserRelation: 'assignee',
    })
    expect(result.occurredAt.toISOString()).toBe('2026-11-25T09:59:00.000Z')
  })

  it('normalizes an Issue comment and marks a current participant', () => {
    const result = normalizeGithubTask(task('issue_comment', 'created', {
      action: 'created',
      installation,
      repository,
      issue: { ...issue, assignee: null, assignees: [] },
      comment: {
        id: 2001,
        body: 'I can help',
        html_url: 'https://github.com/octocat/test-repo/issues/7#issuecomment-2001',
        user: { login: 'me' },
        created_at: '2026-11-25T09:55:00.000Z',
      },
      sender: { login: 'me' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      eventType: 'issue_comment',
      objectType: 'issue',
      objectId: '1001',
      number: 7,
      body: 'I can help',
      actor: 'me',
      sourceUrl: 'https://github.com/octocat/test-repo/issues/7#issuecomment-2001',
      currentUserRelation: 'participant',
    })
    expect(result.occurredAt.toISOString()).toBe('2026-11-25T09:55:00.000Z')
  })

  it('marks a requested PR reviewer', () => {
    const result = normalizeGithubTask(task('pull_request', 'review_requested', {
      action: 'review_requested',
      installation,
      repository,
      pull_request: pullRequest,
      sender: { login: 'alice' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      objectType: 'pull_request',
      objectId: '3001',
      number: 12,
      title: 'Add feature',
      actor: 'alice',
      currentUserRelation: 'reviewer',
    })
  })

  it('normalizes a submitted PR review', () => {
    const result = normalizeGithubTask(task('pull_request_review', 'submitted', {
      action: 'submitted',
      installation,
      repository,
      pull_request: pullRequest,
      review: {
        id: 4001,
        body: 'Looks good',
        html_url: 'https://github.com/octocat/test-repo/pull/12#pullrequestreview-4001',
        user: { login: 'me' },
        submitted_at: '2026-11-25T09:54:00.000Z',
      },
      sender: { login: 'me' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      eventType: 'pull_request_review',
      objectType: 'pull_request',
      objectId: '3001',
      body: 'Looks good',
      sourceUrl: 'https://github.com/octocat/test-repo/pull/12#pullrequestreview-4001',
      currentUserRelation: 'reviewer',
    })
  })

  it('normalizes a PR review comment', () => {
    const result = normalizeGithubTask(task('pull_request_review_comment', 'created', {
      action: 'created',
      installation,
      repository,
      pull_request: pullRequest,
      comment: {
        id: 5001,
        body: 'Please fix',
        html_url: 'https://github.com/octocat/test-repo/pull/12#discussion_r5001',
        user: { login: 'me' },
        created_at: '2026-11-25T09:53:00.000Z',
      },
      sender: { login: 'me' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      eventType: 'pull_request_review_comment',
      objectType: 'pull_request',
      body: 'Please fix',
      currentUserRelation: 'reviewer',
    })
  })

  it('normalizes a published Release', () => {
    const result = normalizeGithubTask(task('release', 'published', {
      action: 'published',
      installation,
      repository,
      release,
      sender: { login: 'me' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      objectType: 'release',
      objectId: '6001',
      number: null,
      title: 'Release 1.0.0',
      body: 'Release notes',
      sourceUrl: 'https://github.com/octocat/test-repo/releases/tag/v1.0.0',
      currentUserRelation: 'author',
    })
  })

  it('associates a Workflow Run with its PR when the PR id is present', () => {
    const result = normalizeGithubTask(task('workflow_run', 'completed', {
      action: 'completed',
      installation,
      repository,
      workflow_run: workflowRun,
      sender: { login: 'github-actions[bot]' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      objectType: 'pull_request',
      objectId: '3001',
      number: 12,
      title: 'CI',
      sourceUrl: 'https://github.com/octocat/test-repo/actions/runs/7001',
      currentUserRelation: 'none',
    })
    expect(result.body).toContain('completed')
    expect(result.body).toContain('failure')
  })

  it('keeps an unassociated Workflow Run as its own object', () => {
    const result = normalizeGithubTask(task('workflow_run', 'completed', {
      action: 'completed',
      installation,
      repository,
      workflow_run: { ...workflowRun, pull_requests: [] },
      sender: { login: 'github-actions[bot]' },
    }), currentUser) as NormalizedGithubEvent

    expect(result).toMatchObject({
      objectType: 'workflow_run',
      objectId: '7001',
      number: null,
    })
  })

  it('returns installation lifecycle events as control events only', () => {
    const result = normalizeGithubTask(task('installation', 'deleted', {
      action: 'deleted',
      installation: { id: 123, account: { login: 'octocat', id: 42 } },
    }, { repositoryId: null }), currentUser)

    expect(result).toEqual({
      kind: 'control',
      controlType: 'installation',
      action: 'deleted',
      installationId: '123',
      accountLogin: 'octocat',
      accountId: '42',
    })
    expect(result).not.toHaveProperty('objectType')
  })

  it('returns repository selection changes as control events only', () => {
    const result = normalizeGithubTask(task('installation_repositories', 'added', {
      action: 'added',
      installation: { id: 123 },
      repositories_added: [{ id: 456, full_name: 'octocat/test-repo' }],
    }, { repositoryId: null }), currentUser)

    expect(result).toEqual({
      kind: 'control',
      controlType: 'installation_repositories',
      action: 'added',
      installationId: '123',
      repositoryIds: ['456'],
    })
  })

  it('rejects unknown events and unknown actions', () => {
    expectCode(() => normalizeGithubTask(task('push', 'created', {}), currentUser), 'UNSUPPORTED_EVENT')
    expectCode(() => normalizeGithubTask(task('issues', 'exploded', {
      action: 'exploded', installation, repository, issue, sender: { login: 'alice' },
    }), currentUser), 'UNSUPPORTED_ACTION')
  })

  it('rejects missing stable ids', () => {
    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned',
      installation,
      repository,
      issue: { ...issue, id: undefined },
      sender: { login: 'alice' },
    }), currentUser), 'MISSING_STABLE_ID')
  })

  it('rejects non-HTTPS and out-of-host source URLs', () => {
    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned',
      installation,
      repository,
      issue: { ...issue, html_url: 'http://github.com/octocat/test-repo/issues/7' },
      sender: { login: 'alice' },
    }), currentUser), 'INVALID_SOURCE_URL')

    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned',
      installation,
      repository,
      issue: { ...issue, html_url: 'https://evil.example/octocat/test-repo/issues/7' },
      sender: { login: 'alice' },
    }), currentUser), 'INVALID_SOURCE_URL')
  })

  it('rejects fields above configured limits', () => {
    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    }), currentUser, { maxBodyChars: 3 }), 'FIELD_TOO_LONG')
  })

  it('rejects mismatched action, installation, and repository ids', () => {
    expectCode(() => normalizeGithubTask(task('issues', 'opened', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    }), currentUser), 'ACTION_MISMATCH')

    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    }, { installationId: '999' }), currentUser), 'INSTALLATION_MISMATCH')

    expectCode(() => normalizeGithubTask(task('issues', 'assigned', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    }, { repositoryId: '999' }), currentUser), 'REPOSITORY_MISMATCH')
  })
})
