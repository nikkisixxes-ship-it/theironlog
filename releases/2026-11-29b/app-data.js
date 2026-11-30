// ==================== EXERCISE DATA ====================

// Category display abbreviations (UI only — Firestore values stay as full names)
const CATEGORY_ABBREV = {
  'Quadriceps': 'QUAD',
  'Hamstrings': 'HAM',
  'Glutes':     'GLUTE',
  'Calves':     'CALF',
  'Back':       'BACK',
  'Chest':      'CHEST',
  'Shoulders':  'DELT',
  'Biceps':     'BICEP',
  'Triceps':    'TRICEP',
  'Forearms':   'FOREARM',
  'Core':       'CORE',
};

// Ordered list for chip display (Cardio/Full Body/Other excluded from Library)
const LIBRARY_CATEGORIES = [
  'Quadriceps','Hamstrings','Glutes','Calves',
  'Back','Chest',
  'Shoulders',
  'Biceps','Triceps','Forearms',
  'Core'
];

// Category tier order for badge rendering (multi-category sorting)
const CATEGORY_TIER_ORDER = [
  'Quadriceps','Hamstrings','Glutes','Calves',
  'Back','Chest',
  'Shoulders',
  'Biceps','Triceps','Forearms',
  'Core'
];

// Body parts list used elsewhere in app (preserved for backward compatibility)
const BODY_PARTS = ['All','Quadriceps','Hamstrings','Calves','Glutes','Back','Chest','Shoulders','Biceps','Triceps','Forearms','Core','Cardio','Full Body','Other'];

const EXRX_LINKS = {
  'e1':  'https://exrx.net/WeightExercises/Quadriceps/BBSquat',
  'e2':  'https://exrx.net/WeightExercises/Quadriceps/BBFrontSquat',
  'e3':  'https://exrx.net/WeightExercises/Quadriceps/LVLegPress',
  'e4':  'https://exrx.net/WeightExercises/Quadriceps/BBHackSquat',
  'e5':  'https://exrx.net/WeightExercises/Quadriceps/LVLegExtension',
  'e6':  'https://exrx.net/WeightExercises/Quadriceps/DBSingleLegSplit',
  'e7':  'https://exrx.net/WeightExercises/Quadriceps/DBLunge',
  'e8':  'https://exrx.net/WeightExercises/Quadriceps/BWIliacusFlex',
  'e10': 'https://exrx.net/WeightExercises/Hamstrings/BBRomanianDeadlift',
  'e11': 'https://exrx.net/WeightExercises/Hamstrings/LVLegCurl',
  'e12': 'https://exrx.net/WeightExercises/Hamstrings/LVSeatedLegCurl',
  'e13': 'https://exrx.net/WeightExercises/Hamstrings/BWNordicHamstringCurl',
  'e14': 'https://exrx.net/WeightExercises/Hamstrings/BBStiffLegDeadlift',
  'e15': 'https://exrx.net/WeightExercises/Hamstrings/BBGoodMorning',
  'e20': 'https://exrx.net/WeightExercises/Gastrocnemius/LVStandingCalfRaise',
  'e21': 'https://exrx.net/WeightExercises/Soleus/LVSeatedCalfRaise',
  'e22': 'https://exrx.net/WeightExercises/Gastrocnemius/LVDonkeyCalfRaise',
  'e23': 'https://exrx.net/WeightExercises/Gastrocnemius/BWOneFootCalfRaise',
  'e30': 'https://exrx.net/WeightExercises/Gluteus/BBHipThrust',
  'e31': 'https://exrx.net/WeightExercises/Gluteus/BWGluteaBridge',
  'e32': 'https://exrx.net/WeightExercises/Gluteus/CBHipExtension',
  'e40': 'https://exrx.net/WeightExercises/ErectorSpinae/BBDeadlift',
  'e41': 'https://exrx.net/WeightExercises/BackGeneral/BBBentOverRow',
  'e42': 'https://exrx.net/WeightExercises/BackGeneral/DBBentOverRow',
  'e43': 'https://exrx.net/WeightExercises/LatissimusDorsi/BWPullUp',
  'e44': 'https://exrx.net/WeightExercises/LatissimusDorsi/BWChinUp',
  'e45': 'https://exrx.net/WeightExercises/LatissimusDorsi/CBFrontPullDown',
  'e46': 'https://exrx.net/WeightExercises/BackGeneral/CBSeatedRow',
  'e47': 'https://exrx.net/WeightExercises/BackGeneral/LVTBarRow',
  'e48': 'https://exrx.net/WeightExercises/DeltoidPosterior/CBFacePull',
  'e49': 'https://exrx.net/WeightExercises/TrapeziusMiddle/BBShrug',
  'e50': 'https://exrx.net/WeightExercises/PectoralSternal/BBBenchPress',
  'e51': 'https://exrx.net/WeightExercises/PectoralClavicular/BBInclineBenchPress',
  'e52': 'https://exrx.net/WeightExercises/PectoralSternal/BBDeclineBenchPress',
  'e53': 'https://exrx.net/WeightExercises/PectoralSternal/DBBenchPress',
  'e54': 'https://exrx.net/WeightExercises/PectoralClavicular/DBInclineBenchPress',
  'e55': 'https://exrx.net/WeightExercises/PectoralSternal/CBCrossover',
  'e56': 'https://exrx.net/WeightExercises/PectoralSternal/DBFly',
  'e57': 'https://exrx.net/WeightExercises/PectoralSternal/BWDip',
  'e58': 'https://exrx.net/WeightExercises/PectoralSternal/BWPushUp',
  'e60': 'https://exrx.net/WeightExercises/DeltoidAnterior/BBMilitaryPress',
  'e61': 'https://exrx.net/WeightExercises/DeltoidAnterior/DBSeatedPress',
  'e62': 'https://exrx.net/WeightExercises/DeltoidLateral/DBLateralRaise',
  'e63': 'https://exrx.net/WeightExercises/DeltoidAnterior/DBFrontRaise',
  'e64': 'https://exrx.net/WeightExercises/DeltoidPosterior/DBBentLateralRaise',
  'e65': 'https://exrx.net/WeightExercises/DeltoidAnterior/DBArnoldPress',
  'e66': 'https://exrx.net/WeightExercises/DeltoidLateral/CBLateralRaise',
  'e70': 'https://exrx.net/WeightExercises/Biceps/BBCurl',
  'e71': 'https://exrx.net/WeightExercises/Biceps/DBCurl',
  'e72': 'https://exrx.net/WeightExercises/Brachioradialis/DBHammerCurl',
  'e73': 'https://exrx.net/WeightExercises/Biceps/BBPreacherCurl',
  'e74': 'https://exrx.net/WeightExercises/Biceps/CBCurl',
  'e75': 'https://exrx.net/WeightExercises/Biceps/DBConcentrationCurl',
  'e76': 'https://exrx.net/WeightExercises/Biceps/DBInclineCurl',
  'e80': 'https://exrx.net/WeightExercises/Triceps/CBPushDown',
  'e81': 'https://exrx.net/WeightExercises/Triceps/BBLyingTriExtension',
  'e82': 'https://exrx.net/WeightExercises/Triceps/BBCloseGripBenchPress',
  'e83': 'https://exrx.net/WeightExercises/Triceps/DBTriExtension',
  'e84': 'https://exrx.net/WeightExercises/Triceps/DBKickback',
  'e85': 'https://exrx.net/WeightExercises/Triceps/BWDiamondPushUp',
  'e90': 'https://exrx.net/WeightExercises/WristFlexors/BBWristCurl',
  'e91': 'https://exrx.net/WeightExercises/WristExtensors/BBReverseWristCurl',
  'e92': 'https://exrx.net/WeightExercises/Forearm/DBFarmerWalk',
  'e100':'https://exrx.net/WeightExercises/Iliopsoas/BWPlank',
  'e101':'https://exrx.net/WeightExercises/RectusAbdominis/BWCrunch',
  'e102':'https://exrx.net/WeightExercises/RectusAbdominis/CBCrunch',
  'e103':'https://exrx.net/WeightExercises/Iliopsoas/BWHangingLegRaise',
  'e104':'https://exrx.net/WeightExercises/RectusAbdominis/BWAbWheelRollout',
  'e105':'https://exrx.net/WeightExercises/Obliques/BWRussianTwist',
  'e110':'https://exrx.net/Aerobic/Activities/Treadmill',
  'e111':'https://exrx.net/Aerobic/Activities/StationaryBicycle',
  'e112':'https://exrx.net/Aerobic/Activities/Elliptical',
  'e113':'https://exrx.net/Aerobic/Activities/JumpRope',
};

