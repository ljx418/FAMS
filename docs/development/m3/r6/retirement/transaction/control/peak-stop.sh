#!/bin/sh
p=$(sed -n 's/^0:://p' /proc/self/cgroup)
v=$(cat "/sys/fs/cgroup$p/memory.peak" 2>/dev/null || echo NA)
echo "C_UNIT_MEMORY_PEAK_BYTES=$v"
