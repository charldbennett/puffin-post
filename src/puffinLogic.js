// Shared Puffin Post tuning and pure gameplay helpers.
export const READY_THRESHOLD = 0.35;
export const URGENT_THRESHOLD = 0.7;
export const CRITICAL_THRESHOLD = 0.9;
export const MAX_LEVEL = 10;
export const LEVEL_DURATION_MS = 20000;

export const TASK_DEFINITIONS = [
  {
    id: "mail",
    key: "1",
    icon: "\u{1F4EC}",
    figure: "mailbox",
    name: "Accept New Mail",
    shortName: "Mail",
    baseDuration: 15000,
    color: "#c86f3d",
    warning: "New letters are waiting at the hatch",
    states: {
      calm: "Quiet letter hatch",
      ready: "Mail to stamp",
      urgent: "Letters piling up",
      critical: "Mailbox overflowing",
    },
  },
  {
    id: "parcels",
    key: "2",
    icon: "\u{1F4E6}",
    figure: "parcels",
    name: "Sort Parcels",
    shortName: "Parcels",
    baseDuration: 13600,
    color: "#8a9a62",
    warning: "Parcels need route sorting",
    states: {
      calm: "Shelves tidy",
      ready: "Parcels to route",
      urgent: "Stacks wobbling",
      critical: "Packages everywhere",
    },
  },
  {
    id: "dispatch",
    key: "3",
    icon: "\u{1F4EE}",
    figure: "puffin",
    name: "Dispatch Puffins",
    shortName: "Puffins",
    baseDuration: 16200,
    color: "#6f8fa6",
    warning: "Carrier puffins are waiting",
    states: {
      calm: "Perches peaceful",
      ready: "Puffins ready",
      urgent: "Puffins shuffling",
      critical: "Perches crowded",
    },
  },
];

export const EVENT_DEFINITIONS = [
  {
    id: "sea-wind",
    icon: "\u{1F32C}\uFE0F",
    name: "Sea Wind",
    text: "A salty gust scatters labels and makes parcel sorting busier.",
    durationRange: [6500, 9000],
    effects: { parcels: 2.15, mail: 1.12 },
    nudges: [{ taskId: "parcels", progress: 0.62 }],
  },
  {
    id: "ferry-deliveries",
    icon: "\u{26F4}",
    name: "Ferry Deliveries",
    text: "A boatload of island letters arrives together at the harbour hatch.",
    durationRange: [6800, 9200],
    effects: { mail: 2.45, parcels: 1.18 },
    nudges: [
      { taskId: "mail", progress: 0.74 },
      { taskId: "parcels", progress: 0.48 },
    ],
  },
  {
    id: "cliff-flight",
    icon: "\u{1FAB6}",
    name: "Cliff Flight",
    text: "The courier puffins gather on their ledges and are ready to launch.",
    durationRange: [6500, 8800],
    effects: { dispatch: 2.35 },
    nudges: [{ taskId: "dispatch", progress: 0.72 }],
  },
  {
    id: "sunlit-tide",
    icon: "\u2728",
    name: "Sunlit Tide",
    text: "The water flashes silver and everyone writes seaside postcards.",
    durationRange: [7000, 9400],
    effects: { mail: 1.55, parcels: 1.45, dispatch: 1.45 },
    nudges: [
      { taskId: "mail", progress: 0.52 },
      { taskId: "parcels", progress: 0.48 },
      { taskId: "dispatch", progress: 0.46 },
    ],
  },
  {
    id: "north-sea-squall",
    icon: "\u{1F327}\uFE0F",
    name: "North Sea Squall",
    text: "Wrapped parcels arrive damp and fast from the harbour path.",
    durationRange: [7000, 9800],
    effects: { parcels: 2.38, mail: 1.12 },
    nudges: [{ taskId: "parcels", progress: 0.74 }],
  },
];

