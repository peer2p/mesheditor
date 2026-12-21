#!/usr/bin/env node
/**
 * Converts motion capture / animation files into compact mesheditor-motion-v1 (.anim.json)
 * clips or complete Multi-Set Library bundles (with sets.json manifest upsert).
 *
 * Usage:
 *   1) Single BVH -> .anim.json:
 *      node scripts/convert-animation-pack.mjs <input.bvh> [output.anim.json] [--root-motion]
 *
 *   2) GLB / GLTF -> Multi-Set Library directory + sets.json update:
 *      node scripts/convert-animation-pack.mjs <input.glb|gltf> \
 *        --set-id=quaternius_ual \
 *        --set-name="Quaternius Universal (CC0)" \
 *        [--license=CC0] \
 *        [--description="Universal humanoid animation library"] \
 *        [--out=src/assets/animations] \
 *        [--root-motion]
 */
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
if (args.length < 1 || args.includes('--help') || args.includes('-h')) {
  console.error(
    [
      'Usage:',
      '  BVH mode: node scripts/convert-animation-pack.mjs <input.bvh> [output.anim.json] [--root-motion]',
      '  GLB mode: node scripts/convert-animation-pack.mjs <input.glb|gltf> --set-id=<id> --set-name="<Name>" [--license=CC0] [--out=src/assets/animations] [--root-motion]',
    ].join('\n')
  );
  process.exit(1);
}

