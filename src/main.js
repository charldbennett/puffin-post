import {
  EVENT_DEFINITIONS,
  LEVEL_DURATION_MS,
  MAX_LEVEL,
  OBSTACLE_DEFINITIONS,
  TASK_DEFINITIONS,
  canCompleteTask,
  chooseRandom,
  clamp,
  createTaskState,
  formatTime,
  getDifficultyLevel,
  getEventDelay,
  getPlatformSpawnDelay,
  getLifeTokenSpawnDelay,
  getPowerUpSpawnDelay,
  getSpawnDelay,
  getSpeed,
  getTaskCompletionScore,
  getTaskStatus,
  neglectTask,
  randomBetween,
  rectsOverlap,
  resetTask,
  updateTaskProgress,
} from "./puffinLogic.js";

const TUTORIAL_KEY = "puffin-post-tutorial-seen";
const STARTING_OBSTACLE_LIVES = 3;
const MAX_OBSTACLE_LIVES = 3;
const MAX_CHAOS = 100;
const CHAOS_PER_NEGLECTED_TASK = 20;
const CHAOS_REDUCTION_PER_TASK = 6;
const OBSTACLE_HIT_GRACE_MS = 1400;
const FISH_SLOW_DURATION_MS = 10000;
const FISH_SLOW_MULTIPLIER = 0.58;
const OBSTACLE_ROUTE_GAP = 310;
const PLATFORM_ROUTE_GAP = 340;
const FISH_ROUTE_GAP = 440;
const LIFE_TOKEN_ROUTE_GAP = 470;
const SPEED_EASE_MS = 220;
const AIR_OBSTACLE_OFFSET = 80;
const SHIFT_COMPLETE_MS = MAX_LEVEL * LEVEL_DURATION_MS;

function routePixel(value) {
  return Math.round(value * 2) / 2;
}

function routeSegmentIsClear(x, width, items, gap) {
  const start = x;
  const end = x + width;

  return items.every((item) => {
    if (!item || item.isRemoved || item.collected) {
      return true;
    }

    const itemStart = item.x ?? 0;
    const itemEnd = itemStart + (item.width ?? 0);
    return end + gap < itemStart || start - gap > itemEnd;
  });
}

class AudioManager {
  constructor() {
    this.context = null;
  }

  async unlock() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        return;
      }

      if (!this.context) {
        this.context = new AudioContextClass();
      }

      if (this.context.state === "suspended") {
        await Promise.race([
          this.context.resume(),
          new Promise((resolve) => {
            window.setTimeout(resolve, 160);
          }),
        ]);
      }
    } catch {
      this.context = null;
    }
  }

  playJump() {
    this.playTone({ frequency: 430, endFrequency: 660, duration: 0.13, type: "sine", volume: 0.03 });
  }

  playTask() {
    this.playArpeggio([392, 523, 659], 0.055, "triangle", 0.026);
  }

  playPoint() {
    this.playTone({ frequency: 784, duration: 0.08, type: "sine", volume: 0.018 });
  }

  playEvent() {
    this.playArpeggio([330, 440, 587, 740], 0.07, "sine", 0.022);
  }

  playCollision() {
    this.playTone({ frequency: 170, endFrequency: 90, duration: 0.24, type: "triangle", volume: 0.04 });
  }

  playLifeLost() {
    this.playArpeggio([330, 247, 196], 0.055, "triangle", 0.03);
  }

  playNeglect() {
    this.playTone({ frequency: 240, endFrequency: 165, duration: 0.16, type: "sine", volume: 0.024 });
  }

  playPowerUp() {
    this.playArpeggio([523, 659, 784, 988], 0.055, "sine", 0.028);
  }

  playExtraLife() {
    this.playArpeggio([494, 659, 880, 1175], 0.065, "sine", 0.03);
  }

  playLevelUp() {
    this.playArpeggio([392, 523, 659, 880], 0.075, "triangle", 0.03);
  }

  playTone({ frequency, endFrequency = frequency, duration, type, volume }) {
    if (!this.context || this.context.state !== "running") {
      return;
    }

    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    oscillator.connect(gain).connect(this.context.destination);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  playArpeggio(notes, step, type, volume) {
    notes.forEach((frequency, index) => {
      window.setTimeout(() => {
        this.playTone({ frequency, duration: step * 1.9, type, volume });
      }, index * step * 1000);
    });
  }
}

class Runner {
  constructor(element, stage) {
    this.element = element;
    this.stage = stage;
    this.width = 58;
    this.height = 84;
    this.duckHeight = 48;
    this.reset();
  }

  reset() {
    this.x = 0;
    this.y = 0;
    this.velocityY = 0;
    this.grounded = true;
    this.ducking = false;
    this.supportPlatform = null;
    this.hurtMs = 0;
    this.updateLayout();
  }

  updateLayout() {
    this.stageRect = this.stage.getBoundingClientRect();
    this.groundY = this.stageRect.height * 0.742;
    this.x = Math.max(70, Math.min(150, this.stageRect.width * 0.18));
    this.y = this.groundY - this.height;
    this.render();
  }

  jump() {
    if (!this.grounded || this.ducking) {
      return false;
    }

    this.velocityY = -860;
    this.grounded = false;
    return true;
  }

  setDucking(isDucking) {
    this.ducking = isDucking && this.grounded;
    this.element.classList.toggle("runner--ducking", this.ducking);
  }

  update(deltaMs, platforms = [], physicsScale = 1) {
    const deltaSeconds = deltaMs / 1000;
    const physicsDeltaSeconds = deltaSeconds * physicsScale;
    const height = this.ducking ? this.duckHeight : this.height;
    const floorY = this.groundY - height;
    const previousBottom = this.y + height;
    this.hurtMs = Math.max(0, this.hurtMs - deltaMs);

    if (this.grounded && this.supportPlatform) {
      if (this.supportPlatform.isRemoved || !this.overlapsPlatform(this.supportPlatform)) {
        this.grounded = false;
        this.supportPlatform = null;
        this.velocityY = 0;
      } else {
        this.y = this.supportPlatform.y - height;
      }
    }

    if (!this.grounded) {
      this.velocityY += 2200 * physicsDeltaSeconds;
      this.y += this.velocityY * physicsDeltaSeconds;

      const landedPlatform =
        this.velocityY >= 0 ? this.findLandingPlatform(platforms, previousBottom, height) : null;

      if (landedPlatform) {
        this.y = landedPlatform.y - height;
        this.velocityY = 0;
        this.grounded = true;
        this.supportPlatform = landedPlatform;
      }

      if (this.y >= this.groundY - this.height) {
        this.y = this.groundY - this.height;
        this.velocityY = 0;
        this.grounded = true;
        this.supportPlatform = null;
      }
    } else if (!this.supportPlatform) {
      this.y = floorY;
    }

    this.render();
  }

