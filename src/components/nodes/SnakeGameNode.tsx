import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { type NodeProps } from '@xyflow/react';
import { Gamepad2, Pause, Play, RotateCcw, Trophy } from 'lucide-react';
import { useUpdateNodeData } from './useUpdateNodeData';

type Point = { x: number; y: number };
type Direction = 'up' | 'down' | 'left' | 'right';

const COLOR = '#34d399';
const GRID_SIZE = 16;
const TICK_MS = 135;
const INITIAL_SNAKE: Point[] = [
  { x: 7, y: 8 },
  { x: 6, y: 8 },
  { x: 5, y: 8 },
];
const INITIAL_FOOD: Point = { x: 11, y: 8 };
const DIR_DELTA: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

function samePoint(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

function makeFood(snake: Point[]): Point {
  const occupied = new Set(snake.map((p) => `${p.x}:${p.y}`));
  const free: Point[] = [];
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (!occupied.has(`${x}:${y}`)) free.push({ x, y });
    }
  }
  return free[Math.floor(Math.random() * free.length)] || INITIAL_FOOD;
}

const SnakeGameNode = (props: NodeProps) => {
  const update = useUpdateNodeData(props.id);
  const data = props.data as any;
  const savedBest: number = typeof data?.snakeBestScore === 'number' ? data.snakeBestScore : 0;
  const [snake, setSnake] = useState<Point[]>(INITIAL_SNAKE);
  const [food, setFood] = useState<Point>(INITIAL_FOOD);
  const [direction, setDirection] = useState<Direction>('right');
  const [running, setRunning] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(savedBest);
  const directionRef = useRef<Direction>('right');
  const nextDirectionRef = useRef<Direction>('right');

  useEffect(() => {
    setBestScore((current: number) => Math.max(current, savedBest));
  }, [savedBest]);

  const commitBest = useCallback(
    (nextScore: number) => {
      if (nextScore <= bestScore) return;
      setBestScore(nextScore);
      update({ snakeBestScore: nextScore });
    },
    [bestScore, update],
  );

  const resetGame = useCallback(() => {
    setSnake(INITIAL_SNAKE);
    setFood(makeFood(INITIAL_SNAKE));
    setDirection('right');
    directionRef.current = 'right';
    nextDirectionRef.current = 'right';
    setScore(0);
    setGameOver(false);
    setRunning(false);
  }, []);

  const step = useCallback(() => {
    setSnake((currentSnake) => {
      const nextDirection = nextDirectionRef.current;
      directionRef.current = nextDirection;
      setDirection(nextDirection);
      const delta = DIR_DELTA[nextDirection];
      const head = currentSnake[0];
      const nextHead = { x: head.x + delta.x, y: head.y + delta.y };
      const hitWall = nextHead.x < 0 || nextHead.y < 0 || nextHead.x >= GRID_SIZE || nextHead.y >= GRID_SIZE;
      const hitSelf = currentSnake.some((part, index) => index > 0 && samePoint(part, nextHead));
      if (hitWall || hitSelf) {
        setRunning(false);
        setGameOver(true);
        commitBest(score);
        return currentSnake;
      }

      const ateFood = samePoint(nextHead, food);
      const nextSnake = ateFood ? [nextHead, ...currentSnake] : [nextHead, ...currentSnake.slice(0, -1)];
      if (ateFood) {
        const nextScore = score + 1;
        setScore(nextScore);
        commitBest(nextScore);
        setFood(makeFood(nextSnake));
      }
      return nextSnake;
    });
  }, [commitBest, food, score]);

  useEffect(() => {
    if (!running || gameOver) return undefined;
    const timer = window.setInterval(step, TICK_MS);
    return () => window.clearInterval(timer);
  }, [gameOver, running, step]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keyMap: Record<string, Direction> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      w: 'up',
      W: 'up',
      s: 'down',
      S: 'down',
      a: 'left',
      A: 'left',
      d: 'right',
      D: 'right',
    };
    const next = keyMap[event.key];
    if (next) {
      event.preventDefault();
      event.stopPropagation();
      if (OPPOSITE[directionRef.current] !== next) {
        nextDirectionRef.current = next;
      }
      if (!running && !gameOver) setRunning(true);
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (gameOver) resetGame();
      else setRunning((value) => !value);
    }
  };

  const snakeCells = useMemo(() => new Set(snake.map((part) => `${part.x}:${part.y}`)), [snake]);
  const headKey = `${snake[0].x}:${snake[0].y}`;

  return (
    <div
      className={`relative rounded-xl border-2 transition-all ${props.selected ? 'shadow-2xl' : 'border-white/15 hover:border-white/30'}`}
      style={{
        width: 312,
        background: 'rgba(14,18,24,.94)',
        borderColor: props.selected ? COLOR : undefined,
        boxShadow: props.selected ? `0 0 0 1px ${COLOR}, 0 16px 36px rgba(52,211,153,.18)` : undefined,
        backdropFilter: 'blur(10px)',
      }}
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <div
          className="w-7 h-7 rounded-lg flex items-center justify-center"
          style={{ background: 'rgba(52,211,153,.16)', color: '#6ee7b7', boxShadow: `inset 0 0 0 1px ${COLOR}` }}
        >
          <Gamepad2 size={15} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate">贪吃蛇</div>
          <div className="flex items-center gap-2 text-[10px] text-white/45">
            <span>{running ? 'Playing' : gameOver ? 'Game Over' : 'Ready'}</span>
            <span className="inline-flex items-center gap-1"><Trophy size={10} /> {bestScore}</span>
          </div>
        </div>
        <button
          type="button"
          className="nodrag nopan h-7 w-7 rounded-lg border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white flex items-center justify-center"
          title={running ? '暂停' : '开始'}
          aria-label={running ? '暂停贪吃蛇' : '开始贪吃蛇'}
          onClick={(event) => {
            event.stopPropagation();
            if (gameOver) resetGame();
            else setRunning((value) => !value);
          }}
        >
          {running ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          type="button"
          className="nodrag nopan h-7 w-7 rounded-lg border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white flex items-center justify-center"
          title="重新开始"
          aria-label="重新开始贪吃蛇"
          onClick={(event) => {
            event.stopPropagation();
            resetGame();
          }}
        >
          <RotateCcw size={13} />
        </button>
      </div>

      <div className="p-3 space-y-2 nodrag nopan" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between text-[11px] text-white/60">
          <span>Score {score}</span>
          <span>{direction.toUpperCase()}</span>
        </div>
        <div
          tabIndex={0}
          role="application"
          aria-label="贪吃蛇游戏棋盘"
          title="点击棋盘后使用方向键控制"
          onKeyDown={handleKeyDown}
          className="outline-none rounded-lg border border-emerald-300/20 bg-black/30 p-1 focus:border-emerald-300/70 focus:ring-2 focus:ring-emerald-300/30"
        >
          <div className="grid grid-cols-16 gap-[2px]" style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}>
            {Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, index) => {
              const x = index % GRID_SIZE;
              const y = Math.floor(index / GRID_SIZE);
              const key = `${x}:${y}`;
              const isHead = key === headKey;
              const isSnake = snakeCells.has(key);
              const isFood = samePoint(food, { x, y });
              return (
                <div
                  key={key}
                  className="aspect-square rounded-[3px] transition-colors"
                  style={{
                    background: isHead
                      ? '#f8fafc'
                      : isSnake
                        ? '#34d399'
                        : isFood
                          ? '#fb7185'
                          : 'rgba(255,255,255,.055)',
                    boxShadow: isHead
                      ? '0 0 12px rgba(248,250,252,.42)'
                      : isFood
                        ? '0 0 10px rgba(251,113,133,.42)'
                        : undefined,
                  }}
                />
              );
            })}
          </div>
        </div>
        <div className="h-5 text-center text-[11px] text-white/45">
          {gameOver ? '撞到了，按重开再来一局' : running ? '专注中' : '点击棋盘开始'}
        </div>
      </div>
    </div>
  );
};

export default memo(SnakeGameNode);
