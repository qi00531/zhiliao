import type { FastifyInstance } from 'fastify'

export interface AnalysisRouteDependencies {
  getSnapshotAnalysis(snapshotId: string): Promise<unknown | null>
  requeueSnapshot(snapshotId: string): Promise<boolean>
}

export async function registerAnalysisRoutes(app: FastifyInstance, analysis: AnalysisRouteDependencies) {
  app.get<{ Params: { snapshotId: string } }>('/api/analysis/:snapshotId', async (request, reply) => {
    const result = await analysis.getSnapshotAnalysis(request.params.snapshotId)
    if (!result) return reply.status(404).send({ error: { code: 'SNAPSHOT_NOT_FOUND', message: '内容不存在' } })
    return result
  })

  app.post<{ Params: { snapshotId: string } }>('/api/analysis/:snapshotId/retry', async (request, reply) => {
    const found = await analysis.requeueSnapshot(request.params.snapshotId)
    if (!found) return reply.status(404).send({ error: { code: 'SNAPSHOT_NOT_FOUND', message: '内容不存在或暂不支持分析' } })
    return reply.status(202).send({ accepted: true })
  })
}