  overlapsPlatform(platform) {
    const footLeft = this.x + 16;
    const footRight = this.x + this.width - 16;
    return footRight > platform.x + 8 && footLeft < platform.x + platform.width - 8;
  }

  findLandingPlatform(platforms, previousBottom, height) {
    const nextBottom = this.y + height;
    return platforms.find(
      (platform) =>
        !platform.isRemoved &&
        this.overlapsPlatform(platform) &&
        previousBottom <= platform.y + 10 &&
        nextBottom >= platform.y &&
        nextBottom <= platform.y + 34,
    );
  }

  render() {
    const height = this.ducking ? this.duckHeight : this.height;
    this.element.style.width = `${this.width}px`;
    this.element.style.height = `${height}px`;
    this.element.classList.toggle("runner--jumping", !this.grounded);
    this.element.classList.toggle("runner--hurt", this.hurtMs > 0);
    this.element.style.transform = `translate3d(${routePixel(this.x)}px, ${routePixel(this.y)}px, 0)`;
  }

  flashHit() {
    this.hurtMs = OBSTACLE_HIT_GRACE_MS;
    this.render();
  }

  getCollisionBox() {
    const height = this.ducking ? this.duckHeight : this.height;
    return {
      x: this.x + 11,
      y: this.y + 8,
      width: this.width - 22,
      height: height - 12,
    };
  }
}

class Platform {
  constructor(layer, stage, rng = Math.random, elapsedMs = 0) {
    this.layer = layer;
    this.stage = stage;
    this.rng = rng;
    this.stageRect = stage.getBoundingClientRect();
    const groundY = this.stageRect.height * 0.742;
    const level = getDifficultyLevel(elapsedMs);

    this.width = randomBetween(250, Math.max(300, 410 - (level - 1) * 8), rng);
    this.height = randomBetween(22, 30, rng);
    this.x = this.stageRect.width + randomBetween(45, 120, rng);
    this.y = groundY - randomBetween(88, 126, rng);
    this.isRemoved = false;
    this.hasObstacle = level >= 3 && rng() < Math.min(0.26, 0.1 + (level - 3) * 0.018);
    this.obstacleX = this.x + randomBetween(this.width * 0.38, this.width * 0.72, rng);

    this.element = document.createElement("div");
    this.element.className = "route-platform";
    this.layer.append(this.element);
    this.render();
  }

  update(deltaMs, speed) {
    this.x -= speed * (deltaMs / 1000);
    this.obstacleX -= speed * (deltaMs / 1000);
    this.render();
  }

  render() {
    this.element.style.width = `${this.width}px`;
    this.element.style.height = `${this.height}px`;
    this.element.style.transform = `translate3d(${routePixel(this.x)}px, ${routePixel(this.y)}px, 0)`;
  }

  remove() {
    this.isRemoved = true;
    this.element.remove();
  }
}

class PlatformManager {
  constructor(layer, stage, rng = Math.random) {
    this.layer = layer;
    this.stage = stage;
    this.rng = rng;
    this.platforms = [];
    this.spawnTimer = 4600;
  }

  reset() {
    this.platforms.forEach((platform) => platform.remove());
    this.platforms = [];
    this.spawnTimer = 4200;
  }

  update(deltaMs, elapsedMs, speed, obstacles = [], powerUps = []) {
    this.spawnTimer -= deltaMs;
    const spawned = [];

    if (elapsedMs > 5000 && this.spawnTimer <= 0) {
      const platform = new Platform(this.layer, this.stage, this.rng, elapsedMs);
      const isClear = routeSegmentIsClear(
        platform.x,
        platform.width,
        [...this.platforms, ...obstacles, ...powerUps],
        PLATFORM_ROUTE_GAP,
      );

      if (isClear) {
        this.platforms.push(platform);
        spawned.push(platform);
        this.spawnTimer = getPlatformSpawnDelay(elapsedMs, this.rng);
      } else {
        platform.remove();
        this.spawnTimer = randomBetween(1100, 1800, this.rng);
      }
    }

    this.platforms.forEach((platform) => platform.update(deltaMs, speed));
    this.platforms = this.platforms.filter((platform) => {
      const keep = platform.x + platform.width > -130;
      if (!keep) {
        platform.remove();
      }
      return keep;
    });

    return spawned;
  }
}

class PowerUp {
  constructor(layer, stage, rng = Math.random, options = {}) {
    this.layer = layer;
    this.stage = stage;
    this.stageRect = stage.getBoundingClientRect();
    const groundY = this.stageRect.height * 0.742;

    this.width = 54;
    this.height = 30;
    this.x = options.x ?? this.stageRect.width + randomBetween(80, 180, rng);
    this.y = options.y ?? groundY - randomBetween(60, 72, rng);
    this.collected = false;

    this.element = document.createElement("div");
    this.element.className = "powerup-fish";
    this.element.setAttribute("aria-label", "fish power up");
    this.layer.append(this.element);
    this.render();
  }

  update(deltaMs, speed) {
    this.x -= speed * (deltaMs / 1000);
    this.render();
  }

  render() {
    this.element.style.setProperty("--fish-x", `${routePixel(this.x)}px`);
    this.element.style.setProperty("--fish-y", `${routePixel(this.y)}px`);
  }

  getCollisionBox() {
    return {
      x: this.x + 5,
      y: this.y + 4,
      width: this.width - 10,
      height: this.height - 8,
    };
  }

  remove() {
    this.element.remove();
  }
}

class ExtraLifeToken {
  constructor(layer, stage, rng = Math.random, options = {}) {
    this.layer = layer;
    this.stage = stage;
    this.stageRect = stage.getBoundingClientRect();
    const groundY = this.stageRect.height * 0.742;

    this.width = 42;
    this.height = 42;
    this.x = options.x ?? this.stageRect.width + randomBetween(220, 360, rng);
    this.y = options.y ?? groundY - randomBetween(82, 96, rng);
    this.collected = false;

    this.element = document.createElement("div");
    this.element.className = "extra-life-token";
    this.element.setAttribute("aria-label", "extra life puffin badge");
    this.layer.append(this.element);
    this.render();
  }

