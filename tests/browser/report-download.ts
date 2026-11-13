import { useCallback, useLayoutEffect, useRef } from 'react'

export function useReportDownload(resetKey?: unknown) {
  const url = useRef<string | null>(null)
  const clearDownload = useCallback(() => {
    if (url.current !== null) {
      URL.revokeObjectURL(url.current)
      url.current = null
    }
  }, [])
  useLayoutEffect(() => clearDownload, [clearDownload, resetKey])

  const downloadReport = (json: string, filename: string) => {
    clearDownload()
    let phase = '创建下载地址'
    try {
      url.current = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      phase = '触发下载'
      const link = document.createElement('a')
      link.href = url.current
      link.download = filename
      link.hidden = true
      document.body.append(link)
      try {
        link.click()
      } finally {
        link.remove()
      }
    } catch (error) {
      clearDownload()
      return `${phase}失败：${String(error)}`
    }
  }
  return { clearDownload, downloadReport }
}
