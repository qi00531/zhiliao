import { useCallback, useState } from 'react'
import { knowledgeApi } from './api'
import type { ChatKnowledgeSuggestion, KnowledgeTopicDetail, KnowledgeTopicSummary } from './types'

export function useKnowledge() {
  const [topics, setTopics] = useState<KnowledgeTopicSummary[]>([])
  const [chatSuggestions, setChatSuggestions] = useState<ChatKnowledgeSuggestion[]>([])
  const [selected, setSelected] = useState<KnowledgeTopicDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [nextTopics, nextSuggestions] = await Promise.all([knowledgeApi.listTopics(), knowledgeApi.listChatSuggestions().catch(() => [])])
      setTopics(nextTopics); setChatSuggestions(nextSuggestions); setError('')
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : '暂时无法读取知识库') }
    finally { setLoading(false) }
  }, [])

  const select = useCallback(async (id: string | null) => {
    if (!id) { setSelected(null); return }
    setLoading(true)
    try { setSelected(await knowledgeApi.getTopic(id)); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : '暂时无法读取知识') }
    finally { setLoading(false) }
  }, [])

  const confirm = useCallback(async (snapshotId: string, topicId?: string) => {
    const topic = await knowledgeApi.confirm(snapshotId, topicId)
    setTopics((current) => [topic, ...current.filter((item) => item.id !== topic.id)])
    setChatSuggestions((current) => current.filter((item) => item.snapshotId !== snapshotId))
    return topic
  }, [])

  const linkTopics = useCallback(async (id: string, relatedId: string) => {
    const topic = await knowledgeApi.linkTopics(id, relatedId)
    setSelected(topic)
  }, [])

  return { topics, chatSuggestions, selected, loading, error, load, select, confirm, linkTopics }
}