  update(deltaMs, speed) {
    this.x -= speed * (deltaMs / 1000);
    this.render();
  }

  render() {
    this.element.style.setProperty("--life-x", `${routePixel(this.x)}px`);
    this.element.style.setProperty("--life-y", `${routePixel(this.y)}px`);
  }

  getCollisionBox() {
    return {
      x: this.x + 4,
      y: this.y + 4,
      width: this.width - 8,
      height: this.height - 8,
    };
  }

  remove() {
    this.element.remove();
  }
}

class PowerUpManager {
  constructor(layer, stage, rng = Math.random) {
    this.layer = layer;
    this.stage = stage;
    this.rng = rng;
    this.powerUps = [];
    this.lifeTokens = [];
    this.spawnTimer = 18500;
    this.lifeSpawnTimer = 28000;
  }

  reset() {
    this.powerUps.forEach((powerUp) => powerUp.remove());
    this.lifeTokens.forEach((lifeToken) => lifeToken.remove());
    this.powerUps = [];
    this.lifeTokens = [];
    this.spawnTimer = 18500;
    this.lifeSpawnTimer = 28000;
  }

  getRouteItems() {
    return [...this.powerUps, ...this.lifeTokens];
  }

  update(
    deltaMs,
    elapsedMs,
    speed,
    runnerBox,
    platforms = [],
    obstacles = [],
    canSpawnLifeToken = true,
  ) {
    this.spawnTimer -= deltaMs;

    if (elapsedMs > 12000 && this.spawnTimer <= 0) {
      const powerUp = this.createPowerUp(platforms, obstacles);
      if (powerUp) {
        this.powerUps.push(powerUp);
        this.spawnTimer = getPowerUpSpawnDelay(elapsedMs, this.rng);
      } else {
        this.spawnTimer = randomBetween(2600, 4200, this.rng);
      }
    }

    if (canSpawnLifeToken) {
      this.lifeSpawnTimer -= deltaMs;
    }

    if (canSpawnLifeToken && elapsedMs > 16000 && this.lifeSpawnTimer <= 0) {
      const lifeToken = this.createLifeToken(platforms, obstacles);
      if (lifeToken) {
        this.lifeTokens.push(lifeToken);
        this.lifeSpawnTimer = getLifeTokenSpawnDelay(elapsedMs, this.rng);
      } else {
        this.lifeSpawnTimer = randomBetween(3200, 5200, this.rng);
      }
    }

    let collected = 0;
    let extraLives = 0;

    this.powerUps.forEach((powerUp) => {
      powerUp.update(deltaMs, speed);

      if (!powerUp.collected && rectsOverlap(runnerBox, powerUp.getCollisionBox())) {
        powerUp.collected = true;
        collected += 1;
      }
    });

    this.lifeTokens.forEach((lifeToken) => {
      lifeToken.update(deltaMs, speed);

      if (!lifeToken.collected && rectsOverlap(runnerBox, lifeToken.getCollisionBox())) {
        lifeToken.collected = true;
        extraLives += 1;
      }
    });

    this.powerUps = this.powerUps.filter((powerUp) => {
      const keep = !powerUp.collected && powerUp.x + powerUp.width > -80;
      if (!keep) {
        powerUp.remove();
      }
      return keep;
    });

    this.lifeTokens = this.lifeTokens.filter((lifeToken) => {
      const keep = !lifeToken.collected && lifeToken.x + lifeToken.width > -80;
      if (!keep) {
        lifeToken.remove();
      }
      return keep;
    });

    return { collected, extraLives };
  }

  createPowerUp(platforms, obstacles) {
    const stageWidth = this.stage.getBoundingClientRect().width;
    const platformCandidates = platforms.filter(
      (platform) =>
        !platform.isRemoved &&
        !platform.hasObstacle &&
        platform.x > stageWidth * 0.28 &&
        platform.x < stageWidth + 160 &&
        platform.width > 150,
    );

    if (platformCandidates.length > 0 && this.rng() < 0.62) {
      const platform = chooseRandom(platformCandidates, this.rng);
      const x = platform.x + randomBetween(58, Math.max(64, platform.width - 86), this.rng);

      if (!routeSegmentIsClear(x, 54, [...obstacles, ...this.getRouteItems()], FISH_ROUTE_GAP)) {
        return null;
      }

      return new PowerUp(this.layer, this.stage, this.rng, {
        x,
        y: platform.y - 38,
      });
    }

    const groundX = stageWidth + randomBetween(210, 360, this.rng);
    const hasNearbyPlatform = platforms.some(
      (platform) =>
        !platform.isRemoved &&
        groundX > platform.x - FISH_ROUTE_GAP &&
        groundX < platform.x + platform.width + FISH_ROUTE_GAP,
    );

    if (
      hasNearbyPlatform ||
      !routeSegmentIsClear(groundX, 54, [...obstacles, ...this.getRouteItems()], FISH_ROUTE_GAP)
    ) {
      return null;
    }

    return new PowerUp(this.layer, this.stage, this.rng, { x: groundX });
  }

  createLifeToken(platforms, obstacles) {
    const stageWidth = this.stage.getBoundingClientRect().width;
    const platformCandidates = platforms.filter(
      (platform) =>
        !platform.isRemoved &&
        !platform.hasObstacle &&
        platform.x > stageWidth * 0.3 &&
        platform.x < stageWidth + 180 &&
        platform.width > 170,
    );

    if (platformCandidates.length > 0 && this.rng() < 0.48) {
      const platform = chooseRandom(platformCandidates, this.rng);
      const x = platform.x + randomBetween(68, Math.max(76, platform.width - 92), this.rng);

      if (!routeSegmentIsClear(x, 42, [...obstacles, ...this.getRouteItems()], LIFE_TOKEN_ROUTE_GAP)) {
        return null;
      }

      return new ExtraLifeToken(this.layer, this.stage, this.rng, {
        x,
        y: platform.y - 56,
      });
    }

    const groundX = stageWidth + randomBetween(260, 430, this.rng);
    const hasNearbyPlatform = platforms.some(
      (platform) =>
        !platform.isRemoved &&
        groundX > platform.x - LIFE_TOKEN_ROUTE_GAP &&
        groundX < platform.x + platform.width + LIFE_TOKEN_ROUTE_GAP,
    );

    if (
      hasNearbyPlatform ||
      !routeSegmentIsClear(groundX, 42, [...obstacles, ...this.getRouteItems()], LIFE_TOKEN_ROUTE_GAP)
    ) {
      return null;
    }

    return new ExtraLifeToken(this.layer, this.stage, this.rng, { x: groundX });
  }
}

