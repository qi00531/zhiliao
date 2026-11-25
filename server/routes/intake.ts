import multipart from '@fastify/multipart'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { IntakeResult } from '../intake/types'
import { IntakeError } from '../intake/types'
import { ChatgptImportError } from '../chatgpt/parse-export'

const bodySchema = z.object({
  value: z.string().trim().min(1),
  initialMode: z.enum(['latest-20', 'from-now']).default('latest-20'),
})

export interface IntakeRouteDependencies {
  intakeText(value: string, initialMode: 'latest-20' | 'from-now'): Promise<IntakeResult>
  intakeFile(file: { name: string; mimeType: string; bytes: Buffer }): Promise<IntakeResult>
  importChatgpt?(file: { name: string; bytes: Buffer }): Promise<unknown>
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof IntakeError) {
    return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } })
  }
  throw error
}

export function registerIntakeRoutes(app: FastifyInstance, service: IntakeRouteDependencies, maxFileBytes = 10 * 1024 * 1024) {
  app.register(multipart, { limits: { files: 1, fileSize: maxFileBytes } })

  app.post('/api/intake', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST', message: '请输入网址或文字' } })
    try {
      return reply.status(201).send(await service.intakeText(parsed.data.value, parsed.data.initialMode))
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.post('/api/intake/file', async (request, reply) => {
    try {
      const file = await request.file()
      if (!file) return reply.status(400).send({ error: { code: 'INVALID_REQUEST', message: '请选择文件' } })
      const bytes = await file.toBuffer()
      return reply.status(201).send(await service.intakeFile({ name: file.filename, mimeType: file.mimetype, bytes }))
    } catch (error) {
      if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
        return reply.status(413).send({ error: { code: 'FILE_TOO_LARGE', message: '文件不能超过 10 MB' } })
      }
      return sendError(reply, error)
    }
  })

  if (service.importChatgpt) app.post('/api/intake/chatgpt', async (request, reply) => {
    try {
      const file = await request.file({ limits: { files: 1, fileSize: 100 * 1024 * 1024 } })
      if (!file) return reply.status(400).send({ error: { code: 'INVALID_REQUEST', message: '请选择 ChatGPT 导出文件' } })
      return reply.status(201).send(await service.importChatgpt!({ name: file.filename, bytes: await file.toBuffer() }))
    } catch (error) {
      if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
        return reply.status(413).send({ error: { code: 'CHAT_EXPORT_TOO_LARGE', message: '导出文件不能超过 100 MB' } })
      }
      if (error instanceof ChatgptImportError) {
        return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } })
      }
      throw error
    }
  })
}
