import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { getInstanceByDom } from 'echarts'
import ResearchHistoryWorkspace from '../C/frontend/src/pages/ResearchHistoryWorkspace'

Object.assign(window, { readChart: (element: HTMLElement) => getInstanceByDom(element)?.getOption() })
createRoot(document.getElementById('root')!).render(
  <BrowserRouter><ResearchHistoryWorkspace /></BrowserRouter>
)