class Obstacle {
  constructor(definition, layer, stage, rng = Math.random, options = {}) {
    this.definition = definition;
    this.layer = layer;
    this.stage = stage;
    this.x = options.x ?? stage.getBoundingClientRect().width + randomBetween(30, 90, rng);
    this.laneY = options.laneY ?? null;
    this.width = definition.width * randomBetween(0.92, 1.12, rng);
    this.height = definition.height * randomBetween(0.94, 1.1, rng);
    this.passed = false;

    this.element = document.createElement("div");
    this.element.className = `obstacle ${definition.className}`;
    this.element.setAttribute("aria-label", definition.label);
    this.layer.append(this.element);
    this.render();
  }

  update(deltaMs, speed) {
    this.x -= speed * (deltaMs / 1000);
    this.render();
  }

  render() {
    const stageHeight = this.stage.getBoundingClientRect().height;
    const groundY = stageHeight * 0.742;
    const laneY = this.laneY ?? groundY;
    const y = this.definition.kind === "air" ? laneY - AIR_OBSTACLE_OFFSET : laneY - this.height + 6;

    this.y = y;
    this.element.style.width = `${this.width}px`;
    this.element.style.height = `${this.height}px`;
    this.element.style.transform = `translate3d(${routePixel(this.x)}px, ${routePixel(this.y)}px, 0)`;
  }

  getCollisionBox() {
    const padding = this.definition.kind === "air" ? 6 : 8;
    return {
      x: this.x + padding,
      y: this.y + padding,
      width: this.width - padding * 2,
      height: this.height - padding * 2,
    };
  }

  remove() {
    this.element.remove();
  }
}

class ObstacleManager {
  constructor(layer, stage, rng = Math.random) {
    this.layer = layer;
    this.stage = stage;
    this.rng = rng;
    this.obstacles = [];
    this.spawnTimer = 1300;
  }

  reset() {
    this.obstacles.forEach((obstacle) => obstacle.remove());
    this.obstacles = [];
    this.spawnTimer = 1400;
  }

  removeObstacle(target) {
    this.obstacles = this.obstacles.filter((obstacle) => {
      if (obstacle === target) {
        obstacle.remove();
        return false;
      }

      return true;
    });
  }

  update(deltaMs, elapsedMs, speed, runnerBox, platforms = [], powerUps = []) {
    this.spawnTimer -= deltaMs;

    if (this.spawnTimer <= 0) {
      const spawned = this.spawn(elapsedMs, platforms, powerUps);
      this.spawnTimer = spawned
        ? getSpawnDelay(elapsedMs, this.rng)
        : randomBetween(900, 1400, this.rng);
    }

    let avoidedScore = 0;
    let hit = null;

    this.obstacles.forEach((obstacle) => {
      obstacle.update(deltaMs, speed);

      if (!obstacle.passed && obstacle.x + obstacle.width < runnerBox.x) {
        obstacle.passed = true;
        avoidedScore += obstacle.definition.score;
      }

      if (!hit && rectsOverlap(runnerBox, obstacle.getCollisionBox())) {
        hit = obstacle;
      }
    });

    this.obstacles = this.obstacles.filter((obstacle) => {
      const keep = obstacle.x + obstacle.width > -130;
      if (!keep) {
        obstacle.remove();
      }
      return keep;
    });

    return { hit, avoidedScore };
  }

  spawn(elapsedMs, platforms = [], powerUps = []) {
    const level = getDifficultyLevel(elapsedMs);
    const available =
      level < 2
        ? OBSTACLE_DEFINITIONS.filter(
            (obstacle) =>
              obstacle.kind === "ground" &&
              !["wheelbarrow", "parcel-stack", "tiny-bridge"].includes(obstacle.id),
          )
        : OBSTACLE_DEFINITIONS;

    for (let attempt = 0; attempt < 7; attempt += 1) {
      const definition = chooseRandom(available, this.rng);
      const x = this.stage.getBoundingClientRect().width + randomBetween(120, 230, this.rng);
      const items = [...this.obstacles, ...platforms, ...powerUps];

      if (routeSegmentIsClear(x, definition.width, items, OBSTACLE_ROUTE_GAP)) {
        this.obstacles.push(new Obstacle(definition, this.layer, this.stage, this.rng, { x }));
        return true;
      }
    }

    return false;
  }

  spawnOnPlatform(platform) {
    const available = OBSTACLE_DEFINITIONS.filter(
      (obstacle) =>
        obstacle.kind === "ground" &&
        ["fallen-branch", "tree-root", "puddle", "mushrooms", "parcel-stack"].includes(obstacle.id),
    );
    const definition = chooseRandom(available, this.rng);
    this.obstacles.push(
      new Obstacle(definition, this.layer, this.stage, this.rng, {
        x: platform.obstacleX,
        laneY: platform.y,
      }),
    );
  }
}

class PuffinTaskManager {
  constructor(row, rng = Math.random) {
    this.row = row;
    this.rng = rng;
    this.tasks = TASK_DEFINITIONS.map((definition) => createTaskState(definition, rng));
    this.elements = new Map();
    this.renderShell();
  }

