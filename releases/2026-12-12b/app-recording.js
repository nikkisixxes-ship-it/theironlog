// ==================== RECORDED UNITS: VALUES THAT WOULD FILL A WORKOUT ====================
// PR-E1RM-SPEC-R4 §11–§12. A workout that records its unit is filled only from
// a Training Max / 1RM / Working Load saved in that same unit. A value saved
// without a unit is in pounds (C1): no question is asked and nothing is
// written. A value in another unit leaves those weights for the lifter
// (converting between units isn't part of this release).
const REC_STORE_OF = { percentTM: ['trainingMaxes', 'Training Max'], percent1RM: ['oneRepMaxes', '1RM'], workingLoad: ['workingLoads', 'Working Load'] };
function recordCheckActiveFills(active) {
  if (!STAGE4B_RECORDING || !currentWorkout || workoutUnitState(currentWorkout) !== 'recorded' || !active) return;
  const other = new Set();
  currentWorkout.exercises.forEach(ex => (ex.sets || []).forEach(s => {
    const map = REC_STORE_OF[s.autoType]; if (!map || !s.autoFilled || s.completed) return;
    const stored = active[map[0]] && active[map[0]][ex.exerciseId]; if (!stored) return;
    if (!workoutAcceptsValueUnit(currentWorkout, stored.unit)) { s.weight = ''; other.add(map[1] + ' for ' + ((getExercise(ex.exerciseId) || {}).name || 'an exercise')); }
  }));
  if (other.size) setTimeout(() => showToast('Left blank: ' + [...other].join(', ') + (other.size === 1 ? ' is' : ' are') + ' saved in another unit than this workout (' + workoutUnitLabel(currentWorkout) + '). Converting comes in a later update; enter those weights by hand.', 'error'), 400);
}