// DEFAULT_EXERCISES now includes categories[] (array), movementStructure, executionStyle.
// 'bodypart' is retained for backward compatibility with existing workout history.
const DEFAULT_EXERCISES = [
  // QUADRICEPS
  {id:'e1', name:'Back Squat',          bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e2', name:'Front Squat',          bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e3', name:'Leg Press',            bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e4', name:'Hack Squat',           bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e5', name:'Leg Extension',        bodypart:'Quadriceps', categories:['Quadriceps'],                    movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e6', name:'Bulgarian Split Squat',bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  {id:'e7', name:'Walking Lunge',        bodypart:'Quadriceps', categories:['Quadriceps','Glutes'],           movementStructure:'Compound',  executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  {id:'e8', name:'Sissy Squat',          bodypart:'Quadriceps', categories:['Quadriceps'],                    movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  // HAMSTRINGS
  {id:'e10',name:'Romanian Deadlift',    bodypart:'Hamstrings', categories:['Hamstrings','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e11',name:'Leg Curl (Lying)',     bodypart:'Hamstrings', categories:['Hamstrings'],                    movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e12',name:'Leg Curl (Seated)',    bodypart:'Hamstrings', categories:['Hamstrings'],                    movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e13',name:'Nordic Hamstring Curl',bodypart:'Hamstrings', categories:['Hamstrings'],                    movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e14',name:'Stiff-Leg Deadlift',   bodypart:'Hamstrings', categories:['Hamstrings','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e15',name:'Good Morning',         bodypart:'Hamstrings', categories:['Hamstrings','Glutes'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  // CALVES
  {id:'e20',name:'Standing Calf Raise',  bodypart:'Calves',     categories:['Calves'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e21',name:'Seated Calf Raise',    bodypart:'Calves',     categories:['Calves'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e22',name:'Donkey Calf Raise',    bodypart:'Calves',     categories:['Calves'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e23',name:'Single-Leg Calf Raise',bodypart:'Calves',     categories:['Calves'],                        movementStructure:'Isolation', executionStyle:'Unilateral',  tracking:'bodyweight_reps',custom:false},
  // GLUTES
  {id:'e30',name:'Hip Thrust',           bodypart:'Glutes',     categories:['Glutes','Hamstrings'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e31',name:'Glute Bridge',         bodypart:'Glutes',     categories:['Glutes','Hamstrings'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e32',name:'Cable Kickback',       bodypart:'Glutes',     categories:['Glutes'],                        movementStructure:'Isolation', executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  // BACK
  {id:'e40',name:'Deadlift',             bodypart:'Back',       categories:['Back','Hamstrings','Glutes'],    movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e41',name:'Barbell Row',          bodypart:'Back',       categories:['Back'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e42',name:'Dumbbell Row',         bodypart:'Back',       categories:['Back'],                          movementStructure:'Compound',  executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  {id:'e43',name:'Pull-Up',              bodypart:'Back',       categories:['Back','Biceps'],                 movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e44',name:'Chin-Up',              bodypart:'Back',       categories:['Back','Biceps'],                 movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e45',name:'Lat Pulldown',         bodypart:'Back',       categories:['Back'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e46',name:'Seated Cable Row',     bodypart:'Back',       categories:['Back'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e47',name:'T-Bar Row',            bodypart:'Back',       categories:['Back'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e48',name:'Face Pull',            bodypart:'Back',       categories:['Back','Shoulders'],              movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e49',name:'Shrug',                bodypart:'Back',       categories:['Back'],                          movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  // CHEST
  {id:'e50',name:'Barbell Bench Press',  bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e51',name:'Incline Bench Press',  bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e52',name:'Decline Bench Press',  bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e53',name:'Dumbbell Bench Press', bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e54',name:'Incline Dumbbell Press',bodypart:'Chest',     categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e55',name:'Cable Fly',            bodypart:'Chest',      categories:['Chest'],                         movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e56',name:'Dumbbell Fly',         bodypart:'Chest',      categories:['Chest'],                         movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e57',name:'Dip',                  bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e58',name:'Push-Up',              bodypart:'Chest',      categories:['Chest','Triceps'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  // SHOULDERS
  {id:'e60',name:'Overhead Press (Barbell)',  bodypart:'Shoulders',categories:['Shoulders','Triceps'],        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e61',name:'Overhead Press (Dumbbell)', bodypart:'Shoulders',categories:['Shoulders','Triceps'],        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e62',name:'Lateral Raise',        bodypart:'Shoulders',  categories:['Shoulders'],                     movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e63',name:'Front Raise',          bodypart:'Shoulders',  categories:['Shoulders'],                     movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e64',name:'Rear Delt Fly',        bodypart:'Shoulders',  categories:['Shoulders'],                     movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e65',name:'Arnold Press',         bodypart:'Shoulders',  categories:['Shoulders','Triceps'],           movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e66',name:'Cable Lateral Raise',  bodypart:'Shoulders',  categories:['Shoulders'],                     movementStructure:'Isolation', executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  // BICEPS
  {id:'e70',name:'Barbell Curl',         bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e71',name:'Dumbbell Curl',        bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e72',name:'Hammer Curl',          bodypart:'Biceps',     categories:['Biceps','Forearms'],             movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e73',name:'Preacher Curl',        bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e74',name:'Cable Curl',           bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e75',name:'Concentration Curl',   bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  {id:'e76',name:'Incline Dumbbell Curl',bodypart:'Biceps',     categories:['Biceps'],                        movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  // TRICEPS
  {id:'e80',name:'Tricep Pushdown (Cable)',bodypart:'Triceps',  categories:['Triceps'],                       movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e81',name:'Skull Crusher',        bodypart:'Triceps',    categories:['Triceps'],                       movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e82',name:'Close Grip Bench Press',bodypart:'Triceps',   categories:['Triceps','Chest'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e83',name:'Overhead Tricep Extension',bodypart:'Triceps',categories:['Triceps'],                       movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e84',name:'Tricep Kickback',      bodypart:'Triceps',    categories:['Triceps'],                       movementStructure:'Isolation', executionStyle:'Unilateral',  tracking:'weight_reps',    custom:false},
  {id:'e85',name:'Diamond Push-Up',      bodypart:'Triceps',    categories:['Triceps','Chest'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  // FOREARMS
  {id:'e90',name:'Wrist Curl',           bodypart:'Forearms',   categories:['Forearms'],                      movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e91',name:'Reverse Wrist Curl',   bodypart:'Forearms',   categories:['Forearms'],                      movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e92',name:'Farmer Carry',         bodypart:'Forearms',   categories:['Forearms','Back'],               movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'weight_time',    custom:false},
  // CORE
  {id:'e100',name:'Plank',              bodypart:'Core',        categories:['Core'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'time',           custom:false},
  {id:'e101',name:'Crunch',             bodypart:'Core',        categories:['Core'],                          movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e102',name:'Cable Crunch',       bodypart:'Core',        categories:['Core'],                          movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'weight_reps',    custom:false},
  {id:'e103',name:'Hanging Leg Raise',  bodypart:'Core',        categories:['Core'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e104',name:'Ab Wheel Rollout',   bodypart:'Core',        categories:['Core'],                          movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  {id:'e105',name:'Russian Twist',      bodypart:'Core',        categories:['Core'],                          movementStructure:'Isolation', executionStyle:'Bilateral',   tracking:'bodyweight_reps',custom:false},
  // CARDIO (retained for workout history compatibility, hidden in Library)
  {id:'e110',name:'Treadmill',          bodypart:'Cardio',      categories:['Cardio'],                        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'time',           custom:false},
  {id:'e111',name:'Stationary Bike',    bodypart:'Cardio',      categories:['Cardio'],                        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'time',           custom:false},
  {id:'e112',name:'Elliptical',         bodypart:'Cardio',      categories:['Cardio'],                        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'time',           custom:false},
  {id:'e113',name:'Jump Rope',          bodypart:'Cardio',      categories:['Cardio'],                        movementStructure:'Compound',  executionStyle:'Bilateral',   tracking:'time',           custom:false},
];

// ==================== EXERCISE HELPERS ====================

function getAllExercises() { return [...DEFAULT_EXERCISES, ...appDb.customExercises]; }
function getExercise(id)   { return getAllExercises().find(e => e.id === id); }

function getLastUsed(id) {
  let last = 0;
  appDb.workouts.forEach(w => { if (w.exercises.some(e => e.exerciseId === id) && w.date > last) last = w.date; });
  return last || null;
}

// Returns the effective categories array for an exercise,
// merging user overrides (for system exercises) with defaults.
function getExCategories(ex) {
  if (!ex) return [];
  // Check user overrides for system exercises
  if (!ex.custom && appDb.exOverrides && appDb.exOverrides[ex.id]) {
    const ov = appDb.exOverrides[ex.id];
    if (ov.categories) return ov.categories;
  }
  // Use categories array if present, else fall back to single bodypart
  if (ex.categories && ex.categories.length) return ex.categories;
  return ex.bodypart ? [ex.bodypart] : [];
}

// Returns the effective movementStructure for an exercise as an array.
// Accepts legacy string values ('Compound' / 'Isolation') transparently.
function getExMovementStructure(ex) {
  if (!ex) return [];
  let raw = ex.movementStructure || [];
  if (!ex.custom && appDb.exOverrides && appDb.exOverrides[ex.id]) {
    const ov = appDb.exOverrides[ex.id];
    if (ov.movementStructure !== undefined) raw = ov.movementStructure;
  }
  // Normalise: string → single-item array, array passthrough, empty → []
  if (typeof raw === 'string') return raw ? [raw] : [];
  return Array.isArray(raw) ? raw : [];
}

// Returns the effective executionStyle for an exercise as an array.
// Accepts legacy string values ('Bilateral' / 'Unilateral') transparently.
function getExExecutionStyle(ex) {
  if (!ex) return [];
  let raw = ex.executionStyle || [];
  if (!ex.custom && appDb.exOverrides && appDb.exOverrides[ex.id]) {
    const ov = appDb.exOverrides[ex.id];
    if (ov.executionStyle !== undefined) raw = ov.executionStyle;
  }
  if (typeof raw === 'string') return raw ? [raw] : [];
  return Array.isArray(raw) ? raw : [];
}

// Sort categories by tier order for badge rendering
function sortCategories(cats) {
  return [...cats].sort((a, b) => {
    const ai = CATEGORY_TIER_ORDER.indexOf(a);
    const bi = CATEGORY_TIER_ORDER.indexOf(b);
    const av = ai === -1 ? 999 : ai;
    const bv = bi === -1 ? 999 : bi;
    return av - bv;
  });
}

// Render category badge(s) for an exercise — sorted by tier
function renderCategoryBadges(ex, styleClass) {
  const cats = sortCategories(getExCategories(ex));
  return cats
    .filter(c => CATEGORY_ABBREV[c])
    .map(c => `<span class="${styleClass || 'ex-cat-badge'}">${CATEGORY_ABBREV[c]}</span>`)
    .join('');
}

// ==================== E1RM ====================
// Estimates are calculated exactly by the shared statistics path (stats-exact.js,
// statsSetEvidence below): the selected formula, its existing limits, no
// rounding before comparing (PR-E1RM-SPEC-R4 §7.4).

function roundToIncrement(val, unit) {
  const inc = (unit || appDb.unit) === 'kg' ? 1.25 : 2.5;
  return Math.ceil(val / inc) * inc;
}

// ==================== RECORDED UNITS ====================
// A workout's unit state, from the workout ITSELF (never the preference):
//   'none'     -- no unit recorded (every workout before units were recorded);
//   'recorded' -- 'lb' or 'kg': its numbers are in THAT unit;
//   'invalid'  -- a unit field that is neither: its numbers' unit is unknown.
function workoutUnitState(w) {
  if (!w || w.unit === undefined || w.unit === null) return 'none';
  return (w.unit === 'lb' || w.unit === 'kg') ? 'recorded' : 'invalid';
}
function recordedWorkoutUnit(w) { return workoutUnitState(w) === 'recorded' ? w.unit : null; }
// The app spells the account unit 'lbs' / 'kg'; records spell it 'lb' / 'kg'.
function appUnitToRecorded(u) { return u === 'kg' ? 'kg' : (u === 'lbs' || u === 'lb') ? 'lb' : null; }
function recordedUnitToApp(u) { return u === 'kg' ? 'kg' : 'lbs'; }
// PR-E1RM-SPEC-R4 §2.2: how logged numbers are read. One read-only profile in
// code, never a stored setting. Records are never rewritten because of it.
const STATS_INTERPRETATION = Object.freeze({
  legacyUnit: 'lb',                        // C1: records and references with no stored unit are pounds
  weightMeans: 'totalExternalLoad',        // C2: one 25 lb dumbbell = 25; two = 50
  bodyweightWeightMeans: 'addedLoad',      // C3: bodyweight exercises record the added weight
  alternatingReps: 'perArm'                // C4: documented only; no calculation changes reps
});
// The unit a stored value (reference or record) is in: its own, else pounds (C1).
function statsValueUnit(u) { return (u === undefined || u === null || u === '') ? STATS_INTERPRETATION.legacyUnit : appUnitToRecorded(u); }
// The label for one workout's numbers, in the app's own spelling ("lbs"/"kg").
// No unit recorded -> pounds (C1).
function workoutUnitLabel(w) {
  const st = workoutUnitState(w);
  if (st === 'recorded') return recordedUnitToApp(w.unit);
  if (st === 'invalid') return 'unit?';
  return recordedUnitToApp(STATS_INTERPRETATION.legacyUnit);
}
// May a value whose unit is `valueUnit` ('lb'/'kg'/'lbs', or missing = pounds)
// be put into workout `w` as a number? Only in the same unit -- never
// converted, never guessed. A workout with no recorded unit is in pounds.
function workoutAcceptsValueUnit(w, valueUnit) {
  const st = workoutUnitState(w);
  if (st === 'invalid') return false;
  const wu = st === 'recorded' ? w.unit : STATS_INTERPRETATION.legacyUnit;
  return statsValueUnit(valueUnit) === wu;
}

// ==================== RECORDING UNITS AND IDS ====================
// Each new workout records its unit, and each row and set a stable id.
// Nothing about the loading convention is asked or recorded (PR-E1RM-SPEC-R4 §12).
const STAGE4B_RECORDING = true;
// 12 random letters/digits, unique within `used` (a Set), never reused.
function recordNewId(used) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (;;) {
    const b = new Uint8Array(12); (window.crypto || window.msCrypto).getRandomValues(b);
    let id = ''; for (let i = 0; i < 12; i++) id += A[b[i] % 62];
    if (!used.has(id)) { used.add(id); return id; }
  }
}
const recordIdOk = v => typeof v === 'string' && /^[A-Za-z0-9]{12}$/.test(v);
// Start recording a NEW workout: its unit (the logger's unit now) and the row
// and set ids. Never applied to a workout that has no unit already (an older
// workout keeps its format).
function recordBeginWorkout(w) {
  if (!STAGE4B_RECORDING || !w || 'unit' in w) return;
  w.unit = appUnitToRecorded(appDb.unit) || 'lb';
  recordEnsureIds(w);
}
// Give every row and set of a RECORDING workout its id. A copied id (a row or
// set copied from another) is replaced, so ids stay unique and are never reused.
function recordEnsureIds(w) {
  if (!STAGE4B_RECORDING || !w || workoutUnitState(w) !== 'recorded' || !Array.isArray(w.exercises)) return;
  const seenRows = new Set(), seenSets = new Set(), used = new Set();
  w.exercises.forEach(e => { if (recordIdOk(e.rowId)) used.add(e.rowId); (e.sets || []).forEach(s => { if (recordIdOk(s.setId)) used.add(s.setId); }); });
  w.exercises.forEach(e => {
    if (!recordIdOk(e.rowId) || seenRows.has(e.rowId)) e.rowId = recordNewId(used);
    seenRows.add(e.rowId);
    (e.sets || []).forEach(s => {
      if (!recordIdOk(s.setId) || seenSets.has(s.setId)) s.setId = recordNewId(used);
      seenSets.add(s.setId);
    });
  });
}

// ==================== UNIFIED STATISTICS (PR-E1RM-SPEC-R4 §3–§7) ====================
// ONE path for every figure, badge, chart point and suggestion. Exact
// arithmetic lives in stats-exact.js (IronStatsExact). Imported sets are not
// read here (§8.1: they keep today's behaviour until activation is approved).
const SX = () => IronStatsExact;
function statsFormula() { const f = appDb.e1rmFormula; return f === 'brzycki' || f === 'wathan' ? f : 'epley'; }
// Which load figures an exercise has: 'weighted' (Weight + Reps), 'bodyweight'
// (Bodyweight + Reps: added load), or null (time-based: none). An exercise
// that no longer exists is read as weighted, as before.
function statsLoadKind(exId) {
  const ex = typeof getExercise === 'function' ? getExercise(exId) : null;
  const t = ex ? ex.tracking : 'weight_reps';
  return t === 'bodyweight_reps' ? 'bodyweight' : (t === 'weight_reps' || !t) ? 'weighted' : null;
}
// The unit a workout's numbers are in: recorded, else pounds (C1); an invalid
// unit field is unknown, so its sets aren't load evidence.
function statsWorkoutUnit(w) { const st = workoutUnitState(w); return st === 'recorded' ? w.unit : st === 'none' ? STATS_INTERPRETATION.legacyUnit : null; }
// §7.2 step 1: the existing field check, unchanged (app-core.js).
function statsEligible(v) { return coercePositiveFiniteNumber(v); }
function statsRead(v) {
  try { return SX().read(v, statsEligible); }
  catch (e) { if (typeof console !== 'undefined') console.error(e); return null; }
}
// §5.1 chronological key: date, createdAt (else the date), id (plain string), row, set.
function statsCreatedNs(w, dateMs) {
  const c = w && w.createdAt;
  if (c && Number.isInteger(c.seconds) && Number.isInteger(c.nanoseconds)) return BigInt(c.seconds) * 1000000000n + BigInt(c.nanoseconds);
  if (c && typeof c.toMillis === 'function') { const m = c.toMillis(); if (Number.isFinite(m)) return BigInt(Math.round(m)) * 1000000n; }
  return BigInt(Math.round(dateMs)) * 1000000n;
}
function statsWorkoutKey(w) {
  const d = +w.date, date = Number.isFinite(d) ? d : 0;
  return { date, created: statsCreatedNs(w, date), id: String(w.id == null ? '' : w.id) };
}
function statsKeyCmp(a, b) {
  const x = a.key, y = b.key;
  if (x.date !== y.date) return x.date < y.date ? -1 : 1;
  if (x.created !== y.created) return x.created < y.created ? -1 : 1;
  if (x.id !== y.id) return x.id < y.id ? -1 : 1;
  if (a.rowIdx !== b.rowIdx) return a.rowIdx - b.rowIdx;
  return a.setIdx - b.setIdx;
}
// One set as load evidence (§3.2), or null.
function statsSetEvidence(w, row, rowIdx, s, setIdx, kind, formula) {
  if (!planRunSetHasRecordedPerformance(s)) return null;
  const unit = statsWorkoutUnit(w); if (!unit) return null;
  const wq = statsRead(s.weight), rq = statsRead(s.reps);
  if (!wq || !rq) return null;
  const X = SX(), g = X.toGrams(wq, unit);
  return { w, row, rowIdx, s, setIdx, unit, wq, rq, g, single: X.cmp(rq, X.ONE) === 0,
    e: kind === 'bodyweight' ? null : X.mul(g, X.factor(formula, rq)) };
}
function statsWorkoutEvidence(w, exId, kind, formula, out) {
  if (!w || !Array.isArray(w.exercises)) return;
  const key = statsWorkoutKey(w);
  w.exercises.forEach((row, ri) => {
    if (!row || row.exerciseId !== exId || !Array.isArray(row.sets)) return;
    row.sets.forEach((s, si) => { const ev = statsSetEvidence(w, row, ri, s, si, kind, formula); if (ev) { ev.key = key; out.push(ev); } });
  });
}
// Saved workouts' evidence, cached for one pass (cleared after the current
// task, and explicitly by statsInvalidate at every rendering entry point).
let statsCache = null;
function statsInvalidate() { statsCache = null; }
function statsSavedEvidence(exId) {
  const kind = statsLoadKind(exId); if (!kind) return [];
  const formula = statsFormula(), k = exId + '|' + formula;
  if (!statsCache) { const c = statsCache = new Map(); Promise.resolve().then(() => { if (statsCache === c) statsCache = null; }); }
  if (statsCache.has(k)) return statsCache.get(k);
  const out = []; (appDb.workouts || []).forEach(w => statsWorkoutEvidence(w, exId, kind, formula, out));
  out.sort(statsKeyCmp); statsCache.set(k, out); return out;
}
// The sorted evidence for one exercise. `open`: a workout (e.g. the one being
// logged) placed at its own date, replacing any saved copy with the same id.
function statsEvidence(exId, open) {
  const saved = statsSavedEvidence(exId);
  if (!open) return saved;
  const kind = statsLoadKind(exId); if (!kind) return [];
  const mine = []; statsWorkoutEvidence(open, exId, kind, statsFormula(), mine);
  return saved.filter(ev => ev.w.id !== open.id).concat(mine).sort(statsKeyCmp);
}
// §5.2: one walk per metric. The first qualifying observation is the
// baseline (no badge); a later one strictly greater than the running best
// earns the badge; a tie never does and never replaces the holder.
function statsWalk(list, valueOf, include) {
  const X = SX(); let best = null, holder = null; const badged = new Set();
  for (const ev of list) {
    if (include && !include(ev)) continue;
    const v = valueOf(ev); if (v === null) continue;
    if (best === null) { best = v; holder = ev; continue; }
    if (X.cmp(v, best) > 0) { best = v; holder = ev; badged.add(ev); }
  }
  return { best, holder, badged };
}
function statsAnalyse(list, exId) {
  const bw = statsLoadKind(exId) === 'bodyweight';
  return {
    pr: statsWalk(list, ev => ev.g),
    e1: bw ? { best: null, holder: null, badged: new Set() } : statsWalk(list, ev => ev.e),
    one: statsWalk(list, ev => ev.g, ev => ev.single)
  };
}
// Exact-rep best for n reps (§4).
function statsRepBest(list, n) { const X = SX(), nq = X.Q(BigInt(n)); return statsWalk(list, ev => ev.g, ev => X.cmp(ev.rq, nq) === 0); }
// §5.4 derived badges of one workout: Map set -> {pr, e1, one} (true flags only).
function statsBadgesForWorkout(w, isOpen) {
  const out = new Map(); if (!w || !Array.isArray(w.exercises)) return out;
  const ids = []; w.exercises.forEach(e => { if (e && ids.indexOf(e.exerciseId) === -1) ids.push(e.exerciseId); });
  ids.forEach(exId => {
    const list = isOpen ? statsEvidence(exId, w) : statsEvidence(exId);
    const a = statsAnalyse(list, exId);
    list.forEach(ev => {
      if (ev.w !== w) return;
      const b = { pr: a.pr.badged.has(ev), e1: a.e1.badged.has(ev), one: a.one.badged.has(ev) };
      if (b.pr || b.e1 || b.one) out.set(ev.s, Object.assign(b, { ev }));
    });
  });
  return out;
}
// The §4 figures of one exercise (saved workouts), each with the record that set it.
function statsFigures(exId) {
  const list = statsEvidence(exId), a = statsAnalyse(list, exId);
  return { kind: statsLoadKind(exId), count: list.length, heaviest: a.pr.holder, one: a.one.holder,
    rm5: statsRepBest(list, 5).holder, rm10: statsRepBest(list, 10).holder, e1: a.e1.holder, e1Value: a.e1.best };
}
// One chart point per workout: the best E1RM over every row of the exercise
// in that workout, in `unit` (approximate number: for drawing only).
function statsE1RMSeries(exId, unit) {
  const X = SX(), list = statsEvidence(exId); if (statsLoadKind(exId) !== 'weighted') return [];
  const byW = new Map(), order = [];
  list.forEach(ev => { const cur = byW.get(ev.w); if (!cur) { byW.set(ev.w, ev); order.push(ev.w); } else if (X.cmp(ev.e, cur.e) > 0) byW.set(ev.w, ev); });
  return order.map(w => { const ev = byW.get(w); return { date: w.date, value: X.approx(X.gramsTo(ev.e, unit)), ev }; });
}
// A load figure (exact grams) as text in `unit`, e.g. "264.55".
function statsGramsText(g, unit, dp) { return SX().short(SX().gramsTo(g, unit), dp); }
// An evidence record's load as people see it: as logged, in its own unit, with
// the account-unit equivalent when that differs ("120 kg (264.55 lbs)").
function statsLoadText(ev) {
  const acct = appUnitToRecorded(appDb.unit) || 'lb';
  let t = String(ev.s.weight).trim() + ' ' + recordedUnitToApp(ev.unit);
  if (ev.unit !== acct) t += ' (' + statsGramsText(ev.g, acct, 2) + ' ' + recordedUnitToApp(acct) + ')';
  return t;
}
// A logged weight as HISTORY shows it: a workout with no recorded unit, in an
// account that is in pounds, exactly as before (the bare number); otherwise
// with its unit, and the account-unit equivalent when the unit differs.
function historyWeightText(w, weight) {
  const unit = statsWorkoutUnit(w), acct = appUnitToRecorded(appDb.unit) || 'lb';
  if (!unit) return String(weight) + ' ' + workoutUnitLabel(w);
  if (workoutUnitState(w) === 'none' && unit === acct) return String(weight);
  let t = String(weight) + ' ' + recordedUnitToApp(unit);
  if (unit !== acct) { const q = statsRead(weight); if (q) t += ' (' + statsGramsText(SX().toGrams(q, unit), acct, 2) + ' ' + recordedUnitToApp(acct) + ')'; }
  return t;
}
// Bodyweight exercises (§9): the added load, labelled as added, e.g. "+25 lbs added".
function statsAddedText(ev) {
  const acct = appUnitToRecorded(appDb.unit) || 'lb';
  let t = '+' + String(ev.s.weight).trim() + ' ' + recordedUnitToApp(ev.unit) + ' added';
  if (ev.unit !== acct) t += ' (' + statsGramsText(ev.g, acct, 2) + ' ' + recordedUnitToApp(acct) + ')';
  return t;
}
// An E1RM (exact grams) as text: 1 decimal in the record's unit, plus the
// account-unit equivalent when it differs.
function statsE1RMText(e, unit) {
  const acct = appUnitToRecorded(appDb.unit) || 'lb';
  let t = statsGramsText(e, unit, 1) + ' ' + recordedUnitToApp(unit);
  if (unit !== acct) t += ' (' + statsGramsText(e, acct, 1) + ' ' + recordedUnitToApp(acct) + ')';
  return t;
}
// §11.1: the Best E1RM as a one-tap suggestion for a destination in `destUnit`
// ('lbs'/'kg'/'lb'): offered only when the record it comes from is in that unit.
// {value: whole number in destUnit, text, offer} or null when there is none.
function statsE1RMSuggestion(exId, destUnit) {
  if (statsLoadKind(exId) !== 'weighted') return null;
  const f = statsFigures(exId); if (!f.e1) return null;
  const X = SX(), du = appUnitToRecorded(destUnit) || 'lb', offer = f.e1.unit === du;
  return { offer, unit: f.e1.unit, value: offer ? Number(X.fixed(X.gramsTo(f.e1Value, du), 0)) : null, text: statsE1RMText(f.e1Value, f.e1.unit), exact: f.e1Value };
}

// ==================== PERFORMANCE STATS HELPERS ====================
function getPreviousPerf(exId) {
  const prev = appDb.workouts.filter(w => w.exercises.some(e => e.exerciseId === exId)).sort((a,b) => b.date-a.date)[0];
  if (!prev) return null;
  const ex = prev.exercises.find(e => e.exerciseId === exId);
  // PARTIAL-WORKOUT CORRECTION ROUND 4 (finding 1, secondary gap -- not one
  // of the four numbered findings, but the same root issue: a canonical
  // Program Run workout can have a blank/untouched sets[0] placeholder with
  // the real performed data on a later set). Previously looked only at
  // sets[0]; now finds the first set carrying genuine recorded performance
  // (shared predicate, plan-run-model.js), so a blank prescribed placeholder
  // ahead of a real supplemental set no longer hides the real last
  // performance.
  const s = (ex?.sets || []).find(x => planRunSetHasRecordedPerformance(x));
  // STAGE 4a: shown in the previous workout's OWN unit when it recorded one
  // (a display, not a comparison). No unit recorded: exactly as today.
  return s?.weight ? `${s.weight}${workoutUnitLabel(prev)} × ${s.reps||s.time}` : null;
}
// STAGE 4a: the same previous workout, for the logger's "Last:" badge, which
// must know whose unit the number is in.
function getPreviousPerfInfo(exId) {
  const prev = appDb.workouts.filter(w => w.exercises.some(e => e.exerciseId === exId)).sort((a,b) => b.date-a.date)[0];
  if (!prev) return null;
  const ex = prev.exercises.find(e => e.exerciseId === exId);
  const s = (ex?.sets || []).find(x => planRunSetHasRecordedPerformance(x));
  if (!s?.weight) return null;
  return { text: `${s.weight} × ${s.reps||s.time}`, unitState: workoutUnitState(prev), unit: recordedWorkoutUnit(prev) };
}

// ==================== BEST TIME / REPS ====================
// Seconds and reps, not loads (unchanged). getBestReps is no longer offered
// as a bodyweight "+ PR Set" target (PR-E1RM-SPEC-R4 §9).
function getBestTime(exId) {
  let best = 0;
  appDb.workouts.forEach(w => w.exercises.filter(e=>e.exerciseId===exId)
    .forEach(e => e.sets.forEach(s=>{if(planRunSetHasRecordedPerformance(s)&&+s.time>best)best=+s.time;})));
  return best || null;
}

function getBestReps(exId) {
  let best = 0;
  appDb.workouts.forEach(w => w.exercises.filter(e=>e.exerciseId===exId)
    .forEach(e => e.sets.forEach(s=>{if(planRunSetHasRecordedPerformance(s)&&+s.reps>best)best=+s.reps;})));
  return best || null;
}
// ==================== SET HISTORY (Exercise Profile) ====================
// Read-only. Nothing below writes, saves, or changes any workout.
//
// formatPerformedSetLine -- the ONE text form of a single performed set,
// lifted unchanged from openExHistoryModal's row renderer (app-core.js,
// which now calls this too): weight > 0 -> "135lbs × 5" (or "70lbs × 40"
// for weight + time); otherwise reps -> "BW × 12"; otherwise time -> "60s".
// Callers pass only sets that already passed planRunSetHasRecordedPerformance.
// STAGE 4a: pass the set's workout `w` and a workout that recorded its unit
// shows its own unit; without `w`, or with no unit recorded, as today.
// PR-E1RM-SPEC-R4 §3.4: pass the exercise id and a Weight + Reps set with no
// weight shows "0 lbs × 8"; "BW × n" is only for bodyweight exercises.
function formatPerformedSetLine(s, w, exId) {
  if (s.weight && +s.weight > 0) return `${s.weight}${w ? workoutUnitLabel(w) : appDb.unit} × ${s.reps||s.time||'—'}`;
  if (s.reps && exId && statsLoadKind(exId) === 'weighted') return `0${w ? workoutUnitLabel(w) : appDb.unit} × ${s.reps}`;
  if (s.reps) return `BW × ${s.reps}`;
  if (s.time) return `${s.time}s`;
  return '—';
}

// " @ RPE 8" only when an RPE was actually recorded (the same " @ RPE "
// wording getExerciseStats uses). Blank, null, zero or non-numeric -> ''.
// Never derived or guessed.
function formatSetRpeSuffix(s) {
  const r = s ? s.rpe : null;
  if (r === null || r === undefined || r === '') return '';
  return Number.isFinite(+r) && +r > 0 ? ` @ RPE ${r}` : '';
}

// Every saved workout holding genuinely completed work for exId, newest
// first, one group per workout. A set qualifies only through the shared
// planRunSetHasRecordedPerformance predicate (the same gate used by History,
// PR/E1RM, search and export): unchecked prefilled, blank, or planned-only
// sets never appear; a workout with no qualifying set is left out entirely.
// Rows are matched on the exerciseId actually saved, so substituted work is
// listed under the exercise performed. When one workout has several rows for
// exId (e.g. a Program Run split or an added row), all of their qualifying
// sets are kept, in saved order, under that one workout. Same-date ties keep
// appDb.workouts order (stable sort).
function getExerciseSetHistory(exId) {
  const groups = [];
  appDb.workouts.forEach((w, order) => {
    if (!w || !Array.isArray(w.exercises)) return;
    const sets = [];
    w.exercises.forEach(e => {
      if (!e || e.exerciseId !== exId || !Array.isArray(e.sets)) return;
      e.sets.forEach(s => { if (planRunSetHasRecordedPerformance(s)) sets.push(s); });
    });
    if (sets.length) groups.push({ workoutId: w.id, date: w.date, name: w.name, sets, order });
  });
  groups.sort((a, b) => ((+b.date || 0) - (+a.date || 0)) || (a.order - b.order));
  return groups;
}

// ==================== UTILITIES ====================
function uid() { return 'id' + Date.now() + Math.random().toString(36).slice(2,7); }

function fmtDuration(s) {
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = s%60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
}

function escapeHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function showToast(msg, type='') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show ' + (type || '');
  setTimeout(() => t.className = '', 2500);
}

function confirm2(title, msg, cb, acceptLabel='Delete', danger=true, onReject, showCancel=true, cancelLabel='Cancel') {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-msg').textContent = msg;
  const acceptBtn = document.getElementById('confirm-accept-btn');
  acceptBtn.textContent = acceptLabel;
  acceptBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
  // Reset on every invocation -- an OK-only informational dialog must never
  // leave Cancel hidden for a later, ordinary confirmation.
  const cancelBtn = document.querySelector('#confirm-overlay .btns .btn-secondary');
  if (cancelBtn) {
    cancelBtn.style.display = showCancel ? '' : 'none';
    // Optional label (e.g. PLAN's "Keep Editing"); reset every time so other
    // confirmations keep "Cancel".
    cancelBtn.textContent = cancelLabel;
  }
  confirmCallback = cb;
  confirmRejectCallback = onReject || null;
  document.getElementById('confirm-overlay').classList.add('open');
}

function confirmAccept() {
  const acceptCb = confirmCallback;
  confirmCallback = null;
  confirmRejectCallback = null;
  document.getElementById('confirm-overlay').classList.remove('open');
  if (acceptCb) acceptCb();
}

function confirmReject() {
  const rejectCb = confirmRejectCallback;
  confirmCallback = null;
  confirmRejectCallback = null;
  document.getElementById('confirm-overlay').classList.remove('open');
  if (rejectCb) rejectCb();
}