  renderShell() {
    this.row.innerHTML = "";
    this.tasks.forEach((task) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "task-panel";
      button.dataset.task = task.id;
      button.style.setProperty("--task-color", task.color);
      button.setAttribute("aria-label", `${task.name}, key ${task.key}`);
      button.innerHTML = `
        <span class="task-figure task-figure--${task.figure}" aria-hidden="true">
          <span class="task-figure-body"></span>
          <span class="task-figure-detail"></span>
        </span>
        <span class="task-copy">
          <span class="task-name" data-short-name="${task.shortName}">
            <span class="task-symbol" aria-hidden="true">${task.icon}</span>${task.name}
          </span>
          <span class="task-state">Calm</span>
        </span>
        <span class="task-key" aria-hidden="true">${task.key}</span>
        <span class="task-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <span class="task-fill"></span>
        </span>
      `;
      this.row.append(button);
      this.elements.set(task.id, button);
    });
  }

  reset() {
    this.tasks = TASK_DEFINITIONS.map((definition) => createTaskState(definition, this.rng));
    this.render();
  }

  update(deltaMs, elapsedMs, eventMultipliers) {
    const neglected = [];

    this.tasks = this.tasks.map((task) => {
      const nextTask = updateTaskProgress(task, deltaMs, elapsedMs, eventMultipliers, this.rng);

      if (nextTask.progress >= 1) {
        neglected.push(nextTask);
        return neglectTask(nextTask, this.rng);
      }

      return nextTask;
    });

    return neglected;
  }

  completeByKey(key) {
    const task = this.tasks.find((candidate) => candidate.key === key);

    if (!task || !canCompleteTask(task)) {
      return null;
    }

    const score = getTaskCompletionScore(task);
    this.tasks = this.tasks.map((candidate) =>
      candidate.id === task.id ? resetTask(candidate, this.rng) : candidate,
    );
    return { task, score };
  }

  nudge(taskId, progress) {
    this.tasks = this.tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      return {
        ...task,
        progress: Math.max(task.progress, progress),
        pulse: 640,
      };
    });
  }

  applyAfterEffect(taskId, multiplier, duration) {
    this.tasks = this.tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      return {
        ...task,
        afterMultiplier: multiplier,
        afterEffectMs: duration,
      };
    });
  }

  render() {
    this.tasks.forEach((task) => {
      const panel = this.elements.get(task.id);
      if (!panel) {
        return;
      }

      const percent = Math.round(task.progress * 100);
      const status = getTaskStatus(task.progress);
      panel.dataset.status = status;
      panel.classList.toggle("task-panel--pulse", task.pulse > 0);
      panel.style.setProperty("--task-progress", `${percent}%`);
      panel.querySelector(".task-state").textContent = formatTaskStatus(task, status);
      panel.querySelector(".task-meter").setAttribute("aria-valuenow", String(percent));
    });
  }
}

class EventManager {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.active = null;
    this.nextTimer = 17400;
    this.lastEventId = null;
  }

  reset() {
    this.active = null;
    this.nextTimer = 17600;
    this.lastEventId = null;
  }

  update(deltaMs, elapsedMs, taskManager) {
    if (this.active) {
      this.active.remaining -= deltaMs;

      if (this.active.remaining <= 0) {
        this.active.definition.afterEffects?.forEach((effect) => {
          taskManager.applyAfterEffect(effect.taskId, effect.multiplier, effect.duration);
        });
        const finished = this.active.definition;
        this.active = null;
        this.nextTimer = getEventDelay(elapsedMs, this.rng);
        return { started: null, finished };
      }

      return { started: null, finished: null };
    }

    this.nextTimer -= deltaMs;

    if (this.nextTimer <= 0 && elapsedMs > 14000) {
      const definition = this.chooseEvent();
      const [minDuration, maxDuration] = definition.durationRange;
      this.active = {
        definition,
        remaining: randomBetween(minDuration, maxDuration, this.rng),
      };
      this.lastEventId = definition.id;
      definition.nudges?.forEach((nudge) => taskManager.nudge(nudge.taskId, nudge.progress));
      return { started: definition, finished: null };
    }

    return { started: null, finished: null };
  }

  chooseEvent() {
    const options = EVENT_DEFINITIONS.filter((event) => event.id !== this.lastEventId);
    return chooseRandom(options, this.rng);
  }

  getMultipliers() {
    return this.active?.definition.effects ?? {};
  }
}

class UI {
  constructor() {
    this.time = document.querySelector("#time-value");
    this.level = document.querySelector("#level-value");
    this.lifeHud = document.querySelector("#life-hud");
    this.lifeIconContainer = document.querySelector(".life-icons");
    this.lifeIcons = Array.from(document.querySelectorAll(".life-icon"));
    this.syncLifeIcons(MAX_OBSTACLE_LIVES);
    this.chaos = document.querySelector("#chaos-fill");
    this.chaosValue = document.querySelector("#chaos-value");
    this.eventBanner = document.querySelector("#event-banner");
    this.eventIcon = document.querySelector("#event-icon");
    this.eventName = document.querySelector("#event-name");
    this.eventText = document.querySelector("#event-text");
    this.levelBanner = document.querySelector("#level-banner");
    this.levelBannerValue = document.querySelector("#level-banner-value");
    this.powerUpBadge = document.querySelector("#powerup-badge");
    this.powerUpTime = document.querySelector("#powerup-time");
    this.startButton = document.querySelector("#start-button");
    this.pauseButton = document.querySelector("#pause-button");
    this.restartButton = document.querySelector("#restart-button");
    this.tutorial = document.querySelector("#tutorial-overlay");
    this.tutorialButton = document.querySelector("#tutorial-button");
    this.gameOver = document.querySelector("#game-over-overlay");
    this.gameOverReason = document.querySelector("#game-over-reason");
    this.finalTime = document.querySelector("#final-time");
    this.finalLevel = document.querySelector("#final-level");
    this.playAgainButton = document.querySelector("#play-again-button");
    this.completion = document.querySelector("#completion-overlay");
    this.completionTime = document.querySelector("#completion-time");
    this.completionButton = document.querySelector("#completion-button");
    this.mobileControls = document.querySelector("#mobile-controls");
    this.mobileJumpButton = document.querySelector("[data-mobile-action='jump']");
    this.mobileDuckButton = document.querySelector("[data-mobile-action='duck']");
    this.mobileTaskButtons = Array.from(document.querySelectorAll("[data-mobile-task]"));
  }

  renderStatus(game) {
    this.time.textContent = formatTime(game.elapsedMs);
    this.level.textContent = `${game.level}/${MAX_LEVEL}`;
    this.syncLifeIcons(MAX_OBSTACLE_LIVES);
    this.lifeIcons.forEach((icon, index) => {
      const isLost = index >= game.obstacleLives;
      icon.classList.toggle("life-icon--lost", isLost);
    });
    this.chaos.style.width = `${clamp(game.chaos, 0, MAX_CHAOS)}%`;
    this.chaos.dataset.level = game.chaos >= 76 ? "high" : game.chaos >= 42 ? "medium" : "low";
    this.chaosValue.textContent = `${Math.round(clamp(game.chaos, 0, MAX_CHAOS))}%`;
    this.pauseButton.disabled = game.state !== "running" && game.state !== "paused";
    this.pauseButton.querySelector("span").textContent = game.state === "paused" ? "Resume" : "Pause";
    this.startButton.querySelector("span").textContent = game.state === "ready" ? "Start" : "Restart";
    this.startButton.dataset.mode = game.state === "ready" ? "start" : "restart";
    this.startButton.hidden = game.state !== "ready";
    this.restartButton.hidden = game.state === "ready";
    this.mobileControls.dataset.state = game.state;
    this.powerUpBadge.hidden = game.slowTimerMs <= 0;
    this.powerUpTime.textContent = `${Math.ceil(game.slowTimerMs / 1000)}s`;
  }

