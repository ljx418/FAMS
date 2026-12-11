import React, { useMemo, useState } from 'react'
import { Alert, Button, Card, Collapse, Segmented, Space, Tag } from 'antd'
import { ReadOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { Link, useSearchParams } from 'react-router-dom'
import { navigationTarget, readWorkspaceContext } from '../navigation/strategyContext'
import {
  USER_GUIDE_HEADLINE,
  USER_GUIDE_JOURNEYS,
  USER_GUIDE_LEAD,
  USER_GUIDE_RISK_LABEL,
  USER_GUIDE_SAFETY,
  USER_GUIDE_TIER_LABEL,
  type UserGuideJourney,
  type UserGuideTier,
} from '../content/userGuideContent'

/**
 * The in-app user guide.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4.1 (使用说明).
 *
 * The guide content is the original guide content; the interactive version with the
 * learning progress stays available at the original static URL `/fams-user-guide.html`.
 * The guide is never a daily gate: it can be opened at any time and it does not block the
 * rest of the application.
 */

type TierFilter = 'all' | UserGuideTier

const TIER_ORDER: UserGuideTier[] = ['essential', 'daily', 'advanced']

function JourneyCard({ journey, target }: { journey: UserGuideJourney; target: string }) {
  return (
    <Card
      className="fams-card"
      style={{ marginBottom: 12 }}
      data-testid="user-guide-journey"
      data-journey-id={journey.id}
      data-tier={journey.tier}
      title={(
        <Space size={8} wrap>
          <span className="fams-card-title">{journey.number} {journey.title}</span>
        </Space>
      )}
      extra={(
        <Space size={6} wrap>
          <Tag color="blue">{USER_GUIDE_TIER_LABEL[journey.tier]}</Tag>
          <Tag color={journey.risk === 'readonly' ? 'default' : 'orange'}>
            {USER_GUIDE_RISK_LABEL[journey.risk] ?? journey.risk}
          </Tag>
        </Space>
      )}
    >
      <p className="fams-body-text" style={{ marginTop: 0 }}>{journey.purpose}</p>
      <div className="fams-caption" style={{ marginBottom: 8 }}>涉及路由：{journey.route}</div>
      <Collapse
        ghost
        size="small"
        items={[
          {
            key: 'steps',
            label: '你只需要这样做',
            children: (
              <ol style={{ margin: 0, paddingLeft: 18 }}>
                {journey.steps.map((step) => <li key={step} className="fams-body-text">{step}</li>)}
              </ol>
            ),
          },
          {
            key: 'expected',
            label: '看到这些才算正常',
            children: (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {journey.expected.map((item) => <li key={item} className="fams-body-text">{item}</li>)}
              </ul>
            ),
          },
          {
            key: 'problems',
            label: '出现问题时',
            children: (
              <div>
                <p className="fams-body-text" style={{ marginTop: 0 }}>{journey.problems}</p>
                <p className="fams-caption" style={{ marginBottom: 0 }}>{journey.screenshot}</p>
              </div>
            ),
          },
        ]}
      />
      <div style={{ marginTop: 10 }}>
        <Link to={target}>
          <Button type="primary" size="small" data-testid="user-guide-open" data-open-url={journey.openUrl}>
            打开页面
          </Button>
        </Link>
      </div>
    </Card>
  )
}

const UserGuide: React.FC = () => {
  const [filter, setFilter] = useState<TierFilter>('essential')
  const [searchParams] = useSearchParams()
  const context = useMemo(() => readWorkspaceContext(searchParams.toString()), [searchParams])

  const journeys = useMemo(() => {
    if (filter === 'all') return USER_GUIDE_JOURNEYS
    return USER_GUIDE_JOURNEYS.filter((item) => item.tier === filter)
  }, [filter])

  return (
    <div className="fams-page" data-testid="user-guide-page">
      <header style={{ marginBottom: 16 }}>
        <div className="fams-eyebrow"><ReadOutlined /> 使用说明</div>
        <h1 className="fams-page-title" style={{ margin: '10px 0 6px' }}>使用说明</h1>
        <p className="fams-body-text" style={{ margin: '0 0 4px' }}>{USER_GUIDE_HEADLINE}</p>
        <p className="fams-body-text" style={{ margin: 0 }}>{USER_GUIDE_LEAD}</p>
      </header>

      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        style={{ marginBottom: 16 }}
        message="先记住三件事"
        description={(
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {USER_GUIDE_SAFETY.map((item) => <li key={item}>{item}</li>)}
          </ul>
        )}
        data-testid="user-guide-safety"
      />

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <Segmented
          size="small"
          value={filter}
          onChange={(value) => setFilter(value as TierFilter)}
          options={[
            { label: '明天必学', value: 'essential' },
            { label: '每天用得到', value: 'daily' },
            { label: '需要时再看', value: 'advanced' },
            { label: '全部', value: 'all' },
          ]}
        />
        <a href="/fams-user-guide.html" target="_blank" rel="noopener noreferrer" data-testid="user-guide-legacy-link">
          打开带学习进度的完整指南
        </a>
        <span className="fams-caption">共 {USER_GUIDE_JOURNEYS.length} 条路径；指南不作为每日的必经步骤。</span>
      </div>

      <div>
        {journeys.length > 0
          ? journeys.map((journey) => (
            <JourneyCard key={journey.id} journey={journey} target={navigationTarget(journey.openUrl, context)} />
          ))
          : <div className="fams-caption">该分组当前没有路径。</div>}
      </div>

      <div className="fams-caption" style={{ marginTop: 8 }}>
        分组顺序：{TIER_ORDER.map((tier) => USER_GUIDE_TIER_LABEL[tier]).join(' → ')}。
      </div>
    </div>
  )
}

export default UserGuide
