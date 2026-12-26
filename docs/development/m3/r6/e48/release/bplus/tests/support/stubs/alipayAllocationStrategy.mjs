// 测试替身：本包未随附 allocation/alipayAllocationStrategy.ts。
// 只提供历史投影读取的阶段权重表；不参与任何放行或封印判断。
export const ALIPAY_CONSERVATIVE_TRANSITION_POLICY = {
  stages: [
    { stageId: 'S1_TEST_STAGE', weights: { core: 0.5, volatility: 0.5 } },
    { stageId: 'S2_TEST_TERMINAL', weights: { core: 0.6, volatility: 0.4 } },
  ],
}