export const OBSTACLE_DEFINITIONS = [
  {
    id: "fallen-branch",
    label: "piece of driftwood",
    className: "obstacle-driftwood",
    kind: "ground",
    width: 102,
    height: 32,
    score: 13,
  },
  {
    id: "tree-root",
    label: "seaweed rope",
    className: "obstacle-seaweed-rope",
    kind: "ground",
    width: 82,
    height: 34,
    score: 13,
  },
  {
    id: "wheelbarrow",
    label: "mail trolley",
    className: "obstacle-mail-trolley",
    kind: "ground",
    width: 84,
    height: 46,
    score: 17,
  },
  {
    id: "hedgehog",
    label: "sleeping seal pup",
    className: "obstacle-seal",
    kind: "ground",
    width: 70,
    height: 34,
    score: 14,
  },
  {
    id: "puddle",
    label: "tide pool",
    className: "obstacle-tide-pool",
    kind: "ground",
    width: 96,
    height: 24,
    score: 15,
  },
  {
    id: "mushrooms",
    label: "shell cluster",
    className: "obstacle-shells",
    kind: "ground",
    width: 68,
    height: 42,
    score: 12,
  },
  {
    id: "parcel-stack",
    label: "stack of parcels",
    className: "obstacle-parcel-stack",
    kind: "ground",
    width: 54,
    height: 44,
    score: 16,
  },
  {
    id: "tiny-bridge",
    label: "pier planks",
    className: "obstacle-pier-planks",
    kind: "ground",
    width: 96,
    height: 36,
    score: 16,
  },
  {
    id: "low-branch",
    label: "low harbour rope",
    className: "obstacle-low-rope",
    kind: "air",
    width: 112,
    height: 34,
    score: 19,
  },
];

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function randomBetween(min, max, rng = Math.random) {
  return min + (max - min) * rng();
}

export function chooseRandom(items, rng = Math.random) {
  return items[Math.floor(rng() * items.length)];
}

function createTimingProfile(rng = Math.random) {
  return {
    randomFactor: randomBetween(0.74, 1.36, rng),
    driftSeed: randomBetween(0, Math.PI * 2, rng),
    wobbleSeed: randomBetween(0, Math.PI * 2, rng),
    surgeTimerMs: randomBetween(2400, 8200, rng),
    surgeMultiplier: randomBetween(0.78, 1.28, rng),
  };
}

export function formatTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function getDifficultyLevel(elapsedMs) {
  return clamp(1 + Math.floor(Math.max(0, elapsedMs) / LEVEL_DURATION_MS), 1, MAX_LEVEL);
}

export function getSpeed(elapsedMs) {
  const seconds = Math.max(0, elapsedMs) / 1000;
  return clamp(214 + seconds * 2.75, 214, 435);
}

export function getSpawnDelay(elapsedMs, rng = Math.random) {
  const seconds = Math.max(0, elapsedMs) / 1000;
  const ease = clamp(seconds / 150, 0, 1);
  const min = 2.82 - ease * 0.88;
  const max = 4.25 - ease * 1.16;
  return randomBetween(min, max, rng) * 1000;
}

export function getPlatformSpawnDelay(elapsedMs, rng = Math.random) {
  const level = getDifficultyLevel(elapsedMs);
  const min = Math.max(4300, 6900 - (level - 1) * 410);
  const max = Math.max(5900, 9400 - (level - 1) * 520);
  return randomBetween(min, max, rng);
}

export function getPowerUpSpawnDelay(elapsedMs, rng = Math.random) {
  const level = getDifficultyLevel(elapsedMs);
  const min = Math.max(21000, 31000 - (level - 1) * 650);
  const max = Math.max(30000, 44000 - (level - 1) * 900);
  return randomBetween(min, max, rng);
}

export function getLifeTokenSpawnDelay(elapsedMs, rng = Math.random) {
  const level = getDifficultyLevel(elapsedMs);
  const min = Math.max(30000, 52000 - (level - 1) * 950);
  const max = Math.max(42000, 70000 - (level - 1) * 1250);
  return randomBetween(min, max, rng);
}