  syncLifeIcons(maxLives) {
    while (this.lifeIcons.length < maxLives) {
      const icon = document.createElement("span");
      icon.className = "life-icon";
      icon.setAttribute("aria-hidden", "true");
      this.lifeIconContainer.append(icon);
      this.lifeIcons.push(icon);
    }

    while (this.lifeIcons.length > maxLives) {
      this.lifeIcons.pop()?.remove();
    }

    this.lifeIcons.forEach((icon, index) => {
      icon.dataset.life = String(index + 1);
    });
  }

  showEvent(definition) {
    if (!definition) {
      this.eventBanner.hidden = true;
      this.eventBanner.classList.remove("event-banner--active");
      return;
    }

    this.eventIcon.textContent = definition.icon;
    this.eventName.textContent = definition.name;
    this.eventText.textContent = definition.text;
    this.eventBanner.hidden = false;
    this.eventBanner.classList.remove("event-banner--active");
    window.requestAnimationFrame(() => this.eventBanner.classList.add("event-banner--active"));
  }

  showTutorial(show) {
    this.tutorial.hidden = !show;
  }

  showGameOver({ reason, elapsedMs }) {
    this.gameOverReason.textContent = reason;
    this.finalTime.textContent = formatTime(elapsedMs);
    this.finalLevel.textContent = String(getDifficultyLevel(elapsedMs));
    this.gameOver.hidden = false;
  }

  hideGameOver() {
    this.gameOver.hidden = true;
  }

  showCompletion({ elapsedMs }) {
    this.completionTime.textContent = formatTime(elapsedMs);
    this.completion.hidden = false;
  }

  hideCompletion() {
    this.completion.hidden = true;
  }

  flashLifeLoss() {
    this.lifeHud.classList.remove("life-hud--loss");
    window.requestAnimationFrame(() => {
      this.lifeHud.classList.add("life-hud--loss");
      window.setTimeout(() => this.lifeHud.classList.remove("life-hud--loss"), 520);
    });
  }

  flashLifeGain() {
    this.lifeHud.classList.remove("life-hud--gain");
    window.requestAnimationFrame(() => {
      this.lifeHud.classList.add("life-hud--gain");
      window.setTimeout(() => this.lifeHud.classList.remove("life-hud--gain"), 620);
    });
  }

  showLevelUp(level) {
    this.levelBannerValue.textContent = `Level ${level}`;
    this.levelBanner.hidden = false;
    this.levelBanner.classList.remove("level-banner--active");
    window.requestAnimationFrame(() => {
      this.levelBanner.classList.add("level-banner--active");
      window.setTimeout(() => {
        this.levelBanner.classList.remove("level-banner--active");
        this.levelBanner.hidden = true;
      }, 1800);
    });
  }
}

class Game {
  constructor() {
    this.stage = document.querySelector("#stage");
    this.runner = new Runner(document.querySelector("#runner"), this.stage);
    this.audio = new AudioManager();
    this.ui = new UI();
    this.taskManager = new PuffinTaskManager(document.querySelector("#task-row"));
    this.platformManager = new PlatformManager(document.querySelector("#platform-layer"), this.stage);
    this.powerUpManager = new PowerUpManager(document.querySelector("#powerup-layer"), this.stage);
    this.obstacleManager = new ObstacleManager(document.querySelector("#obstacle-layer"), this.stage);
    this.eventManager = new EventManager();
    this.state = "ready";
    this.elapsedMs = 0;
    this.level = 1;
    this.score = 0;
    this.chaos = 0;
    this.slowTimerMs = 0;
    this.routeSpeed = getSpeed(0);
    this.obstacleLives = STARTING_OBSTACLE_LIVES;
    this.obstacleGraceMs = 0;
    this.lastTime = 0;
    this.animationId = null;
    this.survivalScoreBank = 0;
  }

  boot() {
    this.seedLeaves();
    this.bindControls();
    this.taskManager.render();
    this.ui.renderStatus(this);
    const forceTutorial = new URLSearchParams(window.location.search).has("tutorial");
    this.ui.showTutorial(forceTutorial || !this.hasSeenTutorial());
    window.addEventListener("resize", () => this.runner.updateLayout());
  }

  hasSeenTutorial() {
    try {
      return localStorage.getItem(TUTORIAL_KEY) === "true";
    } catch {
      return false;
    }
  }

  rememberTutorialSeen() {
    try {
      localStorage.setItem(TUTORIAL_KEY, "true");
    } catch {
      // Storage can be unavailable in some browser privacy modes; the route should still begin.
    }
  }

