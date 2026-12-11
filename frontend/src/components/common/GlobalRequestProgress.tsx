import axios from 'axios'
import { useEffect, useRef, useState } from 'react'

/**
 * The global request bar.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4.
 *
 * The bar is indeterminate. It never shows a simulated percentage and it never runs a
 * timer that pretends to know how much of the work is done: the backend does not report a
 * total, so the bar only states that a request is running.
 */

const visibleRequest = (config: { method?: string; url?: string }) => {
  const method = String(config.method || 'get').toLowerCase()
  const url = String(config.url || '')
  return method !== 'get' || /(refresh|backfill|scan|analysis|run)/i.test(url)
}

export default function GlobalRequestProgress() {
  const active = useRef(0)
  const [running, setRunning] = useState(false)

  useEffect(() => {
    const begin = () => {
      active.current += 1
      setRunning(true)
    }
    const end = () => {
      active.current = Math.max(0, active.current - 1)
      if (active.current === 0) setRunning(false)
    }
    const requestId = axios.interceptors.request.use((config) => {
      if (visibleRequest(config)) {
        begin()
        ;(config as typeof config & { __famsProgress?: boolean }).__famsProgress = true
      }
      return config
    })
    const responseId = axios.interceptors.response.use(
      (response) => {
        if ((response.config as typeof response.config & { __famsProgress?: boolean }).__famsProgress) end()
        return response
      },
      (error) => {
        if ((error?.config as { __famsProgress?: boolean } | undefined)?.__famsProgress) end()
        return Promise.reject(error)
      },
    )
    return () => {
      axios.interceptors.request.eject(requestId)
      axios.interceptors.response.eject(responseId)
    }
  }, [])

  if (!running) return null
  return (
    <div
      className="fixed inset-x-0 top-0 z-[1200] h-1 overflow-hidden bg-blue-100"
      aria-label="页面请求进行中"
      role="progressbar"
      aria-valuetext="请求进行中"
      data-testid="global-request-progress"
    >
      <div className="fams-indeterminate-progress h-full w-1/3 bg-blue-600" />
    </div>
  )
}