export function getEventDelay(elapsedMs, rng = Math.random) {
  const seconds = Math.max(0, elapsedMs) / 1000;
  const ease = clamp(seconds / 120, 0, 1);
  return randomBetween(14200 - ease * 2800, 22600 - ease * 5000, rng);
}

export function createTaskState(definition, rng = Math.random) {
  return {
    ...definition,
    progress: 0,
    neglected: 0,
    pulse: 0,
    ...createTimingProfile(rng),
    afterEffectMs: 0,
    afterMultiplier: 1,
  };
}

export function getTaskStatus(progress) {
  if (progress >= CRITICAL_THRESHOLD) {
    return "critical";
  }

  if (progress >= URGENT_THRESHOLD) {
    return "urgent";
  }

  if (progress >= READY_THRESHOLD) {
    return "ready";
  }

  return "calm";
}

export function getTaskRate(task, elapsedMs, eventMultipliers = {}) {
  const level = getDifficultyLevel(elapsedMs);
  const difficultyMultiplier = 1 + Math.min(level - 1, 12) * 0.066;
  const eventMultiplier = eventMultipliers[task.id] ?? 1;
  const afterMultiplier = task.afterEffectMs > 0 ? task.afterMultiplier : 1;
  const drift = Math.sin(elapsedMs / 2800 + task.driftSeed) * 0.09;
  const wobble = Math.sin(elapsedMs / 7100 + task.wobbleSeed) * 0.07;
  const rhythmMultiplier = clamp(1 + drift + wobble, 0.76, 1.28);
  const surgeMultiplier = task.surgeMultiplier ?? 1;
  const earlyGentleMultiplier = 0.62 + clamp(elapsedMs / 45000, 0, 1) * 0.38;
  const duration = Math.max(6200, task.baseDuration * task.randomFactor);
  return (
    difficultyMultiplier *
    eventMultiplier *
    afterMultiplier *
    rhythmMultiplier *
    surgeMultiplier *
    earlyGentleMultiplier
  ) / duration;
}

export function updateTaskProgress(task, deltaMs, elapsedMs, eventMultipliers = {}, rng = Math.random) {
  const nextTask = { ...task };
  nextTask.progress = clamp(
    nextTask.progress + deltaMs * getTaskRate(nextTask, elapsedMs, eventMultipliers),
    0,
    1,
  );
  nextTask.pulse = Math.max(0, nextTask.pulse - deltaMs);
  nextTask.surgeTimerMs = (nextTask.surgeTimerMs ?? 0) - deltaMs;

  if (nextTask.surgeTimerMs <= 0) {
    nextTask.surgeTimerMs = randomBetween(2400, 8200, rng);
    nextTask.surgeMultiplier = randomBetween(0.68, 1.46, rng);
  }

  if (nextTask.afterEffectMs > 0) {
    nextTask.afterEffectMs = Math.max(0, nextTask.afterEffectMs - deltaMs);
    if (nextTask.afterEffectMs === 0) {
      nextTask.afterMultiplier = 1;
    }
  }

  return nextTask;
}

export function canCompleteTask(task) {
  return task.progress >= READY_THRESHOLD;
}

export function getTaskCompletionScore(task) {
  if (!canCompleteTask(task)) {
    return 0;
  }

  if (task.progress < URGENT_THRESHOLD) {
    return 74;
  }

  if (task.progress < CRITICAL_THRESHOLD) {
    return 50;
  }

  return 24;
}

export function resetTask(task, rng = Math.random) {
  return {
    ...task,
    progress: 0,
    pulse: 500,
    ...createTimingProfile(rng),
  };
}

export function neglectTask(task, rng = Math.random) {
  return {
    ...resetTask(task, rng),
    neglected: task.neglected + 1,
  };
}

export function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}