  bindControls() {
    this.ui.startButton.addEventListener("click", (event) => {
      event.preventDefault();
      void this.startOrRestart();
    });
    this.ui.restartButton.addEventListener("click", (event) => {
      event.preventDefault();
      void this.restart();
    });
    this.ui.pauseButton.addEventListener("click", (event) => {
      event.preventDefault();
      this.togglePause();
    });
    this.ui.playAgainButton.addEventListener("click", (event) => {
      event.preventDefault();
      void this.restart();
    });
    this.ui.completionButton.addEventListener("click", (event) => {
      event.preventDefault();
      void this.restart();
    });
    this.ui.tutorialButton.addEventListener("click", (event) => {
      event.preventDefault();
      void this.beginRouteFromTutorial();
    });
    document.querySelector("#task-row").addEventListener("click", (event) => {
      const panel = event.target.closest("[data-task]");
      if (!panel) {
        return;
      }

      const task = this.taskManager.tasks.find((candidate) => candidate.id === panel.dataset.task);
      if (task) {
        this.completeTask(task.key);
      }
    });

    this.stage.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      event.preventDefault();
      void this.handleJumpInput();
    });

    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
    window.addEventListener("keyup", (event) => {
      if (event.code === "ArrowDown") {
        this.stopDuckInput();
      }
    });

    this.bindMobileControls();
  }

  bindMobileControls() {
    if (!this.ui.mobileControls) {
      return;
    }

    this.ui.mobileControls.addEventListener("contextmenu", (event) => event.preventDefault());

    this.bindInstantTouchButton(this.ui.mobileJumpButton, () => this.handleJumpInput());

    this.ui.mobileTaskButtons.forEach((button) => {
      this.bindInstantTouchButton(button, () => this.completeTask(button.dataset.mobileTask));
    });

    const duckButton = this.ui.mobileDuckButton;
    if (!duckButton) {
      return;
    }

    duckButton.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      duckButton.setPointerCapture?.(event.pointerId);
      duckButton.classList.add("mobile-control--active");
      duckButton.setAttribute("aria-pressed", "true");
      void this.startDuckInput();
    });

    const releaseDuck = () => {
      duckButton.classList.remove("mobile-control--active");
      duckButton.setAttribute("aria-pressed", "false");
      this.stopDuckInput();
    };

    duckButton.addEventListener("pointerup", releaseDuck);
    duckButton.addEventListener("pointercancel", releaseDuck);
    duckButton.addEventListener("lostpointercapture", releaseDuck);
    duckButton.addEventListener("blur", releaseDuck);
    duckButton.addEventListener("click", (event) => {
      if (event.detail === 0) {
        event.preventDefault();
        void this.startDuckInput();
        window.setTimeout(() => this.stopDuckInput(), 180);
      }
    });
  }

  bindInstantTouchButton(button, action) {
    if (!button) {
      return;
    }

    let lastPointerActivation = 0;

    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      lastPointerActivation = performance.now();
      button.classList.add("mobile-control--active");
      window.setTimeout(() => button.classList.remove("mobile-control--active"), 140);
      action();
    });

    button.addEventListener("click", (event) => {
      if (performance.now() - lastPointerActivation < 360) {
        return;
      }

      event.preventDefault();
      action();
    });
  }

  async startOrRestart() {
    if (this.state === "ready") {
      await this.start();
      return;
    }

    await this.restart();
  }

  async start() {
    if (this.state !== "ready") {
      return;
    }

    this.state = "running";
    this.rememberTutorialSeen();
    this.ui.showTutorial(false);
    this.ui.renderStatus(this);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
    await this.audio.unlock();
  }

  async beginRouteFromTutorial() {
    this.rememberTutorialSeen();
    this.ui.showTutorial(false);

    if (this.state === "ready") {
      await this.start();
      return;
    }

    if (this.state === "paused") {
      this.togglePause();
      return;
    }

    if (this.state === "game-over" || this.state === "complete") {
      await this.restart();
      return;
    }

    this.ui.renderStatus(this);
  }

  async restart() {
    await this.audio.unlock();
    this.cancelLoop();
    this.elapsedMs = 0;
    this.level = 1;
    this.score = 0;
    this.chaos = 0;
    this.slowTimerMs = 0;
    this.routeSpeed = getSpeed(0);
    this.obstacleLives = STARTING_OBSTACLE_LIVES;
    this.obstacleGraceMs = 0;
    this.survivalScoreBank = 0;
    this.state = "ready";
    this.runner.reset();
    this.taskManager.reset();
    this.platformManager.reset();
    this.powerUpManager.reset();
    this.obstacleManager.reset();
    this.eventManager.reset();
    this.ui.hideGameOver();
    this.ui.hideCompletion();
    this.ui.showEvent(null);
    this.ui.renderStatus(this);
    await this.start();
  }

  togglePause() {
    if (this.state === "ready") {
      this.start();
      return;
    }

    if (this.state === "game-over" || this.state === "complete") {
      return;
    }

    if (this.state === "paused") {
      this.state = "running";
      this.lastTime = performance.now();
      this.loop(this.lastTime);
    } else {
      this.state = "paused";
      this.cancelLoop();
    }

    this.ui.renderStatus(this);
  }

  handleKeyDown(event) {
    if (event.repeat && event.code !== "ArrowDown") {
      return;
    }

    if (event.key === "Enter") {
      if (this.state === "game-over" || this.state === "complete") {
        event.preventDefault();
        this.restart();
      }
      return;
    }

    if (event.code === "Space" || event.code === "ArrowUp") {
      event.preventDefault();
      void this.handleJumpInput();
      return;
    }

    if (event.code === "ArrowDown") {
      event.preventDefault();
      void this.startDuckInput();
      return;
    }

    if (event.key >= "1" && event.key <= "3") {
      event.preventDefault();
      this.completeTask(event.key);
      return;
    }

    if (event.key.toLowerCase() === "p" || event.key === "Escape") {
      event.preventDefault();
      this.togglePause();
    }
  }

  async handleJumpInput() {
    if (this.state === "ready") {
      await this.start();
    }

    if (this.state === "running" && this.runner.jump()) {
      this.audio.playJump();
    }
  }

  async startDuckInput() {
    if (this.state === "ready") {
      await this.start();
    }

    if (this.state === "running") {
      this.runner.setDucking(true);
    }
  }

  stopDuckInput() {
    this.runner.setDucking(false);
  }

  completeTask(key) {
    if (this.state === "ready") {
      this.start();
    }

    if (this.state !== "running") {
      return;
    }

    const result = this.taskManager.completeByKey(key);
    if (!result) {
      return;
    }

    this.score += result.score;
    this.chaos = clamp(this.chaos - CHAOS_REDUCTION_PER_TASK, 0, MAX_CHAOS);
    this.audio.playTask();
    this.taskManager.render();
    this.ui.renderStatus(this);
  }

  loop(time) {
    if (this.state !== "running") {
      return;
    }

    const deltaMs = Math.min(26, time - this.lastTime);
    this.lastTime = time;
    this.update(deltaMs);
    this.animationId = window.requestAnimationFrame((nextTime) => this.loop(nextTime));
  }

  update(deltaMs) {
    this.elapsedMs += deltaMs;
    this.obstacleGraceMs = Math.max(0, this.obstacleGraceMs - deltaMs);
    this.slowTimerMs = Math.max(0, this.slowTimerMs - deltaMs);

    const nextLevel = getDifficultyLevel(this.elapsedMs);
    if (nextLevel > this.level) {
      this.level = nextLevel;
      this.score += 120 + nextLevel * 30;
      this.audio.playLevelUp();
      this.ui.showLevelUp(nextLevel);
    }

    if (this.elapsedMs >= SHIFT_COMPLETE_MS) {
      this.completeShift();
      return;
    }

    const targetSpeed = getSpeed(this.elapsedMs) * (this.slowTimerMs > 0 ? FISH_SLOW_MULTIPLIER : 1);
    const speedEase = 1 - Math.exp(-deltaMs / SPEED_EASE_MS);
    this.routeSpeed += (targetSpeed - this.routeSpeed) * speedEase;
    const speed = this.routeSpeed;
    const level = this.level;

    this.score += deltaMs * 0.012;
    this.survivalScoreBank += deltaMs;

    if (this.survivalScoreBank >= 5000) {
      this.score += 18 + level * 2;
      this.survivalScoreBank = 0;
    }

    const spawnedPlatforms = this.platformManager.update(
      deltaMs,
      this.elapsedMs,
      speed,
      this.obstacleManager.obstacles,
      this.powerUpManager.getRouteItems(),
    );
    spawnedPlatforms.forEach((platform) => {
      if (platform.hasObstacle) {
        this.obstacleManager.spawnOnPlatform(platform);
      }
    });

    const runnerPhysicsScale = this.slowTimerMs > 0 ? FISH_SLOW_MULTIPLIER : 1;
    this.runner.update(deltaMs, this.platformManager.platforms, runnerPhysicsScale);

    const powerUpResult = this.powerUpManager.update(
      deltaMs,
      this.elapsedMs,
      speed,
      this.runner.getCollisionBox(),
      this.platformManager.platforms,
      this.obstacleManager.obstacles,
    );

    if (powerUpResult.collected > 0) {
      this.slowTimerMs = FISH_SLOW_DURATION_MS;
      this.score += 85 * powerUpResult.collected;
      this.audio.playPowerUp();
    }

    if (powerUpResult.extraLives > 0) {
      const previousLives = this.obstacleLives;
      this.obstacleLives = clamp(
        this.obstacleLives + powerUpResult.extraLives,
        0,
        MAX_OBSTACLE_LIVES,
      );
      const gainedLives = this.obstacleLives - previousLives;

      if (gainedLives > 0) {
        this.audio.playExtraLife();
        this.ui.flashLifeGain();
      }
    }

    const eventChange = this.eventManager.update(deltaMs, this.elapsedMs, this.taskManager);
    if (eventChange.started) {
      this.audio.playEvent();
      this.ui.showEvent(eventChange.started);
    } else if (eventChange.finished) {
      this.ui.showEvent(null);
    }

    const neglected = this.taskManager.update(
      deltaMs,
      this.elapsedMs,
      this.eventManager.getMultipliers(),
    );

    if (neglected.length > 0) {
      this.score -= neglected.length * 38;
      this.chaos = clamp(
        this.chaos + neglected.length * CHAOS_PER_NEGLECTED_TASK,
        0,
        MAX_CHAOS,
      );
      this.audio.playNeglect();
    }

    if (this.chaos >= MAX_CHAOS) {
      this.endGame("The Puffin Post office reached full chaos after too many missed stations.");
      return;
    }

    const obstacleResult = this.obstacleManager.update(
      deltaMs,
      this.elapsedMs,
      speed,
      this.runner.getCollisionBox(),
      this.platformManager.platforms,
      this.powerUpManager.getRouteItems(),
    );

    if (obstacleResult.avoidedScore > 0) {
      this.score += obstacleResult.avoidedScore;
      if (obstacleResult.avoidedScore >= 18) {
        this.audio.playPoint();
      }
    }

    if (obstacleResult.hit) {
      this.handleObstacleHit(obstacleResult.hit);
      return;
    }

    this.taskManager.render();
    this.ui.renderStatus(this);
  }

  handleObstacleHit(obstacle) {
    if (this.obstacleGraceMs > 0) {
      return;
    }

    this.obstacleGraceMs = OBSTACLE_HIT_GRACE_MS;
    this.obstacleLives -= 1;
    this.score -= 42;
    this.runner.flashHit();
    this.obstacleManager.removeObstacle(obstacle);
    this.audio.playLifeLost();
    this.ui.flashLifeLoss();

    if (this.obstacleLives <= 0) {
      this.endGame(`The apprentice puffin ran out of route lives after hitting a ${obstacle.definition.label}.`, {
        skipCollisionSound: false,
      });
      return;
    }

    this.ui.renderStatus(this);
  }

  endGame(reason, options = {}) {
    this.state = "game-over";
    this.cancelLoop();
    this.runner.setDucking(false);
    if (!options.skipCollisionSound) {
      this.audio.playCollision();
    }
    this.score = Math.max(0, Math.round(this.score));
    this.ui.renderStatus(this);
    this.ui.showGameOver({
      reason,
      elapsedMs: this.elapsedMs,
    });
  }

  completeShift() {
    this.state = "complete";
    this.elapsedMs = SHIFT_COMPLETE_MS;
    this.level = MAX_LEVEL;
    this.cancelLoop();
    this.runner.setDucking(false);
    this.ui.showEvent(null);
    this.score = Math.max(0, Math.round(this.score + 600));
    this.ui.renderStatus(this);
    this.audio.playEvent();
    this.audio.playLevelUp();
    this.ui.showCompletion({ elapsedMs: this.elapsedMs });
  }

  cancelLoop() {
    if (this.animationId !== null) {
      window.cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  seedLeaves() {
    const layer = document.querySelector("#leaf-layer");
    const fragment = document.createDocumentFragment();

    for (let index = 0; index < 32; index += 1) {
      const leaf = document.createElement("span");
      leaf.style.left = `${randomBetween(0, 100)}%`;
      leaf.style.top = `${randomBetween(4, 78)}%`;
      leaf.style.animationDelay = `${randomBetween(-14, 0)}s`;
      leaf.style.animationDuration = `${randomBetween(9, 18)}s`;
      leaf.style.setProperty("--leaf-tilt", `${randomBetween(-28, 28)}deg`);
      fragment.append(leaf);
    }

    layer.append(fragment);
  }
}

function formatTaskStatus(task, status) {
  if (task.states?.[status]) {
    return task.states[status];
  }

  switch (status) {
    case "critical":
      return "Critical";
    case "urgent":
      return "Urgent";
    case "ready":
      return "Ready";
    default:
      return "Calm";
  }
}

const game = new Game();
game.boot();
