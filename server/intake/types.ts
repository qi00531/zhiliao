export type IntakeKind = 'text' | 'feed' | 'webpage' | 'file'
export type IntakeStatus = 'connected' | 'saved' | 'authorization_required' | 'temporarily_unavailable' | 'possibly_incomplete'

export interface IntakeResult {
  id: string
  kind: IntakeKind
  status: IntakeStatus
  title: string
  message: string
  sourceId?: string
  analysisStatus?: 'pending' | 'waiting_for_parser'
}

export type IntakeErrorCode =
  | 'EMPTY_INPUT'
  | 'INVALID_URL'
  | 'UNSUPPORTED_FILE'
  | 'FILE_TOO_LARGE'
  | 'ACCESS_RESTRICTED'
  | 'FETCH_TIMEOUT'
  | 'UPSTREAM_REJECTED'
  | 'UNSUPPORTED_CONTENT'
  | 'DOCUMENT_HAS_NO_TEXT'
  | 'DOCUMENT_PARSE_FAILED'

export class IntakeError extends Error {
  constructor(
    public readonly code: IntakeErrorCode,
    message: string,
    public readonly statusCode: 400 | 413 | 422 | 424 | 503,
  ) {
    super(message)
    this.name = 'IntakeError'
  }
}
