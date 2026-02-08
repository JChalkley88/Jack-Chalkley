// ============================================================
// PAC-MAN — Complete Browser Game
// ============================================================

(() => {
    "use strict";

    // ── Constants ──────────────────────────────────────────────
    const TILE = 16;
    const COLS = 28;
    const ROWS = 31;
    const WIDTH = COLS * TILE;
    const HEIGHT = ROWS * TILE;
    const FPS = 60;
    const DOT_SCORE = 10;
    const POWER_SCORE = 50;
    const GHOST_SCORE_BASE = 200;
    const FRUIT_SCORE = 100;
    const EXTRA_LIFE_SCORE = 10000;

    const Direction = { NONE: -1, UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3 };
    const DX = [0, 0, -1, 1];
    const DY = [-1, 1, 0, 0];
    const OPPOSITE = [1, 0, 3, 2];

    const GhostMode = { SCATTER: 0, CHASE: 1, FRIGHTENED: 2, EATEN: 3 };

    // ── Maze Layout ───────────────────────────────────────────
    // 0=empty  1=wall  2=dot  3=power pellet  4=ghost house  5=gate  6=tunnel
    const MAZE_TEMPLATE = [
        "1111111111111111111111111111",
        "1222222222222112222222222221",
        "1211112111112112111121111121",
        "1311112111112112111121111131",
        "1211112111112112111121111121",
        "1222222222222222222222222221",
        "1211112112111111211211112121",
        "1211112112111111211211112121",
        "1222222112222112222112222221",
        "1111112111110110111121111121",
        "0000012111110110111121000000",
        "1111112110000000011211111111",
        "0000012110144441011210000000",
        "6666612000144441002126666666",
        "0000012110144441011210000000",
        "1111112110000000011211111111",
        "0000012110111111011210000000",
        "1111112110111111011211111111",
        "1222222222222112222222222221",
        "1211112111112112111121111121",
        "1211112111112112111121111121",
        "1322112222222002222221122231",
        "1112112112111111211211211121",
        "1112112112111111211211211121",
        "1222222212222112222122222221",
        "1211111111112112111111111121",
        "1211111111112112111111111121",
        "1222222222222222222222222221",
        "1111111111111111111111111111",
        "0000000000000000000000000000",
        "0000000000000000000000000000",
    ];

    function parseMaze() {
        const maze = [];
        for (let r = 0; r < ROWS; r++) {
            maze[r] = [];
            for (let c = 0; c < COLS; c++) {
                maze[r][c] = parseInt(MAZE_TEMPLATE[r][c], 10);
            }
        }
        return maze;
    }

    // ── Canvas Setup ──────────────────────────────────────────
    const canvas = document.getElementById("game-canvas");
    const ctx = canvas.getContext("2d");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;

    // ── DOM Elements ──────────────────────────────────────────
    const scoreEl = document.getElementById("score");
    const highScoreEl = document.getElementById("high-score");
    const livesEl = document.getElementById("lives");
    const levelEl = document.getElementById("level");
    const overlay = document.getElementById("overlay");
    const gameOverOverlay = document.getElementById("game-over-overlay");
    const finalScoreEl = document.getElementById("final-score");

    // ── Audio (Web Audio API tiny synth) ──────────────────────
    let audioCtx = null;
    function ensureAudio() {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }

    function playSound(freq, duration, type = "square", volume = 0.1) {
        try {
            ensureAudio();
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
            gain.gain.setValueAtTime(volume, audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start();
            osc.stop(audioCtx.currentTime + duration);
        } catch (_) { /* audio not available */ }
    }

    function sfxChomp() { playSound(200 + Math.random() * 200, 0.08); }
    function sfxPower() { playSound(100, 0.3, "sawtooth", 0.12); }
    function sfxEatGhost() { playSound(600, 0.2, "triangle", 0.15); }
    function sfxDeath() {
        for (let i = 0; i < 8; i++) {
            setTimeout(() => playSound(400 - i * 40, 0.15, "sawtooth", 0.1), i * 100);
        }
    }
    function sfxExtraLife() {
        [523, 659, 784, 1047].forEach((f, i) => {
            setTimeout(() => playSound(f, 0.15, "triangle", 0.12), i * 80);
        });
    }

    // ── Game State ────────────────────────────────────────────
    let maze, pacman, ghosts, score, highScore, lives, level;
    let totalDots, dotsEaten, ghostsEatenCombo;
    let frightenedTimer, modeTimer, modeIndex;
    let gameState; // "menu", "playing", "dying", "levelComplete", "gameOver"
    let frameCount, animTimer;
    let fruitActive, fruitTimer, fruitPos;

    highScore = parseInt(localStorage.getItem("pacman-highscore") || "0", 10);
    highScoreEl.textContent = highScore;

    // Mode timing: [scatter, chase] pairs in frames (at 60fps)
    const MODE_TIMINGS = [
        [420, 1200], // 7s scatter, 20s chase
        [420, 1200],
        [300, 1200], // 5s scatter, 20s chase
        [300, Infinity],
    ];

    // ── Pac-Man Object ────────────────────────────────────────
    function createPacman() {
        return {
            x: 14, y: 23, dir: Direction.LEFT, nextDir: Direction.LEFT,
            px: 14 * TILE, py: 23 * TILE,
            mouthAngle: 0, mouthDir: 1, speed: 2,
            moving: false,
        };
    }

    // ── Ghost Object ──────────────────────────────────────────
    const GHOST_COLORS = ["#ff0000", "#ffb8ff", "#00ffff", "#ffb852"]; // Blinky, Pinky, Inky, Clyde
    const GHOST_NAMES = ["Blinky", "Pinky", "Inky", "Clyde"];
    const GHOST_SCATTER_TARGETS = [
        { x: 25, y: 0 }, { x: 2, y: 0 }, { x: 27, y: 30 }, { x: 0, y: 30 },
    ];
    const GHOST_HOME = { x: 14, y: 14 };
    const GHOST_START_POS = [
        { x: 14, y: 11 }, { x: 14, y: 14 }, { x: 12, y: 14 }, { x: 16, y: 14 },
    ];
    const GHOST_RELEASE_DOTS = [0, 0, 30, 60];

    function createGhost(index) {
        const start = GHOST_START_POS[index];
        return {
            index,
            x: start.x, y: start.y,
            px: start.x * TILE, py: start.y * TILE,
            dir: Direction.UP,
            mode: index === 0 ? GhostMode.SCATTER : GhostMode.SCATTER,
            color: GHOST_COLORS[index],
            name: GHOST_NAMES[index],
            speed: 1.5,
            inHouse: index !== 0,
            releaseTimer: GHOST_RELEASE_DOTS[index],
            frightenedFlash: false,
        };
    }

    // ── Initialization ────────────────────────────────────────
    function initGame() {
        score = 0;
        lives = 3;
        level = 1;
        gameState = "playing";
        frameCount = 0;
        initLevel();
        updateUI();
    }

    function initLevel() {
        maze = parseMaze();
        pacman = createPacman();
        ghosts = [0, 1, 2, 3].map(createGhost);
        totalDots = 0;
        dotsEaten = 0;
        ghostsEatenCombo = 0;
        frightenedTimer = 0;
        modeIndex = 0;
        modeTimer = MODE_TIMINGS[0][0];
        fruitActive = false;
        fruitTimer = 0;
        fruitPos = { x: 14, y: 17 };
        animTimer = 0;

        for (let r = 0; r < ROWS; r++) {
            for (let c = 0; c < COLS; c++) {
                if (maze[r][c] === 2 || maze[r][c] === 3) totalDots++;
            }
        }
        levelEl.textContent = level;
    }

    function resetAfterDeath() {
        pacman = createPacman();
        ghosts = [0, 1, 2, 3].map(createGhost);
        frightenedTimer = 0;
        modeIndex = 0;
        modeTimer = MODE_TIMINGS[0][0];
        ghostsEatenCombo = 0;
        animTimer = 0;
    }

    // ── Maze Helpers ──────────────────────────────────────────
    function isWalkable(tx, ty, isGhost, ghostMode) {
        if (ty < 0 || ty >= ROWS) return false;
        // Tunnel wrapping
        if (tx < 0 || tx >= COLS) {
            return maze[ty] && (maze[ty][((tx % COLS) + COLS) % COLS] === 6 || maze[ty][((tx % COLS) + COLS) % COLS] === 0);
        }
        const tile = maze[ty][tx];
        if (tile === 1) return false;
        if (tile === 5) return isGhost;
        if (tile === 4 && !isGhost) return false;
        if (tile === 4 && isGhost && ghostMode !== GhostMode.EATEN) {
            return ghostMode === GhostMode.SCATTER || ghostMode === GhostMode.CHASE ? false : true;
        }
        return true;
    }

    function canGhostMove(tx, ty, ghost) {
        if (ty < 0 || ty >= ROWS) return false;
        if (tx < 0 || tx >= COLS) {
            const wrappedX = ((tx % COLS) + COLS) % COLS;
            return maze[ty] && (maze[ty][wrappedX] === 6 || maze[ty][wrappedX] === 0);
        }
        const tile = maze[ty][tx];
        if (tile === 1) return false;
        if (tile === 5) return ghost.mode === GhostMode.EATEN || ghost.inHouse;
        if (tile === 4) return ghost.mode === GhostMode.EATEN || ghost.inHouse;
        return true;
    }

    // ── Movement ──────────────────────────────────────────────
    function updatePacman() {
        // Try to turn
        const ntx = pacman.x + DX[pacman.nextDir];
        const nty = pacman.y + DY[pacman.nextDir];
        if (pacman.nextDir !== Direction.NONE && isWalkable(ntx, nty, false, null)) {
            pacman.dir = pacman.nextDir;
        }

        // Move in current direction
        const tx = pacman.x + DX[pacman.dir];
        const ty = pacman.y + DY[pacman.dir];
        if (isWalkable(tx, ty, false, null)) {
            pacman.moving = true;
            pacman.px += DX[pacman.dir] * pacman.speed;
            pacman.py += DY[pacman.dir] * pacman.speed;

            // Snap to grid
            const targetX = pacman.x * TILE + DX[pacman.dir] * TILE;
            const targetY = pacman.y * TILE + DY[pacman.dir] * TILE;
            if (pacman.dir === Direction.RIGHT && pacman.px >= targetX ||
                pacman.dir === Direction.LEFT && pacman.px <= targetX ||
                pacman.dir === Direction.DOWN && pacman.py >= targetY ||
                pacman.dir === Direction.UP && pacman.py <= targetY) {
                pacman.x += DX[pacman.dir];
                pacman.y += DY[pacman.dir];
                pacman.px = pacman.x * TILE;
                pacman.py = pacman.y * TILE;
            }
        } else {
            pacman.moving = false;
            pacman.px = pacman.x * TILE;
            pacman.py = pacman.y * TILE;
        }

        // Tunnel wrap
        if (pacman.x < 0) { pacman.x = COLS - 1; pacman.px = pacman.x * TILE; }
        if (pacman.x >= COLS) { pacman.x = 0; pacman.px = 0; }

        // Eat dots
        const tile = maze[pacman.y] && maze[pacman.y][pacman.x];
        if (tile === 2) {
            maze[pacman.y][pacman.x] = 0;
            score += DOT_SCORE;
            dotsEaten++;
            sfxChomp();
        } else if (tile === 3) {
            maze[pacman.y][pacman.x] = 0;
            score += POWER_SCORE;
            dotsEaten++;
            activateFrightened();
            sfxPower();
        }

        // Fruit
        if (fruitActive && pacman.x === fruitPos.x && pacman.y === fruitPos.y) {
            score += FRUIT_SCORE * level;
            fruitActive = false;
            playSound(800, 0.15, "triangle", 0.12);
        }

        // Fruit spawn
        if (!fruitActive && (dotsEaten === 70 || dotsEaten === 170)) {
            fruitActive = true;
            fruitTimer = 600; // 10 seconds
        }

        // Check extra life
        if (score >= EXTRA_LIFE_SCORE && score - DOT_SCORE < EXTRA_LIFE_SCORE) {
            lives++;
            sfxExtraLife();
        }

        // Level complete
        if (dotsEaten >= totalDots) {
            gameState = "levelComplete";
            animTimer = 120;
        }

        // Mouth animation
        pacman.mouthAngle += 0.15 * pacman.mouthDir;
        if (pacman.mouthAngle > 0.8) pacman.mouthDir = -1;
        if (pacman.mouthAngle < 0.05) pacman.mouthDir = 1;
    }

    // ── Ghost AI ──────────────────────────────────────────────
    function getGhostTarget(ghost) {
        if (ghost.mode === GhostMode.SCATTER) {
            return GHOST_SCATTER_TARGETS[ghost.index];
        }
        if (ghost.mode === GhostMode.FRIGHTENED) {
            return { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) };
        }
        if (ghost.mode === GhostMode.EATEN) {
            return GHOST_HOME;
        }
        // Chase mode targets
        switch (ghost.index) {
            case 0: // Blinky — target pacman directly
                return { x: pacman.x, y: pacman.y };
            case 1: // Pinky — target 4 tiles ahead of pacman
                return {
                    x: pacman.x + DX[pacman.dir] * 4,
                    y: pacman.y + DY[pacman.dir] * 4,
                };
            case 2: // Inky — complex targeting using Blinky's position
            {
                const blinky = ghosts[0];
                const ahead = {
                    x: pacman.x + DX[pacman.dir] * 2,
                    y: pacman.y + DY[pacman.dir] * 2,
                };
                return {
                    x: ahead.x + (ahead.x - blinky.x),
                    y: ahead.y + (ahead.y - blinky.y),
                };
            }
            case 3: // Clyde — chase if far, scatter if close
            {
                const dist = Math.abs(ghost.x - pacman.x) + Math.abs(ghost.y - pacman.y);
                if (dist > 8) return { x: pacman.x, y: pacman.y };
                return GHOST_SCATTER_TARGETS[3];
            }
            default:
                return { x: pacman.x, y: pacman.y };
        }
    }

    function distSq(ax, ay, bx, by) {
        return (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
    }

    function updateGhost(ghost) {
        // Release from house
        if (ghost.inHouse) {
            if (dotsEaten >= ghost.releaseTimer) {
                ghost.inHouse = false;
                ghost.x = 14;
                ghost.y = 11;
                ghost.px = ghost.x * TILE;
                ghost.py = ghost.y * TILE;
                ghost.dir = Direction.LEFT;
            } else {
                // Bob up and down in house
                ghost.py += Math.sin(frameCount * 0.1) * 0.5;
                return;
            }
        }

        // Reached home after being eaten
        if (ghost.mode === GhostMode.EATEN && ghost.x === GHOST_HOME.x && ghost.y === GHOST_HOME.y) {
            ghost.mode = getCurrentGlobalMode();
            ghost.speed = getGhostSpeed(ghost);
        }

        const speed = getGhostSpeed(ghost);

        // Move toward next tile
        ghost.px += DX[ghost.dir] * speed;
        ghost.py += DY[ghost.dir] * speed;

        const targetPx = ghost.x * TILE + DX[ghost.dir] * TILE;
        const targetPy = ghost.y * TILE + DY[ghost.dir] * TILE;

        let arrivedAtTile = false;
        if ((ghost.dir === Direction.RIGHT && ghost.px >= targetPx) ||
            (ghost.dir === Direction.LEFT && ghost.px <= targetPx) ||
            (ghost.dir === Direction.DOWN && ghost.py >= targetPy) ||
            (ghost.dir === Direction.UP && ghost.py <= targetPy)) {
            ghost.x += DX[ghost.dir];
            ghost.y += DY[ghost.dir];
            ghost.px = ghost.x * TILE;
            ghost.py = ghost.y * TILE;
            arrivedAtTile = true;
        }

        // Tunnel wrap
        if (ghost.x < 0) { ghost.x = COLS - 1; ghost.px = ghost.x * TILE; }
        if (ghost.x >= COLS) { ghost.x = 0; ghost.px = 0; }

        // Choose next direction at each tile
        if (arrivedAtTile) {
            const target = getGhostTarget(ghost);
            let bestDir = ghost.dir;
            let bestDist = Infinity;
            const dirs = [Direction.UP, Direction.LEFT, Direction.DOWN, Direction.RIGHT];

            for (const d of dirs) {
                if (d === OPPOSITE[ghost.dir]) continue; // no reversing
                const nx = ghost.x + DX[d];
                const ny = ghost.y + DY[d];
                if (!canGhostMove(nx, ny, ghost)) continue;
                const dist = distSq(nx, ny, target.x, target.y);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestDir = d;
                }
            }
            ghost.dir = bestDir;
        }
    }

    function getGhostSpeed(ghost) {
        if (ghost.mode === GhostMode.EATEN) return 3;
        if (ghost.mode === GhostMode.FRIGHTENED) return 1;
        // Slightly faster each level
        return Math.min(1.5 + level * 0.1, 2.2);
    }

    function getCurrentGlobalMode() {
        return modeIndex % 2 === 0 ? GhostMode.SCATTER : GhostMode.CHASE;
    }

    function activateFrightened() {
        frightenedTimer = Math.max(300 - level * 30, 60); // Shorter each level
        ghostsEatenCombo = 0;
        for (const g of ghosts) {
            if (g.mode !== GhostMode.EATEN && !g.inHouse) {
                g.mode = GhostMode.FRIGHTENED;
                g.dir = OPPOSITE[g.dir]; // Reverse direction
            }
        }
    }

    // ── Collision Detection ───────────────────────────────────
    function checkCollisions() {
        for (const ghost of ghosts) {
            if (ghost.inHouse) continue;
            const dist = Math.abs(pacman.px - ghost.px) + Math.abs(pacman.py - ghost.py);
            if (dist < TILE * 0.8) {
                if (ghost.mode === GhostMode.FRIGHTENED) {
                    ghost.mode = GhostMode.EATEN;
                    ghostsEatenCombo++;
                    score += GHOST_SCORE_BASE * Math.pow(2, ghostsEatenCombo - 1);
                    sfxEatGhost();
                } else if (ghost.mode !== GhostMode.EATEN) {
                    // Pacman dies
                    gameState = "dying";
                    animTimer = 90;
                    sfxDeath();
                    return;
                }
            }
        }
    }

    // ── Mode Timing ───────────────────────────────────────────
    function updateModes() {
        if (frightenedTimer > 0) {
            frightenedTimer--;
            // Flash warning
            const flash = frightenedTimer < 120 && Math.floor(frightenedTimer / 15) % 2 === 0;
            for (const g of ghosts) {
                if (g.mode === GhostMode.FRIGHTENED) g.frightenedFlash = flash;
            }
            if (frightenedTimer === 0) {
                for (const g of ghosts) {
                    if (g.mode === GhostMode.FRIGHTENED) {
                        g.mode = getCurrentGlobalMode();
                        g.frightenedFlash = false;
                    }
                }
            }
            return;
        }

        modeTimer--;
        if (modeTimer <= 0) {
            modeIndex++;
            const pair = Math.floor(modeIndex / 2);
            const phase = modeIndex % 2;
            if (pair < MODE_TIMINGS.length) {
                modeTimer = MODE_TIMINGS[pair][phase];
                const newMode = getCurrentGlobalMode();
                for (const g of ghosts) {
                    if (g.mode !== GhostMode.EATEN && !g.inHouse) {
                        g.dir = OPPOSITE[g.dir];
                        g.mode = newMode;
                    }
                }
            }
        }
    }

    // ── Rendering ─────────────────────────────────────────────
    function drawMaze() {
        for (let r = 0; r < ROWS; r++) {
            for (let c = 0; c < COLS; c++) {
                const tile = maze[r][c];
                const x = c * TILE;
                const y = r * TILE;
                if (tile === 1) {
                    drawWall(c, r);
                } else if (tile === 2) {
                    ctx.fillStyle = "#ffb8ae";
                    ctx.beginPath();
                    ctx.arc(x + TILE / 2, y + TILE / 2, 2, 0, Math.PI * 2);
                    ctx.fill();
                } else if (tile === 3) {
                    ctx.fillStyle = "#ffb8ae";
                    ctx.beginPath();
                    const pulse = 4 + Math.sin(frameCount * 0.1) * 1;
                    ctx.arc(x + TILE / 2, y + TILE / 2, pulse, 0, Math.PI * 2);
                    ctx.fill();
                } else if (tile === 5) {
                    ctx.fillStyle = "#ffb8ff";
                    ctx.fillRect(x, y + TILE / 2 - 1, TILE, 3);
                }
            }
        }
    }

    function drawWall(c, r) {
        const x = c * TILE;
        const y = r * TILE;
        ctx.fillStyle = "#2121de";
        ctx.fillRect(x, y, TILE, TILE);

        // Inner darkness for 3D effect
        ctx.fillStyle = "#000033";
        const neighbors = {
            up: r > 0 && maze[r - 1][c] === 1,
            down: r < ROWS - 1 && maze[r + 1][c] === 1,
            left: c > 0 && maze[r][c - 1] === 1,
            right: c < COLS - 1 && maze[r][c + 1] === 1,
        };

        const inset = 2;
        if (!neighbors.up) ctx.fillRect(x + inset, y, TILE - inset * 2, inset);
        if (!neighbors.down) ctx.fillRect(x + inset, y + TILE - inset, TILE - inset * 2, inset);
        if (!neighbors.left) ctx.fillRect(x, y + inset, inset, TILE - inset * 2);
        if (!neighbors.right) ctx.fillRect(x + TILE - inset, y + inset, inset, TILE - inset * 2);

        // Rounded-ish corner effect
        if (!neighbors.up && !neighbors.left) ctx.fillRect(x, y, inset, inset);
        if (!neighbors.up && !neighbors.right) ctx.fillRect(x + TILE - inset, y, inset, inset);
        if (!neighbors.down && !neighbors.left) ctx.fillRect(x, y + TILE - inset, inset, inset);
        if (!neighbors.down && !neighbors.right) ctx.fillRect(x + TILE - inset, y + TILE - inset, inset, inset);
    }

    function drawPacman() {
        const cx = pacman.px + TILE / 2;
        const cy = pacman.py + TILE / 2;
        const mouth = pacman.moving ? pacman.mouthAngle : 0.15;
        let startAngle, endAngle;

        switch (pacman.dir) {
            case Direction.RIGHT:
                startAngle = mouth; endAngle = Math.PI * 2 - mouth; break;
            case Direction.LEFT:
                startAngle = Math.PI + mouth; endAngle = Math.PI - mouth; break;
            case Direction.UP:
                startAngle = Math.PI * 1.5 + mouth; endAngle = Math.PI * 1.5 - mouth; break;
            case Direction.DOWN:
                startAngle = Math.PI * 0.5 + mouth; endAngle = Math.PI * 0.5 - mouth; break;
            default:
                startAngle = mouth; endAngle = Math.PI * 2 - mouth;
        }

        ctx.fillStyle = "#ffff00";
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, TILE / 2 + 1, startAngle, endAngle);
        ctx.closePath();
        ctx.fill();
    }

    function drawGhost(ghost) {
        const cx = ghost.px + TILE / 2;
        const cy = ghost.py + TILE / 2;
        const r = TILE / 2 + 1;

        let bodyColor;
        if (ghost.mode === GhostMode.FRIGHTENED) {
            bodyColor = ghost.frightenedFlash ? "#fff" : "#2121de";
        } else if (ghost.mode === GhostMode.EATEN) {
            // Just draw eyes
            drawGhostEyes(cx, cy, ghost.dir);
            return;
        } else {
            bodyColor = ghost.color;
        }

        // Body
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.arc(cx, cy - 2, r, Math.PI, 0);
        ctx.lineTo(cx + r, cy + r - 2);
        // Wavy bottom
        const wave = Math.sin(frameCount * 0.2) * 2;
        for (let i = 0; i < 3; i++) {
            const baseX = cx + r - (i + 1) * (r * 2 / 3);
            ctx.quadraticCurveTo(
                baseX + r / 3, cy + r - 2 + (i % 2 === 0 ? wave + 3 : -wave - 1),
                baseX, cy + r - 2
            );
        }
        ctx.closePath();
        ctx.fill();

        // Eyes
        if (ghost.mode === GhostMode.FRIGHTENED) {
            // Frightened face
            ctx.fillStyle = ghost.frightenedFlash ? "#f00" : "#fff";
            ctx.beginPath();
            ctx.arc(cx - 3, cy - 3, 2, 0, Math.PI * 2);
            ctx.arc(cx + 3, cy - 3, 2, 0, Math.PI * 2);
            ctx.fill();
            // Wavy mouth
            ctx.strokeStyle = ghost.frightenedFlash ? "#f00" : "#fff";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(cx - 5, cy + 3);
            for (let i = 0; i < 5; i++) {
                ctx.lineTo(cx - 5 + i * 2.5, cy + 3 + (i % 2 === 0 ? 0 : 2));
            }
            ctx.stroke();
        } else {
            drawGhostEyes(cx, cy, ghost.dir);
        }
    }

    function drawGhostEyes(cx, cy, dir) {
        // Eye whites
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.ellipse(cx - 4, cy - 3, 3.5, 4.5, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + 4, cy - 3, 3.5, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Pupils (follow direction)
        let px = 0, py = 0;
        if (dir === Direction.LEFT) px = -2;
        else if (dir === Direction.RIGHT) px = 2;
        else if (dir === Direction.UP) py = -2;
        else if (dir === Direction.DOWN) py = 2;

        ctx.fillStyle = "#00f";
        ctx.beginPath();
        ctx.arc(cx - 4 + px, cy - 3 + py, 2, 0, Math.PI * 2);
        ctx.arc(cx + 4 + px, cy - 3 + py, 2, 0, Math.PI * 2);
        ctx.fill();
    }

    function drawFruit() {
        if (!fruitActive) return;
        const cx = fruitPos.x * TILE + TILE / 2;
        const cy = fruitPos.y * TILE + TILE / 2;
        // Draw cherry
        ctx.fillStyle = "#f00";
        ctx.beginPath();
        ctx.arc(cx - 3, cy + 2, 4, 0, Math.PI * 2);
        ctx.arc(cx + 3, cy + 2, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#0a0";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx - 3, cy - 1);
        ctx.quadraticCurveTo(cx, cy - 8, cx + 3, cy - 1);
        ctx.stroke();
    }

    function drawDeathAnimation() {
        const cx = pacman.px + TILE / 2;
        const cy = pacman.py + TILE / 2;
        const progress = 1 - animTimer / 90;
        const angle = progress * Math.PI;

        ctx.fillStyle = "#ffff00";
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, TILE / 2 + 1, angle, Math.PI * 2 - angle);
        ctx.closePath();
        ctx.fill();
    }

    function render() {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        drawMaze();

        if (gameState === "dying") {
            drawDeathAnimation();
            // Still draw ghosts
            for (const g of ghosts) if (!g.inHouse || true) drawGhost(g);
        } else {
            drawPacman();
            for (const g of ghosts) drawGhost(g);
            drawFruit();
        }
    }

    // ── UI Update ─────────────────────────────────────────────
    function updateUI() {
        scoreEl.textContent = score;
        livesEl.textContent = "●".repeat(Math.max(0, lives));
        if (score > highScore) {
            highScore = score;
            highScoreEl.textContent = highScore;
            localStorage.setItem("pacman-highscore", highScore.toString());
        }
    }

    // ── Game Loop ─────────────────────────────────────────────
    function gameLoop() {
        frameCount++;

        if (gameState === "playing") {
            updatePacman();
            for (const g of ghosts) updateGhost(g);
            checkCollisions();
            updateModes();
            if (fruitActive) {
                fruitTimer--;
                if (fruitTimer <= 0) fruitActive = false;
            }
            updateUI();
        } else if (gameState === "dying") {
            animTimer--;
            if (animTimer <= 0) {
                lives--;
                if (lives <= 0) {
                    gameState = "gameOver";
                    finalScoreEl.textContent = score;
                    gameOverOverlay.classList.add("visible");
                } else {
                    resetAfterDeath();
                    gameState = "playing";
                }
                updateUI();
            }
        } else if (gameState === "levelComplete") {
            animTimer--;
            if (animTimer <= 0) {
                level++;
                initLevel();
                pacman.speed = Math.min(2 + level * 0.1, 3);
                gameState = "playing";
                updateUI();
            }
        }

        render();
        requestAnimationFrame(gameLoop);
    }

    // ── Input Handling ────────────────────────────────────────
    document.addEventListener("keydown", (e) => {
        switch (e.key) {
            case "ArrowUp": case "w": case "W":
                pacman.nextDir = Direction.UP; e.preventDefault(); break;
            case "ArrowDown": case "s": case "S":
                pacman.nextDir = Direction.DOWN; e.preventDefault(); break;
            case "ArrowLeft": case "a": case "A":
                pacman.nextDir = Direction.LEFT; e.preventDefault(); break;
            case "ArrowRight": case "d": case "D":
                pacman.nextDir = Direction.RIGHT; e.preventDefault(); break;
        }
    });

    // ── Touch / Swipe Controls (Mobile) ──────────────────────
    let touchStartX = 0, touchStartY = 0;
    canvas.addEventListener("touchstart", (e) => {
        const touch = e.touches[0];
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchmove", (e) => {
        e.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchend", (e) => {
        const touch = e.changedTouches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;
        const minSwipe = 20;
        if (Math.abs(dx) < minSwipe && Math.abs(dy) < minSwipe) return;
        if (Math.abs(dx) > Math.abs(dy)) {
            pacman.nextDir = dx > 0 ? Direction.RIGHT : Direction.LEFT;
        } else {
            pacman.nextDir = dy > 0 ? Direction.DOWN : Direction.UP;
        }
        e.preventDefault();
    }, { passive: false });

    // ── Start / Restart ───────────────────────────────────────
    document.getElementById("start-btn").addEventListener("click", () => {
        overlay.classList.remove("visible");
        initGame();
        gameLoop();
    });

    document.getElementById("restart-btn").addEventListener("click", () => {
        gameOverOverlay.classList.remove("visible");
        initGame();
    });
})();
