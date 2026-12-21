/**
 * Scenes — the recreation of the client's `CX2State*` pages.
 *
 *   title        ~ CX2StateStartUp / CX2StateLogin (collapsed)
 *   charSelect   ~ CX2StateCreateUnit / CX2StateServerSelect (collapsed)
 *   village      ~ CX2StateField
 *   dungeon      ~ CX2StateDungeonGame (+ CX2StateDungeonRoom for gates)
 *   pause        ~ CX2StateOption
 *   result       ~ CX2StateDungeonResult
 */
import { DungeonGame, formatTime } from '../engine/game.ts';
import type { InputState } from '../engine/input.ts';
import type { Scene, SceneContext, SceneStack } from '../engine/state.ts';
import { CHARACTERS, REGISTRY, STAGES } from './content.ts';
import { CLIPS, RIGS, sampleClip } from './rig.ts';
import { DEFAULT_PALETTE, drawRig } from './skeleton.ts';
import { drawBackdrop, drawEffects, drawGround, drawHud, drawUnits, rr, type View } from './render.ts';
import type { Sfx } from './audio.ts';
import { drawArt, hasArt, type ArtSet } from './art.ts';

export interface ResultData {
  cleared: boolean;
  score: number;
  kills: number;
  maxCombo: number;
  time: string;
  character: string;
}

export interface App {
  ctx: CanvasRenderingContext2D;
  view: View;
  input: InputState;
  scenes: SceneStack;
  sfx: Sfx;
  selected: number;
  characterId: string;
  game: DungeonGame | null;
  result: ResultData | null;
  /** Real client illustrations, when tools/extractArt.ts has been run. */
  art: ArtSet;
  startRun(id: string): void;
  toCharSelect(): void;
}

const paletteFor = (id: string): Record<string, string> => ({ ...DEFAULT_PALETTE, ...(REGISTRY[id]?.palette ?? {}) });