function getFlag(name, fallback = '') {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const inputPath = path.resolve(args[0]);
const ext = path.extname(inputPath).toLowerCase();
const inPlace = !args.includes('--root-motion');

if (!fs.existsSync(inputPath)) {
  console.error(`Error: input file not found: ${inputPath}`);
  process.exit(1);
}

if (ext === '.glb' || ext === '.gltf') {
  await convertGlbToMotionSet(inputPath);
} else if (ext === '.bvh') {
  convertBvhFile(inputPath);
} else {
  console.error(`Error: unsupported file extension "${ext}". Expected .glb, .gltf, or .bvh.`);
  process.exit(1);
}

// ============================================================================
// GLB / GLTF -> Motion Set Converter (Babylon NullEngine + World-Space Deltas)
// ============================================================================

function slugify(str) {
  return (str || 'clip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'clip';
}

function inferCategoryAndIcon(clipName) {
  const n = (clipName || '').toLowerCase();
  if (/quad|dog|wolf|horse|beast|creature|tail/.test(n)) {
    return { category: 'Creature', icon: 'paw-print' };
  }
  if (/sway|banner|flag|chain|tentacle/.test(n)) {
    return { category: 'Props', icon: 'wind' };
  }
  if (/idle|stand|breath|wait|guard|warrior/.test(n)) {
    return { category: 'Idle', icon: n.includes('warrior') || n.includes('combat') ? 'shield' : 'user' };
  }
  if (/walk|run|sprint|jog|jump|fall|land|climb|swim|slide|crouch|roll|dodge/.test(n)) {
    if (/jump|climb|fall/.test(n)) return { category: 'Locomotion', icon: 'arrow-up-circle' };
    if (/run|sprint|slide/.test(n)) return { category: 'Locomotion', icon: 'wind' };
    return { category: 'Locomotion', icon: 'footprints' };
  }
  if (/punch|kick|slash|sword|attack|shoot|hit|block|cast|spell|throw|die|dying|death|fight|combat|capoeira/.test(n)) {
    if (/sword|slash/.test(n)) return { category: 'Combat', icon: 'swords' };
    if (/block|shield/.test(n)) return { category: 'Combat', icon: 'shield' };
    if (/hit|die|dying|death/.test(n)) return { category: 'Combat', icon: 'alert-triangle' };
    return { category: 'Combat', icon: 'flame' };
  }
  if (/wave|dance|samba|cheer|victory|point|shake|gesture|sit|talk|clap|bow|happy/.test(n)) {
    if (/dance|samba/.test(n)) return { category: 'Emotes', icon: 'music' };
    if (/victory|cheer/.test(n)) return { category: 'Emotes', icon: 'trophy' };
    if (/sit/.test(n)) return { category: 'Emotes', icon: 'armchair' };
    return { category: 'Emotes', icon: 'hand' };
  }
  return { category: 'Emotes', icon: 'sparkles' };
}

function resolveCanonicalKey(name) {
  const clean = (name || '')
    .toLowerCase()
    .replace(/^mixamorig\d*[:._-]?/, '')
    .replace(/^def[._-]/, '')
    .replace(/[^a-z0-9]/g, '');
  if (clean === 'hips' || clean === 'pelvis' || clean === 'hip') return 'Hips';
  if (clean === 'leftarm' || clean === 'upperarml' || clean === 'leftupperarm' || clean === 'arml') {
    return 'UpperArm_L';
  }
  if (clean === 'leftfoot' || clean === 'footl' || clean === 'anklel') return 'Foot_L';
  if (clean === 'lefttoebase' || clean === 'lefttoe' || clean === 'toel' || clean === 'toesl') return 'Toe_L';
  return null;
}

async function convertGlbToMotionSet(filePath) {
  const {
    NullEngine,
    Scene,
    SceneLoader,
    Matrix,
    Quaternion,
    Vector3,
  } = await import('@babylonjs/core');
  await import('@babylonjs/loaders/glTF/index.js');

  function extractOrthonormalBasis(mat) {
    const m = mat.m;
    const rx = new Vector3(m[0], m[1], m[2]);
    const ry = new Vector3(m[4], m[5], m[6]);
    const rz = new Vector3(m[8], m[9], m[10]);
    if (rx.lengthSquared() > 1e-10) rx.normalize();
    else rx.set(1, 0, 0);
    if (ry.lengthSquared() > 1e-10) ry.normalize();
    else ry.set(0, 1, 0);
    if (rz.lengthSquared() > 1e-10) rz.normalize();
    else rz.set(0, 0, 1);
    return Matrix.FromValues(
      rx.x, rx.y, rx.z, 0,
      ry.x, ry.y, ry.z, 0,
      rz.x, rz.y, rz.z, 0,
      0, 0, 0, 1
    );
  }

  const baseName = path.basename(filePath, path.extname(filePath));
  const setId = slugify(getFlag('set-id', baseName));
  const setName = getFlag('set-name', baseName);
  const license = getFlag('license', 'CC0');
  const description = getFlag('description', `Converted from ${path.basename(filePath)}`);
  const outRoot = path.resolve(getFlag('out', 'src/assets/animations'));
  const setDir = path.join(outRoot, setId);

  const engine = new NullEngine();
  const scene = new Scene(engine);

  try {
    const fileExt = path.extname(filePath).toLowerCase();
    let data;
    if (fileExt === '.gltf') {
      // Inline any external .bin buffers as data URIs so NullEngine loads without XHR
      const gltfJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const baseDir = path.dirname(filePath);
      if (Array.isArray(gltfJson.buffers)) {
        for (const buf of gltfJson.buffers) {
          if (buf.uri && !buf.uri.startsWith('data:')) {
            const binPath = path.resolve(baseDir, buf.uri);
            if (fs.existsSync(binPath)) {
              const binBytes = fs.readFileSync(binPath);
              buf.uri = `data:application/octet-stream;base64,${binBytes.toString('base64')}`;
            }
          }
        }
      }
      data = `data:${JSON.stringify(gltfJson)}`;
    } else {
      data = new Uint8Array(fs.readFileSync(filePath));
    }
    const container = await SceneLoader.LoadAssetContainerAsync(
      '',
      data,
      scene,
      undefined,
      fileExt
    );

    const groups = container.animationGroups || [];
    if (groups.length === 0) {
      throw new Error(`No skeletal animations found in "${filePath}".`);
    }

    const srcSkel = container.skeletons?.[0] || null;
    const srcBoneParentWorldBasis = new Map();
    const srcBoneLocalBindQ = new Map();
    let srcHipsBindPos = null;
    let srcHipsHeight = 1.0;
    let srcLeftArmWorldSignX = 0;
    let srcFacingWorldSignZ = 0;

    if (srcSkel) {
      const srcRootMesh = container.meshes?.[0] || null;
      const srcRootWorldMat = srcRootMesh
        ? srcRootMesh.computeWorldMatrix(true)
        : Matrix.Identity();

      const boneBindAbsByBone = new Map();
      for (const b of srcSkel.bones) {
        const absBind = Matrix.Invert(b.getInvertedAbsoluteTransform());
        const s = new Vector3();
        const r = new Quaternion();
        const t = new Vector3();
        if (absBind.decompose(s, r, t)) {
          boneBindAbsByBone.set(b, { mat: absBind, q: r, pos: t });
        } else {
          boneBindAbsByBone.set(b, {
            mat: Matrix.Identity(),
            q: Quaternion.Identity(),
            pos: Vector3.Zero(),
          });
        }
      }

      let srcHipsWorldPos = null;
      let srcLeftArmWorldPos = null;
      let srcFootLWorldPos = null;
      let srcToeLWorldPos = null;
      for (const b of srcSkel.bones) {
        const cur = boneBindAbsByBone.get(b);
        const p = b.getParent();
        const pInfo = p ? boneBindAbsByBone.get(p) : null;
        const parentQ = pInfo ? pInfo.q : Quaternion.Identity();
        const localBindQ = Quaternion.Inverse(parentQ).multiply(cur.q);
        srcBoneLocalBindQ.set(b.name, localBindQ);

        const parentWorldMat = (pInfo ? pInfo.mat : Matrix.Identity()).multiply(srcRootWorldMat);
        srcBoneParentWorldBasis.set(b.name, extractOrthonormalBasis(parentWorldMat));

        const canon = resolveCanonicalKey(b.name);
        if (canon === 'Hips') {
          srcHipsBindPos = cur.pos.clone();
          srcHipsWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
          if (Math.abs(cur.pos.y) > 0.05) {
            srcHipsHeight = Math.abs(cur.pos.y);
          }
        } else if (canon === 'UpperArm_L') {
          srcLeftArmWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        } else if (canon === 'Foot_L') {
          srcFootLWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        } else if (canon === 'Toe_L') {
          srcToeLWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        }
      }
      if (srcHipsWorldPos && srcLeftArmWorldPos) {
        const dx = srcLeftArmWorldPos.x - srcHipsWorldPos.x;
        if (Math.abs(dx) > 1e-4) {
          srcLeftArmWorldSignX = dx < 0 ? -1 : 1;
        }
      }
      if (srcFootLWorldPos && srcToeLWorldPos) {
        const dz = srcToeLWorldPos.z - srcFootLWorldPos.z;
        if (Math.abs(dz) > 1e-4) {
          srcFacingWorldSignZ = dz < 0 ? -1 : 1;
        }
      }
    }

    fs.mkdirSync(setDir, { recursive: true });
    const manifestClips = [];
    const usedSlugs = new Set();

    for (const srcGroup of groups) {
      if (/^(a_)?t[-_]?pose$/i.test((srcGroup.name || '').trim())) continue;
      const tracks = [];
      const fps = 30;
      const from = Number.isFinite(srcGroup.from) ? srcGroup.from : 0;
      const to =
        Number.isFinite(srcGroup.to) && srcGroup.to > from ? srcGroup.to : from + 30;
      const srcFps = srcGroup.targetedAnimations[0]?.animation?.framePerSecond || 60;
      const durationSec = Math.max(0.1, (to - from) / Math.max(1, srcFps));
      const maxFrames = Math.max(8, Math.min(600, Math.round(durationSec * fps)));

      for (const ta of srcGroup.targetedAnimations) {
        const target = ta.target;
        const anim = ta.animation;
        if (!target || !anim) continue;
        const boneName = target.name || '';
        if (!boneName) continue;

        if (anim.targetProperty === 'rotationQuaternion') {
          const keys = anim.getKeys();
          if (!keys || keys.length === 0) continue;

          const srcParentBasis = srcBoneParentWorldBasis.get(boneName) || Matrix.Identity();
          const srcParentBasisT = Matrix.Transpose(srcParentBasis);
          const srcLocalBindQ =
            srcBoneLocalBindQ.get(boneName) ||
            target.rotationQuaternion?.clone?.() ||
            (keys[0].value instanceof Quaternion ? keys[0].value.clone() : Quaternion.Identity());
          const invSrcLocalBindQ = Quaternion.Inverse(srcLocalBindQ);

          const rotations = [];
          const mLocal = Matrix.Identity();
          let prevWorldQ = null;
          for (let f = 0; f <= maxFrames; f++) {
            const sampleFrame = from + (f / maxFrames) * (to - from);
            const val = anim.evaluate(sampleFrame);
            const localDelta =
              val instanceof Quaternion ? val.multiply(invSrcLocalBindQ) : Quaternion.Identity();
            localDelta.toRotationMatrix(mLocal);
            const mWorld = srcParentBasisT.multiply(mLocal).multiply(srcParentBasis);
            const worldDeltaQ = Quaternion.FromRotationMatrix(mWorld);
            worldDeltaQ.normalize();
            if (prevWorldQ && Quaternion.Dot(prevWorldQ, worldDeltaQ) < 0) {
              worldDeltaQ.scaleInPlace(-1);
            }
            prevWorldQ = worldDeltaQ;
            rotations.push(
              Number(worldDeltaQ.x.toFixed(5)),
              Number(worldDeltaQ.y.toFixed(5)),
              Number(worldDeltaQ.z.toFixed(5)),
              Number(worldDeltaQ.w.toFixed(5))
            );
          }

          let tr = tracks.find((t) => t.bone === boneName);
          if (!tr) {
            tr = { bone: boneName };
            tracks.push(tr);
          }
          tr.rotations = rotations;
        } else if (
          anim.targetProperty === 'position' &&
          resolveCanonicalKey(boneName) === 'Hips'
        ) {
          const keys = anim.getKeys();
          if (!keys || keys.length === 0) continue;
          const basePos =
            srcHipsBindPos ||
            (keys[0].value instanceof Vector3 ? keys[0].value.clone() : Vector3.Zero());
          const normScale = srcHipsHeight > 1e-4 ? 1.0 / srcHipsHeight : 1.0;

          const positions = [];
          for (let f = 0; f <= maxFrames; f++) {
            const sampleFrame = from + (f / maxFrames) * (to - from);
            const val = anim.evaluate(sampleFrame);
            if (val instanceof Vector3) {
              const nx = Math.max(-1.0, Math.min(1.0, (val.x - basePos.x) * normScale));
              const ny = Math.max(-0.65, Math.min(1.2, (val.y - basePos.y) * normScale));
              const nz = Math.max(-1.0, Math.min(1.0, (val.z - basePos.z) * normScale));
              positions.push(
                Number((inPlace ? 0 : nx).toFixed(4)),
                Number(ny.toFixed(4)),
                Number((inPlace ? 0 : nz).toFixed(4))
              );
            } else {
              positions.push(0, 0, 0);
            }
          }
          let tr = tracks.find((t) => t.bone === boneName);
          if (!tr) {
            tr = { bone: boneName };
            tracks.push(tr);
          }
          tr.positions = positions;
        }
      }

      if (tracks.length === 0) continue;

      const clipName =
        srcGroup.name && srcGroup.name !== 'mixamo.com' && srcGroup.name !== 'Animation'
          ? srcGroup.name
          : baseName;

      let clipSlug = slugify(clipName);
      let suffix = 2;
      while (usedSlugs.has(clipSlug)) {
        clipSlug = `${slugify(clipName)}_${suffix++}`;
      }
      usedSlugs.add(clipSlug);

      const fileName = `${clipSlug}.anim.json`;
      const pack = {
        format: 'mesheditor-motion-v1',
        name: clipName,
        fps,
        frameCount: maxFrames + 1,
        loop: true,
        worldSpaceDeltas: true,
        ...(srcLeftArmWorldSignX !== 0 ? { leftArmWorldSignX: srcLeftArmWorldSignX } : {}),
        ...(srcFacingWorldSignZ !== 0 ? { facingWorldSignZ: srcFacingWorldSignZ } : {}),
        tracks,
      };

      fs.writeFileSync(path.join(setDir, fileName), JSON.stringify(pack));
      const { category, icon } = inferCategoryAndIcon(clipName);
      manifestClips.push({
        id: clipSlug,
        name: clipName,
        category,
        icon,
        file: fileName,
      });
    }

    container.dispose();

    // Upsert into sets.json
    const manifestPath = path.join(outRoot, 'sets.json');
    let manifest = { version: 1, sets: [] };
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (parsed && Array.isArray(parsed.sets)) {
          manifest = parsed;
        }
      } catch {
        // Re-initialize if corrupted
      }
    }

    const newSetEntry = {
      id: setId,
      name: setName,
      license,
      description,
      clips: manifestClips,
    };
    const existingIdx = manifest.sets.findIndex((s) => s.id === setId);
    if (existingIdx >= 0) {
      manifest.sets[existingIdx] = newSetEntry;
    } else {
      manifest.sets.push(newSetEntry);
    }

    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(
      `Converted ${manifestClips.length} clips into set "${setName}" (${setId}) -> ${setDir}`
    );
    console.log(`Updated manifest: ${manifestPath}`);
  } finally {
    scene.dispose();
    engine.dispose();
  }
}

// ============================================================================
// BVH -> Single .anim.json Converter
// ============================================================================

function convertBvhFile(filePath) {
  const outputArg = args.find((a, i) => i > 0 && !a.startsWith('--'));
  const outputPath = outputArg
    ? path.resolve(outputArg)
    : filePath.replace(/\.bvh$/i, '.anim.json');

  const text = fs.readFileSync(filePath, 'utf8');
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
    name: path.basename(filePath, path.extname(filePath)),
    fps: Math.max(12, Math.min(60, Math.round(1 / frameTime))),
    frameCount: frames.length,
    loop: true,
    tracks,
  };

  fs.writeFileSync(outputPath, JSON.stringify(pack));
  console.log(`Converted ${frames.length} frames (${tracks.length} tracks) -> ${outputPath}`);
}
