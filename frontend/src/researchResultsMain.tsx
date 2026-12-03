/**
 * LEADER-RESULTS-UI-20261115 — the standalone entry of the sealed results page.
 *
 * This entry mounts ONE page and nothing else. It deliberately does not import the normal
 * application shell: no `App`, no `AppLayout`, no business `API_BASE`, no readiness modal, no
 * chat, no service control and no polling. The page therefore never touches the business
 * service on port 4000 and never opens a websocket.
 *
 * The read-only research API is reached through a relative path, so the same origin that
 * serves this document also serves the sealed read model.
 */

import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'

import EquityGridResearchResults from './pages/EquityGridResearchResults'
import './index.css'
import './components/research-results/researchResults.css'

const container = document.getElementById('root')
if (container === null) {
  throw new Error('研究结果页缺少挂载节点')
}

createRoot(container).render(
  <ConfigProvider
    locale={zhCN}
    theme={{
      token: {
        colorPrimary: '#1d4ed8',
        colorSuccess: '#047857',
        colorWarning: '#a16207',
        colorError: '#b91c1c',
        colorInfo: '#0369a1',
        colorText: '#0f172a',
        colorTextSecondary: '#334155',
        colorTextTertiary: '#475569',
        colorTextQuaternary: '#64748b',
        colorBgLayout: '#f4f7fb',
        colorBgContainer: '#ffffff',
        colorBgElevated: '#ffffff',
        colorBorder: '#dbe3ef',
        colorBorderSecondary: '#e7edf5',
        colorFillAlter: '#f8fafc',
        colorFillSecondary: '#eef3f8',
        borderRadius: 8,
        controlHeight: 40,
        fontSize: 15,
      },
      components: {
        Button: {
          primaryShadow: 'none',
          defaultBorderColor: '#94a3b8',
          defaultColor: '#1e293b',
        },
        Table: {
          headerColor: '#1e293b',
          headerBg: '#f1f5f9',
          rowHoverBg: '#eff6ff',
        },
        Tabs: {
          horizontalItemGutter: 24,
        },
      },
    }}
  >
    <AntApp>
      <EquityGridResearchResults />
    </AntApp>
  </ConfigProvider>,
)
