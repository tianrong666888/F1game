#!/usr/bin/env bash
# 全赛程回归：10 条赛道各跑一场正赛（AI 策略 + 进站 + 完赛 + 罚时）
cd "D:/workbuddy_space/儿子作业"
OUT="f1_race_build/sim_race_out.txt"
: > "$OUT"
for t in shanghai sakhir monza spa silverstone catalunya montreal saopaulo yasmarina austin; do
  echo "===== $t =====" >> "$OUT"
  node f1_race_build/sim_race.mjs $t 14 >> "$OUT" 2>&1
done
echo "DONE" >> "$OUT"
