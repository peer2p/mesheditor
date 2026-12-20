#!/usr/bin/env node
/**
 * Converts a .bvh motion capture file (e.g. CMU Mocap / CC0 BVH) into a compact
 * mesheditor-motion-v1 (.anim.json) clip that can be loaded directly into the
 * Character Animation tool.
 *
 * Usage:
 *   node scripts/convert-animation-pack.mjs <input.bvh> [output.anim.json] [--root-motion]
 */
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
if (args.length < 1) {
  console.error('Usage: node scripts/convert-animation-pack.mjs <input.bvh> [output.anim.json] [--root-motion]');
  process.exit(1);
}

const inputPath = path.resolve(args[0]);
const inPlace = !args.includes('--root-motion');
const outputArg = args.find((a, i) => i > 0 && !a.startsWith('--'));
const outputPath = outputArg
  ? path.resolve(outputArg)
  : inputPath.replace(/\.bvh$/i, '.anim.json');

const text = fs.readFileSync(inputPath, 'utf8');
const lines = text
  .replace(/\r\n/g, '\n')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l.length > 0);

const joints = [];
const stack = [];
let channelCursor = 0;
let inMotion = false;
let frameTime = 1 / 30;
const frames = [];
let insideEndSite = false;

for (const line of lines) {
  if (line.toUpperCase() === 'MOTION') {
    inMotion = true;
    continue;
  }
  if (!inMotion) {
    if (line.startsWith('ROOT ') || line.startsWith('JOINT ')) {
      const name = line.split(/\s+/).slice(1).join(' ').trim();
      joints.push({
        name,
        parentIndex: stack.length > 0 ? stack[stack.length - 1] : -1,
        channels: [],
        channelStartIndex: channelCursor,
      });
      stack.push(joints.length - 1);
    } else if (line.startsWith('End Site')) {
      insideEndSite = true;
    } else if (line.startsWith('CHANNELS ') && !insideEndSite && stack.length > 0) {
      const parts = line.split(/\s+/);
      const count = parseInt(parts[1], 10) || 0;
      const cur = joints[stack[stack.length - 1]];
      cur.channels = parts.slice(2, 2 + count);
      cur.channelStartIndex = channelCursor;
      channelCursor += cur.channels.length;
    } else if (line === '}') {
      if (insideEndSite) insideEndSite = false;
      else stack.pop();
    }
  } else {
    if (line.startsWith('Frame Time:')) {
      frameTime = parseFloat(line.split(':')[1].trim()) || 1 / 30;
    } else if (!line.startsWith('Frames:')) {
      const nums = line.split(/\s+/).map(Number);
      if (nums.length >= channelCursor && nums.every(Number.isFinite)) {
        frames.push(nums);
      }
    }
  }
}

function mulQuat(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function axisQuat(ax, ay, az, rad) {
  const half = rad * 0.5;
  const s = Math.sin(half);
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

const DEG = Math.PI / 180;
const tracks = [];
for (let j = 0; j < joints.length; j++) {
  const joint = joints[j];
  const hasRot = joint.channels.some((c) => c.toLowerCase().includes('rotation'));
  const hasPos = j === 0 && joint.channels.some((c) => c.toLowerCase().includes('position'));
  if (!hasRot && !hasPos) continue;

  const rotations = [];
  const positions = [];
  let baseX = 0, baseY = 0, baseZ = 0;
  if (hasPos && frames.length > 0) {
    for (let c = 0; c < joint.channels.length; c++) {
      const ch = joint.channels[c].toLowerCase();
      const v = frames[0][joint.channelStartIndex + c] || 0;
      if (ch === 'xposition') baseX = v;
      if (ch === 'yposition') baseY = v;
      if (ch === 'zposition') baseZ = v;
    }
  }
  const scaleFactor = Math.abs(baseY) > 10 ? 0.01 : 1.0;

  for (const row of frames) {
    const slice = row.slice(joint.channelStartIndex, joint.channelStartIndex + joint.channels.length);
    if (hasRot) {
      let q = [0, 0, 0, 1];
      for (let c = 0; c < joint.channels.length; c++) {
        const ch = joint.channels[c].toLowerCase();
        const rad = (slice[c] || 0) * DEG;
        if (ch === 'xrotation') q = mulQuat(q, axisQuat(1, 0, 0, rad));
        else if (ch === 'yrotation') q = mulQuat(q, axisQuat(0, 1, 0, rad));
        else if (ch === 'zrotation') q = mulQuat(q, axisQuat(0, 0, 1, rad));
      }
      rotations.push(...q.map((v) => Number(v.toFixed(5))));
    }
    if (hasPos) {
      let px = 0, py = 0, pz = 0;
      for (let c = 0; c < joint.channels.length; c++) {
        const ch = joint.channels[c].toLowerCase();
        const v = slice[c] || 0;
        if (ch === 'xposition') px = (v - baseX) * scaleFactor;
        if (ch === 'yposition') py = (v - baseY) * scaleFactor;
        if (ch === 'zposition') pz = (v - baseZ) * scaleFactor;
      }
      positions.push(
        Number((inPlace ? 0 : px).toFixed(4)),
        Number(py.toFixed(4)),
        Number((inPlace ? 0 : pz).toFixed(4))
      );
    }
  }

  tracks.push({
    bone: joint.name,
    ...(hasRot ? { rotations } : {}),
    ...(hasPos ? { positions } : {}),
  });
}

const pack = {
  format: 'mesheditor-motion-v1',
  name: path.basename(inputPath, path.extname(inputPath)),
  fps: Math.max(12, Math.min(60, Math.round(1 / frameTime))),
  frameCount: frames.length,
  loop: true,
  tracks,
};

fs.writeFileSync(outputPath, JSON.stringify(pack));
console.log(`Converted ${frames.length} frames (${tracks.length} tracks) -> ${outputPath}`);