const text = (
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = 'center',
  outline = 0,
): void => {
  ctx.font = font;
  ctx.textAlign = align;
  if (outline) {
    ctx.strokeStyle = 'rgba(12,8,20,0.85)';
    ctx.lineWidth = outline;
    ctx.strokeText(value, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
  ctx.textAlign = 'left';
};

/* ------------------------------------------------------------------ */
/* Title                                                               */
/* ------------------------------------------------------------------ */

export const createTitleScene = (app: App): Scene => ({
  name: 'title',
  opaque: true,
  enter() {
    app.view.cameraX = 0;
  },
  update(ctx: SceneContext) {
    app.view.cameraX += 0.45;
    if (app.input.snapshot.start.pressed || app.input.snapshot.attack.pressed) {
      app.sfx.play('confirm');
      app.scenes.replace(createCharSelectScene(app), ctx);
    }
  },
  render(ctx: SceneContext) {
    const { ctx: c, view } = app;
    const art = hasArt(app.art, 'title');
    if (art) {
      // The loading illustration is a comic collage; scrim it hard so the logo
      // and the prompt stay readable, and keep the hero lit from behind.
      drawArt(c, app.art, 'title', 0, 0, view.width, view.height, { shade: 0.3, zoom: 1.55, focusX: 0.82, focusY: 0.42 });
      const scrim = c.createLinearGradient(0, 0, 0, view.height);
      scrim.addColorStop(0, 'rgba(9,7,16,0.88)');
      scrim.addColorStop(0.38, 'rgba(9,7,16,0.72)');
      scrim.addColorStop(0.62, 'rgba(9,7,16,0.5)');
      scrim.addColorStop(1, 'rgba(9,7,16,0.92)');
      c.fillStyle = scrim;
      c.fillRect(0, 0, view.width, view.height);
      const glow = c.createRadialGradient(view.width * 0.5, view.height * 0.62, 40, view.width * 0.5, view.height * 0.62, view.height * 0.62);
      glow.addColorStop(0, 'rgba(120,160,220,0.16)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = glow;
      c.fillRect(0, 0, view.width, view.height);
    } else {
      drawBackdrop(c, view, 0);
      // ground strip
      c.fillStyle = '#1b241d';
      c.fillRect(0, view.height * 0.86, view.width, view.height * 0.14);
    }

    // hero silhouette against the moon
    const rig = RIGS[REGISTRY[app.characterId]?.rig ?? 'swordsman'];
    drawRig(c, rig, sampleClip(CLIPS[rig.name].idle, (ctx.frame % 70) / 70), {
      x: view.width * 0.5,
      y: view.height * 0.88,
      facing: 1,
      scale: 1.9,
      palette: paletteFor(app.characterId),
    });

    text(c, 'ELSWORD', view.width / 2, view.height * 0.19, '900 74px "Trebuchet MS", system-ui, sans-serif', '#f6e7c0', 'center', 10);
    text(c, 'X2 ENGINE — CLEAN-ROOM RECREATION', view.width / 2, view.height * 0.245, '600 18px "Trebuchet MS", system-ui, sans-serif', '#a8d8ff');
    text(c, 'Z  attack    X  magic    C  jump    →→  dash    1-3  skills', view.width / 2, view.height * 0.3, '600 14px "Trebuchet MS", system-ui, sans-serif', 'rgba(230,240,255,0.75)');

    const pulse = 0.45 + Math.sin(ctx.time * 3) * 0.35;
    c.globalAlpha = pulse;
    text(c, 'PRESS ENTER', view.width / 2, view.height * 0.8, '800 26px "Trebuchet MS", system-ui, sans-serif', '#ffe9a3');
    c.globalAlpha = 1;
    text(c, 'KOM toolkit + X2 field simulation · TypeScript', view.width / 2, view.height - 22, '600 12px "Trebuchet MS", system-ui, sans-serif', 'rgba(220,230,240,0.5)');
  },
});

/* ------------------------------------------------------------------ */
/* Character select                                                    */
/* ------------------------------------------------------------------ */

export const createCharSelectScene = (app: App): Scene => ({
  name: 'charselect',
  opaque: true,
  update(ctx: SceneContext) {
    const s = app.input.snapshot;
    if (s.left.pressed) {
      app.selected = (app.selected + CHARACTERS.length - 1) % CHARACTERS.length;
      app.sfx.play('select');
    }
    if (s.right.pressed) {
      app.selected = (app.selected + 1) % CHARACTERS.length;
      app.sfx.play('select');
    }
    if (s.start.pressed || s.attack.pressed) {
      app.characterId = CHARACTERS[app.selected];
      app.sfx.play('confirm');
      app.scenes.replace(createVillageScene(app), ctx);
    }
    app.characterId = CHARACTERS[app.selected];
  },
  render(ctx: SceneContext) {
    const { ctx: c, view } = app;
    drawBackdrop(c, view, 0);
    c.fillStyle = 'rgba(10,8,18,0.55)';
    c.fillRect(0, 0, view.width, view.height);
    text(c, 'SELECT YOUR CHARACTER', view.width / 2, 74, '800 30px "Trebuchet MS", system-ui, sans-serif', '#f6e7c0', 'center', 8);
    text(c, '← →  to choose    ·    ENTER / Z  to confirm', view.width / 2, 104, '600 13px "Trebuchet MS", system-ui, sans-serif', 'rgba(230,240,255,0.8)');

    const cardW = 220;
    const gap = 34;
    const totalW = CHARACTERS.length * cardW + (CHARACTERS.length - 1) * gap;
    const startX = (view.width - totalW) / 2;
    CHARACTERS.forEach((id, i) => {
      const arch = REGISTRY[id];
      const rig = RIGS[arch.rig];
      const x = startX + i * (cardW + gap);
      const y = 146;
      const h = 386;
      const active = i === app.selected;
      rr(c, x, y, cardW, h, 12);
      c.fillStyle = active ? 'rgba(52,44,84,0.92)' : 'rgba(22,20,34,0.82)';
      c.fill();
      c.save();
      c.clip();
      drawArt(c, app.art, `char.${id}`, x, y, cardW, h, { alpha: active ? 0.92 : 0.66, shade: 0.3, focusY: 0.3, focusX: 0.38 });
      const cardFade = c.createLinearGradient(0, y + h * 0.45, 0, y + h);
      cardFade.addColorStop(0, 'rgba(16,14,26,0)');
      cardFade.addColorStop(1, 'rgba(16,14,26,0.95)');
      c.fillStyle = cardFade;
      c.fillRect(x, y + h * 0.45, cardW, h * 0.55);
      c.restore();
      c.strokeStyle = active ? '#ffd76b' : 'rgba(255,255,255,0.14)';
      c.lineWidth = active ? 3 : 1.5;
      c.stroke();

      const glow = c.createRadialGradient(x + cardW / 2, y + 150, 10, x + cardW / 2, y + 150, 130);
      glow.addColorStop(0, active ? 'rgba(255,224,150,0.28)' : 'rgba(120,150,220,0.14)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = glow;
      c.fillRect(x, y, cardW, h);

      drawRig(c, rig, sampleClip(CLIPS[arch.rig].idle, (ctx.frame % 70) / 70), {
        x: x + cardW / 2 + 20,
        y: y + 230,
        facing: 1,
        scale: 1.75,
        palette: paletteFor(id),
      });

      text(c, arch.name.toUpperCase(), x + cardW / 2, y + 266, '800 20px "Trebuchet MS", system-ui, sans-serif', active ? '#ffe9a3' : '#e6e9f2');
      text(c, `HP ${arch.stats.maxHp}    ATK ${arch.stats.atk}`, x + cardW / 2, y + 292, '600 12px "Trebuchet MS", system-ui, sans-serif', 'rgba(220,230,245,0.8)');
      text(c, `SPEED ${arch.stats.speed.toFixed(1)}   CRIT ${arch.stats.crit}%`, x + cardW / 2, y + 311, '600 12px "Trebuchet MS", system-ui, sans-serif', 'rgba(220,230,245,0.6)');
      const skills = arch.skills ?? [];
      skills.forEach((sk, si) => {
        text(c, `${si + 1} ${sk.label}`, x + cardW / 2, y + 340 + si * 15, '600 11px "Trebuchet MS", system-ui, sans-serif', 'rgba(180,220,255,0.8)');
      });
    });
  },
});

/* ------------------------------------------------------------------ */
/* Village                                                             */
/* ------------------------------------------------------------------ */

let villageTime = 0;

export const createVillageScene = (app: App): Scene => ({
  name: 'village',
  opaque: true,
  enter() {
    villageTime = 0;
  },
  update(ctx: SceneContext) {
    villageTime += ctx.dt;
    app.view.cameraX = Math.sin(villageTime * 0.25) * 40;
    if (app.input.snapshot.start.pressed || app.input.snapshot.attack.pressed) {
      app.sfx.play('confirm');
      app.startRun(app.characterId);
      app.scenes.push(createDungeonScene(app), ctx);
    }
  },
  render(ctx: SceneContext) {
    const { ctx: c, view } = app;
    const withArt = drawArt(c, app.art, 'village', 0, 0, view.width, view.height, { shade: 0.35 });
    if (!withArt) drawBackdrop(c, view, 0);
    // village houses
    if (!withArt) for (let i = 0; i < 6; i++) {
      const x = ((i * 260 - view.cameraX * 0.6) % (view.width + 500)) - 100;
      const baseY = view.height * 0.78;
      const w = 190;
      const h = 150 + (i % 3) * 26;
      c.fillStyle = '#3c3040';
      c.fillRect(x, baseY - h, w, h);
      c.fillStyle = '#59445c';
      c.beginPath();
      c.moveTo(x - 18, baseY - h);
      c.lineTo(x + w / 2, baseY - h - 62);
      c.lineTo(x + w + 18, baseY - h);
      c.closePath();
      c.fill();
      c.fillStyle = 'rgba(255,214,130,0.75)';
      for (let wy = 0; wy < 2; wy++) {
        for (let wx = 0; wx < 3; wx++) c.fillRect(x + 22 + wx * 54, baseY - h + 28 + wy * 54, 28, 30);
      }
    }
    if (withArt) {
      const plate = c.createLinearGradient(0, view.height * 0.74, 0, view.height);
      plate.addColorStop(0, 'rgba(12,14,20,0)');
      plate.addColorStop(1, 'rgba(10,12,16,0.9)');
      c.fillStyle = plate;
      c.fillRect(0, view.height * 0.74, view.width, view.height * 0.26);
    } else {
      c.fillStyle = '#243129';
      c.fillRect(0, view.height * 0.78, view.width, view.height * 0.22);
    }

    const arch = REGISTRY[app.characterId];
    const rig = RIGS[arch.rig];
    drawRig(c, rig, sampleClip(CLIPS[arch.rig].idle, (ctx.frame % 70) / 70), {
      x: view.width * 0.36,
      y: view.height * 0.8,
      facing: 1,
      scale: 1.7,
      palette: paletteFor(app.characterId),
    });
    // gate
    const gx = view.width * 0.7;
    c.fillStyle = '#2c3b52';
    c.fillRect(gx, view.height * 0.52, 150, view.height * 0.28);
    c.fillStyle = '#101826';
    c.beginPath();
    c.moveTo(gx + 20, view.height * 0.8);
    c.lineTo(gx + 20, view.height * 0.6);
    c.quadraticCurveTo(gx + 75, view.height * 0.48, gx + 130, view.height * 0.6);
    c.lineTo(gx + 130, view.height * 0.8);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(168,216,255,0.55)';
    c.lineWidth = 3;
    c.stroke();

    text(c, 'RUBEN VILLAGE', 32, 54, '800 26px "Trebuchet MS", system-ui, sans-serif', '#f6e7c0', 'left', 6);
    text(c, 'Enter the Ruin of El  —  press ENTER / Z', 32, 80, '600 14px "Trebuchet MS", system-ui, sans-serif', 'rgba(230,240,255,0.85)', 'left');
    text(c, `${arch.name} · HP ${arch.stats.maxHp} · ATK ${arch.stats.atk}`, 32, view.height - 26, '600 13px "Trebuchet MS", system-ui, sans-serif', 'rgba(220,230,245,0.7)', 'left');
  },
});

/* ------------------------------------------------------------------ */
/* Dungeon                                                             */
/* ------------------------------------------------------------------ */

let splashRoom = -1;
let splashFrame = 0;

export const createDungeonScene = (app: App): Scene => ({
  name: 'dungeon',
  opaque: true,
  update(ctx: SceneContext) {
    const game = app.game;
    if (!game) return;
    const snapshot = app.input.snapshot;
    if (snapshot.pause.pressed) {
      app.sfx.play('select');
      app.scenes.push(createPauseScene(app), ctx);
      return;
    }
    if (game.roomIndex !== splashRoom) {
      splashRoom = game.roomIndex;
      splashFrame = 0;
    } else {
      splashFrame++;
    }
    game.update(snapshot);
    for (const s of game.sounds) app.sfx.play(s);
    game.sounds.length = 0;

    if ((game.phase === 'complete' || game.phase === 'failed') && !app.result) {
      const cleared = game.phase === 'complete';
      app.result = {
        cleared,
        score: game.score,
        kills: game.kills,
        maxCombo: game.maxCombo,
        time: formatTime(game.frame),
        character: game.playerArch.name,
      };
      app.sfx.play(cleared ? 'confirm' : 'hurt');
      app.scenes.push(createResultScene(app), ctx);
    }
  },
  render() {
    const { ctx: c, view } = app;
    const game = app.game;
    if (!game) return;
    view.cameraX = game.cameraX;
    const shake = game.effects.shakeOffset;
    c.save();
    c.translate(shake.x, shake.y);
    drawBackdrop(c, view, game.roomIndex);
    drawGround(c, view, game);
    drawUnits(c, view, game);
    drawEffects(c, view, game);
    c.restore();
    drawHud(c, view, game, game.playerArch.name);

    // room splash: the client's own loading illustration, exactly where the
    // retail build shows it (entering a room), fading into the field.
    const splashKey = `room.${game.roomIndex}`;
    if (splashFrame < 110 && hasArt(app.art, splashKey)) {
      const t = splashFrame / 110;
      const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      c.save();
      c.globalAlpha = Math.max(0, alpha);
      drawArt(c, app.art, splashKey, 0, 0, view.width, view.height, { shade: 0.28, zoom: 1.3, focusX: 0.74, focusY: 0.42 });
      const band = c.createLinearGradient(0, view.height * 0.55, 0, view.height);
      band.addColorStop(0, 'rgba(10,8,18,0)');
      band.addColorStop(1, 'rgba(10,8,18,0.86)');
      c.fillStyle = band;
      c.fillRect(0, view.height * 0.55, view.width, view.height * 0.45);
      ctxText(c, game.room.name, view.width / 2, view.height - 96, '800 30px "Trebuchet MS", system-ui, sans-serif', '#ffe9a3');
      ctxText(c, `${game.stage.dungeon} · room ${game.roomIndex + 1}`, view.width / 2, view.height - 66, '600 14px "Trebuchet MS", system-ui, sans-serif', 'rgba(235,225,205,0.85)');
      // loading bar, like the retail room transition
      const barW = 300;
      const barX = (view.width - barW) / 2;
      const barY = view.height - 40;
      c.fillStyle = 'rgba(10,8,16,0.7)';
      c.fillRect(barX - 2, barY - 2, barW + 4, 10);
      const fill = c.createLinearGradient(barX, 0, barX + barW, 0);
      fill.addColorStop(0, '#7ec8ff');
      fill.addColorStop(1, '#ffe9a3');
      c.fillStyle = fill;
      c.fillRect(barX, barY, barW * Math.min(1, splashFrame / 92), 6);
      c.restore();
    }
  },
});

/** Small local text helper for the splash (kept out of the HUD module). */
const ctxText = (
  c: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  font: string,
  color: string,
): void => {
  c.font = font;
  c.textAlign = 'center';
  c.lineWidth = 6;
  c.strokeStyle = 'rgba(12,8,20,0.8)';
  c.strokeText(value, x, y);
  c.fillStyle = color;
  c.fillText(value, x, y);
  c.textAlign = 'left';
};

/* ------------------------------------------------------------------ */
/* Pause                                                               */
/* ------------------------------------------------------------------ */

export const createPauseScene = (app: App): Scene => ({
  name: 'pause',
  opaque: false,
  update(ctx: SceneContext) {
    if (app.input.snapshot.pause.pressed || app.input.snapshot.start.pressed) {
      app.sfx.play('select');
      app.scenes.pop(ctx);
    }
  },
  render() {
    const { ctx: c, view } = app;
    c.fillStyle = 'rgba(8,6,14,0.62)';
    c.fillRect(0, 0, view.width, view.height);
    text(c, 'PAUSED', view.width / 2, view.height / 2 - 10, '900 46px "Trebuchet MS", system-ui, sans-serif', '#f6e7c0', 'center', 8);
    text(c, 'press ESC to resume', view.width / 2, view.height / 2 + 28, '600 15px "Trebuchet MS", system-ui, sans-serif', 'rgba(230,240,255,0.8)');
  },
});

/* ------------------------------------------------------------------ */
/* Result                                                              */
/* ------------------------------------------------------------------ */

export const createResultScene = (app: App): Scene => ({
  name: 'result',
  opaque: false,
  update(ctx: SceneContext) {
    if (app.input.snapshot.start.pressed || app.input.snapshot.attack.pressed) {
      app.sfx.play('confirm');
      app.toCharSelect();
      app.scenes.reset(createCharSelectScene(app), ctx);
    }
  },
  render() {
    const { ctx: c, view } = app;
    const r = app.result;
    if (!r) return;
    c.fillStyle = 'rgba(8,6,14,0.68)';
    c.fillRect(0, 0, view.width, view.height);
    const w = 520;
    const h = 300;
    const x = (view.width - w) / 2;
    const y = (view.height - h) / 2;
    rr(c, x, y, w, h, 16);
    c.fillStyle = 'rgba(24,20,38,0.96)';
    c.fill();
    c.strokeStyle = r.cleared ? '#ffd76b' : '#ff8b8b';
    c.lineWidth = 3;
    c.stroke();

    text(c, r.cleared ? 'STAGE CLEAR' : 'MISSION FAILED', x + w / 2, y + 62, '900 36px "Trebuchet MS", system-ui, sans-serif', r.cleared ? '#ffe9a3' : '#ff9b9b', 'center', 8);
    text(c, `${r.character}  ·  ${STAGES[0].name}`, x + w / 2, y + 92, '600 14px "Trebuchet MS", system-ui, sans-serif', 'rgba(220,230,245,0.85)');

    const rows: [string, string][] = [
      ['Score', String(r.score)],
      ['Monsters defeated', String(r.kills)],
      ['Max combo', String(r.maxCombo)],
      ['Clear time', r.time],
    ];
    rows.forEach(([label, value], i) => {
      const ry = y + 132 + i * 30;
      text(c, label, x + 60, ry, '600 15px "Trebuchet MS", system-ui, sans-serif', 'rgba(215,225,240,0.85)', 'left');
      text(c, value, x + w - 60, ry, '800 16px "Trebuchet MS", system-ui, sans-serif', '#ffffff', 'right');
      c.strokeStyle = 'rgba(255,255,255,0.08)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 60, ry + 10);
      c.lineTo(x + w - 60, ry + 10);
      c.stroke();
    });

    text(c, 'press ENTER to continue', x + w / 2, y + h - 26, '600 13px "Trebuchet MS", system-ui, sans-serif', 'rgba(230,240,255,0.8)');
  },
});
