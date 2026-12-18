#!/bin/sh
# 第 47 批 D 闭环 47f · 单元内存峰值上报（ExecStopPost）
p=$(sed -n 's/^0:://p' /proc/self/cgroup)
v=$(cat "/sys/fs/cgroup$p/memory.peak" 2>/dev/null || echo NA)
echo "C_UNIT_MEMORY_PEAK_BYTES=$v"
