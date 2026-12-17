#!/bin/sh
# 包 B · 单元停止时读取自身 cgroup 的 memory.peak（单调、随 cgroup 存在），写入 journal
p=$(sed -n 's/^0:://p' /proc/self/cgroup)
v=$(cat "/sys/fs/cgroup$p/memory.peak" 2>/dev/null || echo NA)
echo "B_UNIT_MEMORY_PEAK_BYTES=$v"
