import { Color3, Material, Mesh, PBRMaterial, Quaternion, StandardMaterial, Texture, TransformNode, Vector3 } from '@babylonjs/core';
import * as dat from 'dat.gui';
import { Vector3Control, type Vec3Like } from '../components/Vector3Control';
import type { PrimitiveShape } from '../types';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

export class InspectorGuiService {
  public guiScene!: dat.GUI;
  public guiMesh?: dat.GUI;
  public guiMaterial!: dat.GUI;
  private guiMaterialBumpFolder: dat.GUI | null = null;
  private guiMaterialUVFolder: dat.GUI | null = null;
  private hadSelectedMeshForMaterial: boolean = false;
  public guiAnim!: dat.GUI;
  public guiCreate!: dat.GUI;
  public guiCSG!: dat.GUI;
  public guiFacet!: dat.GUI;

  public meshVectorControls: {
    position: Vector3Control;
    rotation: Vector3Control;
    scale: Vector3Control;
    pivot: Vector3Control;
  } | null = null;
  private meshNameInput: HTMLInputElement | null = null;
  private meshVisibleBtn: HTMLButtonElement | null = null;

  public sceneControllers: { [key: string]: dat.GUIController } = {};
  public meshControllers: { [key: string]: dat.GUIController } = {};
  public materialControllers: { [key: string]: dat.GUIController } = {};
  public isDraggingGuiSlider: boolean = false;
  public csgControllers: { [key: string]: dat.GUIController } = {};
  public animControllers: { [key: string]: dat.GUIController } = {};
  public createControllers: { [key: string]: dat.GUIController } = {};
  public uvControllers: { [key: string]: dat.GUIController } = {};

  public meshParams = {
    name: '',
    visible: true,
    posX: 0,
    posY: 0,
    posZ: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
    pivotX: 0,
    pivotY: 0,
    pivotZ: 0,
    uniformScale: 1,
    showBoundingBox: false,
    snapToGround: () => this.app.service.snapSelectedToGround(),
    centerOrigin: () => this.app.service.centerSelectedPivot(),
    setPivotBottomCenter: () => this.app.service.setSelectedPivotToBottomCenter(),
    centerAllPivots: () => this.app.service.centerAllMeshPivots(),
    bakeTransform: () => this.app.service.bakeSelectedTransform(),
    separateLooseParts: () => this.app.service.separateSelectedLooseParts(),
    mergeMeshes: () => this.app.service.mergeSelectedMeshes(),
    separateSubmeshes: () => this.app.service.separateSelectedSubMeshes(),
    copyMesh: () => this.app.service.copySelected(),
    pasteMesh: () => this.app.service.pasteAtCursor(),
    duplicateMesh: () => this.app.service.duplicateSelectedMesh(),
    deleteMesh: () => this.app.service.deleteSelected(),
  };

  public materialParams = {
    submeshInfo: 'No Submesh',
    extractSubmesh: () => this.app.service.extractSelectedSubMesh(),
    deleteSubmesh: () => this.app.service.deleteSelectedSubMesh(),
    splitAllSubmeshes: () => this.app.service.splitAllSubMeshesOnSelected(),
    materialName: '',
    textureInfo: 'None',
    albedoColor: '#ffffff',
    emissiveColor: '#000000',
    roughness: 0.5,
    metallic: 0.0,
    alpha: 1.0,
    wireframe: false,
    backFaceCulling: false,
    textureAlpha: false,
    transparencyMode: 'Opaque',
    twoSided: true,
    alphaCutOff: 0.5,
    bumpInfo: 'None',
    bumpLevel: 1.0,
    invertNormalMapX: false,
    invertNormalMapY: false,
    useParallax: false,
    useParallaxOcclusion: false,
    parallaxScaleBias: 0.05,
    loadBumpTexture: () => this.app.triggerReplaceBumpTexture(),
    generateNormalFromDiffuse: () => {
      this.app.service.generateNormalMapFromActiveTexture();
      this.app.updateMaterialGUI();
    },
    removeBumpTexture: () => {
      this.app.service.removeBumpTextureFromSelectedMaterial();
      this.app.updateMaterialGUI();
    },
    replaceTexture: () => this.app.triggerReplaceTexture(),
    removeAlbedoTexture: () => {
      this.app.service.removeTextureFromSelectedMaterial();
      this.app.updateMaterialGUI();
    },
    newMaterial: () => this.app.service.createNewMaterialForSelected(),
  };

  public uvParams = {
    uScale: 1,
    vScale: 1,
    uOffset: 0,
    vOffset: 0,
    rotation: 0,
    wrapMode: 'Repeat',
    autoTriplanar: () => this.app.service.applyTriplanarUVs(this.uvParams.uScale, this.uvParams.vScale),
    planarTop: () => this.app.service.applyPlanarUVs('top', this.uvParams.uScale, this.uvParams.vScale),
    planarFront: () => this.app.service.applyPlanarUVs('front', this.uvParams.uScale, this.uvParams.vScale),
    planarSide: () => this.app.service.applyPlanarUVs('side', this.uvParams.uScale, this.uvParams.vScale),
    cylindrical: () => this.app.service.applyCylindricalUVs(this.uvParams.uScale, this.uvParams.vScale),
    bakeToMesh: () =>
      this.app.service.scaleMeshUVs(
        this.uvParams.uScale,
        this.uvParams.vScale,
        this.uvParams.uOffset,
        this.uvParams.vOffset
      ),
  };

  public createParams = {
    shape: 'Box' as PrimitiveShape,
    name: 'New_Mesh',
    size: 1.0,
    width: 1.0,
    height: 1.0,
    depth: 1.0,
    diameter: 1.0,
    thickness: 0.3,
    tessellation: 24,
    subdivisions: 2,
    polyType: '1: Octahedron (8)',
    color: '#4f8cf6',
    roughness: 0.4,
    metallic: 0.1,
    createNow: () => this.app.createPrimitiveMesh(),
    clickToPlace: () => this.app.startPrimitivePlacement(),
  };

  public csgParams = {
    targetMesh: 'None',
    toolMesh: 'None',
    keepToolMesh: false,
    useSelectedAsTarget: () => this.app.setCSGTargetFromSelected(),
    useSelectedAsTool: () => this.app.setCSGToolFromSelected(),
    swapTargetAndTool: () => this.app.swapCSGMeshes(),
    addCutterBox: () => this.app.addQuickCutter('Box'),
    addCutterCylinder: () => this.app.addQuickCutter('Cylinder'),
    addCutterSphere: () => this.app.addQuickCutter('Sphere'),
    subtract: () => this.app.performCSGOperation('subtract'),
    union: () => this.app.performCSGOperation('union'),
    intersect: () => this.app.performCSGOperation('intersect'),
  };

  public facetParams = {
    active: false,
    extrudeDist: 0.5,
    insetAmount: 0.25,
    thickness: 0.2,
    segments: 4,
    count: 3,
    extrudeNow: () => this.app.service.extrudeSelectedFacet(this.facetParams.extrudeDist),
    insetNow: () => this.app.service.insetSelectedFacet(this.facetParams.insetAmount),
    arcNow: () => this.app.service.arcSelectedFacet(this.facetParams.segments, this.facetParams.extrudeDist),
    knifeNow: () => this.app.service.knifeSplitFacet(),
    loopCutNow: () => this.app.service.loopCutSelectedFacet(),
    bevelNow: () => this.app.service.bevelSelectedFacet(this.facetParams.insetAmount),
    solidifyNow: () => this.app.service.solidifyMeshOrFacet(this.facetParams.thickness, true),
    arrayNow: () => this.app.service.arraySelectedFacetOrMesh(this.facetParams.count, this.facetParams.extrudeDist, 0, 0),
    cutThroughNow: () => this.app.service.cutThroughSelectedFacet(this.facetParams.extrudeDist),
    relaxNow: () => this.app.service.relaxSelectedFacet(),
    subdivideNow: () => this.app.service.subdivideSelectedFacet(),
    subDNow: () => this.app.service.subDSmoothMeshOrFacet(),
    deleteFacet: () => this.app.service.deleteSelectedFacet(),
    flipNormal: () => this.app.service.flipSelectedFacetNormal(),
  };

  public animParams = {
    clip: 'None',
    play: () => this.app.playAnimation(),
    pause: () => this.app.pauseAnimation(),
    stop: () => this.app.stopAnimation(),
    loop: true,
    speed: 1.0,
    frame: 0,
  };

  constructor(private readonly app: MeshEditorAppHost) {}

  public dispose(): void {
    const destroyDatGui = (gui?: dat.GUI) => {
      if (!gui) return;
      const stopListeningRecursively = (g: any) => {
        if (Array.isArray(g.__listening)) {
          g.__listening.length = 0;
        }
        if (g.__folders && typeof g.__folders === 'object') {
          for (const sub of Object.values(g.__folders)) {
            stopListeningRecursively(sub);
          }
        }
      };
      stopListeningRecursively(gui);
      try {
        gui.destroy();
      } catch {
        // Ignore if DOM nodes were already removed
      }
    };
    destroyDatGui(this.guiScene);
    destroyDatGui(this.guiMesh);
    if (this.meshVectorControls) {
      this.meshVectorControls.position.destroy();
      this.meshVectorControls.rotation.destroy();
      this.meshVectorControls.scale.destroy();
      this.meshVectorControls.pivot.destroy();
      this.meshVectorControls = null;
    }
    this.meshNameInput = null;
    this.meshVisibleBtn = null;
    destroyDatGui(this.guiMaterial);
    destroyDatGui(this.guiAnim);
    destroyDatGui(this.guiCreate);
    destroyDatGui(this.guiCSG);
    destroyDatGui(this.guiFacet);
  }

  public initGUI(): void {
    // 1. Scene GUI
    const containerScene = document.getElementById('gui-scene-container') || document.getElementById('gui-container-scene');
    this.guiScene = new dat.GUI({ autoPlace: false, width: 280 });
    containerScene?.appendChild(this.guiScene.domElement);

    let lastSceneBgMode = this.app.service.sceneParams.sceneBackgroundMode;
    this.sceneControllers['sceneBackgroundMode'] = this.guiScene
      .add(this.app.service.sceneParams, 'sceneBackgroundMode', {
        Solid: 'solid',
        'Linear Gradient': 'linear',
        'Radial Vignette': 'radial',
      })
      .name('Bg Mode')
      .onChange((v: 'solid' | 'linear' | 'radial') => {
        const prev = lastSceneBgMode;
        lastSceneBgMode = v;
        this.app.service.setSceneBackgroundMode(v);
        if (prev !== v) {
          this.app.service.recordAction({
            name: 'Change Background Mode',
            undo: () => {
              lastSceneBgMode = prev;
              this.app.service.setSceneBackgroundMode(prev);
              this.sceneControllers['sceneBackgroundMode']?.updateDisplay();
            },
            redo: () => {
              lastSceneBgMode = v;
              this.app.service.setSceneBackgroundMode(v);
              this.sceneControllers['sceneBackgroundMode']?.updateDisplay();
            },
          });
        }
      });

    let pendingClearColor: string | null = null;
    this.sceneControllers['clearColor'] = this.guiScene
      .addColor(this.app.service.sceneParams, 'clearColor')
      .name('Background')
      .onChange((v: string) => {
        if (pendingClearColor === null) {
          pendingClearColor = this.app.service.sceneParams.clearColor;
        }
        this.isDraggingGuiSlider = true;
        this.app.service.setClearColor(v);
      })
      .onFinishChange((v: string) => {
        this.isDraggingGuiSlider = false;
        const prev = pendingClearColor;
        pendingClearColor = null;
        if (prev && prev.toLowerCase() !== v.toLowerCase()) {
          this.app.service.recordAction({
            name: 'Change Background Color',
            undo: () => {
              this.app.service.setClearColor(prev);
              this.sceneControllers['clearColor']?.updateDisplay();
            },
            redo: () => {
              this.app.service.setClearColor(v);
              this.sceneControllers['clearColor']?.updateDisplay();
            },
          });
        }
      });

    let pendingClearColorSecondary: string | null = null;
    this.sceneControllers['clearColorSecondary'] = this.guiScene
      .addColor(this.app.service.sceneParams, 'clearColorSecondary')
      .name('Gradient Color 2')
      .onChange((v: string) => {
        if (pendingClearColorSecondary === null) {
          pendingClearColorSecondary = this.app.service.sceneParams.clearColorSecondary;
        }
        this.isDraggingGuiSlider = true;
        this.app.service.setClearColorSecondary(v);
      })
      .onFinishChange((v: string) => {
        this.isDraggingGuiSlider = false;
        const prev = pendingClearColorSecondary;
        pendingClearColorSecondary = null;
        if (prev && prev.toLowerCase() !== v.toLowerCase()) {
          this.app.service.recordAction({
            name: 'Change Secondary Background Color',
            undo: () => {
              this.app.service.setClearColorSecondary(prev);
              this.sceneControllers['clearColorSecondary']?.updateDisplay();
            },
            redo: () => {
              this.app.service.setClearColorSecondary(v);
              this.sceneControllers['clearColorSecondary']?.updateDisplay();
            },
          });
        }
      });

    let pendingAmbient: number | null = null;
    this.sceneControllers['ambientLight'] = this.guiScene
      .add(this.app.service.sceneParams, 'ambientLight', 0.1, 3.0, 0.1)
      .name('Ambient Light')
      .onChange((v: number) => {
        if (pendingAmbient === null) {
          pendingAmbient = this.app.service.ambientLight ? this.app.service.ambientLight.intensity : v;
        }
        this.isDraggingGuiSlider = true;
        this.app.service.setAmbientIntensity(v);
      })
      .onFinishChange((v: number) => {
        this.isDraggingGuiSlider = false;
        const prev = pendingAmbient;
        pendingAmbient = null;
        if (prev !== null && Math.abs(prev - v) > 1e-4) {
          this.app.service.recordAction({
            name: 'Change Ambient Light',
            undo: () => this.app.service.setAmbientIntensity(prev),
            redo: () => this.app.service.setAmbientIntensity(v),
          });
        }
      });

    let pendingSun: number | null = null;
    this.sceneControllers['sunLight'] = this.guiScene
      .add(this.app.service.sceneParams, 'sunLight', 0.1, 4.0, 0.1)
      .name('Sun Light')
      .onChange((v: number) => {
        if (pendingSun === null) {
          pendingSun = this.app.service.sunLight ? this.app.service.sunLight.intensity : v;
        }
        this.isDraggingGuiSlider = true;
        this.app.service.setSunIntensity(v);
      })
      .onFinishChange((v: number) => {
        this.isDraggingGuiSlider = false;
        const prev = pendingSun;
        pendingSun = null;
        if (prev !== null && Math.abs(prev - v) > 1e-4) {
          this.app.service.recordAction({
            name: 'Change Sun Light',
            undo: () => this.app.service.setSunIntensity(prev),
            redo: () => this.app.service.setSunIntensity(v),
          });
        }
      });

    // 2. Mesh Properties UI (Modern Vector3Control-based Inspector)
    const containerMesh = document.getElementById('gui-mesh-container') || document.getElementById('gui-container-mesh');
    this.initMeshPropertiesUI(containerMesh);

    // 3. Material Properties GUI
    const containerMat = document.getElementById('gui-material-container') || document.getElementById('gui-container-material');
    this.guiMaterial = new dat.GUI({ autoPlace: false, width: 280 });
    containerMat?.appendChild(this.guiMaterial.domElement);

    type MatPropUndoSnap = {
      mat: Material;
      albedoColor?: Color3;
      diffuseColor?: Color3;
      roughness?: number;
      metallic?: number;
      alpha: number;
      alphaCutOff?: number;
      bumpLevel?: number;
      parallaxScaleBias?: number;
    };
    let pendingMatPropSnap: MatPropUndoSnap | null = null;
    const captureMatPropSnap = (mat: Material): MatPropUndoSnap => ({
      mat,
      albedoColor: mat instanceof PBRMaterial && mat.albedoColor ? mat.albedoColor.clone() : undefined,
      diffuseColor: mat instanceof StandardMaterial && mat.diffuseColor ? mat.diffuseColor.clone() : undefined,
      roughness: mat instanceof PBRMaterial ? mat.roughness : undefined,
      metallic: mat instanceof PBRMaterial ? mat.metallic : undefined,
      alpha: mat.alpha,
      alphaCutOff: mat instanceof PBRMaterial ? mat.alphaCutOff : undefined,
      bumpLevel:
        (mat instanceof PBRMaterial || mat instanceof StandardMaterial) && mat.bumpTexture
          ? mat.bumpTexture.level
          : undefined,
      parallaxScaleBias:
        mat instanceof PBRMaterial || mat instanceof StandardMaterial ? mat.parallaxScaleBias : undefined,
    });
    const applyMatPropSnap = (snap: MatPropUndoSnap) => {
      const mat = snap.mat;
      if (mat instanceof PBRMaterial) {
        if (snap.albedoColor) mat.albedoColor = snap.albedoColor.clone();
        if (snap.roughness !== undefined) mat.roughness = snap.roughness;
        if (snap.metallic !== undefined) mat.metallic = snap.metallic;
        if (snap.alphaCutOff !== undefined) mat.alphaCutOff = snap.alphaCutOff;
        if (mat.bumpTexture && snap.bumpLevel !== undefined) mat.bumpTexture.level = snap.bumpLevel;
        if (snap.parallaxScaleBias !== undefined) mat.parallaxScaleBias = snap.parallaxScaleBias;
      } else if (mat instanceof StandardMaterial) {
        if (snap.diffuseColor) mat.diffuseColor = snap.diffuseColor.clone();
        if (mat.bumpTexture && snap.bumpLevel !== undefined) mat.bumpTexture.level = snap.bumpLevel;
        if (snap.parallaxScaleBias !== undefined) mat.parallaxScaleBias = snap.parallaxScaleBias;
      }
      mat.alpha = snap.alpha;
    };
    const beginMatPropEdit = (mat: Material | null) => {
      if (!mat) return;
      if (!pendingMatPropSnap || pendingMatPropSnap.mat !== mat) {
        pendingMatPropSnap = captureMatPropSnap(mat);
      }
      this.isDraggingGuiSlider = true;
    };
    const commitMatPropEdit = (label: string) => {
      this.isDraggingGuiSlider = false;
      const before = pendingMatPropSnap;
      pendingMatPropSnap = null;
      if (!before) return;
      const after = captureMatPropSnap(before.mat);
      this.app.service.recordAction({
        name: `${label} "${before.mat.name}"`,
        undo: () => applyMatPropSnap(before),
        redo: () => applyMatPropSnap(after),
      });
      this.app.service.events.onSceneModified?.();
    };

    this.materialControllers['materialName'] = this.guiMaterial.add(this.materialParams, 'materialName').name('Material').listen();
    this.materialControllers['textureInfo'] = this.guiMaterial.add(this.materialParams, 'textureInfo').name('Texture').listen();
    this.materialControllers['albedoColor'] = this.guiMaterial
      .addColor(this.materialParams, 'albedoColor')
      .name('Color')
      .onChange((hex: string) => {
        const mat = this.app.service.getSelectedMaterial();
        if (!mat) return;
        beginMatPropEdit(mat);
        if (mat instanceof PBRMaterial) mat.albedoColor = Color3.FromHexString(hex);
        else if (mat instanceof StandardMaterial) mat.diffuseColor = Color3.FromHexString(hex);
      })
      .onFinishChange(() => commitMatPropEdit('Change Color'));
    this.materialControllers['roughness'] = this.guiMaterial
      .add(this.materialParams, 'roughness', 0, 1, 0.05)
      .name('Roughness')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat instanceof PBRMaterial) {
          beginMatPropEdit(mat);
          mat.roughness = v;
        }
      })
      .onFinishChange(() => commitMatPropEdit('Change Roughness'));
    this.materialControllers['metallic'] = this.guiMaterial
      .add(this.materialParams, 'metallic', 0, 1, 0.05)
      .name('Metallic')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat instanceof PBRMaterial) {
          beginMatPropEdit(mat);
          mat.metallic = v;
        }
      })
      .onFinishChange(() => commitMatPropEdit('Change Metallic'));
    this.materialControllers['alpha'] = this.guiMaterial
      .add(this.materialParams, 'alpha', 0, 1, 0.05)
      .name('Opacity')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat) {
          beginMatPropEdit(mat);
          mat.alpha = v;
        }
      })
      .onFinishChange(() => commitMatPropEdit('Change Opacity'));
    this.materialControllers['wireframe'] = this.guiMaterial
      .add(this.materialParams, 'wireframe')
      .name('Wireframe')
      .onChange((v: boolean) => {
        const mat = this.app.service.getSelectedMaterial();
        if (!mat || mat.wireframe === v) return;
        const prev = !!mat.wireframe;
        mat.wireframe = v;
        this.app.service.recordAction({
          name: `${v ? 'Enable' : 'Disable'} Wireframe "${mat.name}"`,
          undo: () => {
            mat.wireframe = prev;
          },
          redo: () => {
            mat.wireframe = v;
          },
        });
        this.app.service.events.onSceneModified?.();
      });
    this.materialControllers['textureAlpha'] = this.guiMaterial
      .add(this.materialParams, 'textureAlpha')
      .name('Texture Alpha')
      .onChange((v: boolean) => {
        this.app.service.setTextureAlpha(v);
      });
    this.materialControllers['transparencyMode'] = this.guiMaterial
      .add(this.materialParams, 'transparencyMode', [
        'Opaque',
        'Alpha Test (Cutout)',
        'Alpha Blend',
        'Alpha Test & Blend',
      ])
      .name('Transparency Mode')
      .onChange((modeStr: string) => {
        const map: Record<string, number> = {
          Opaque: 0,
          'Alpha Test (Cutout)': 1,
          'Alpha Blend': 2,
          'Alpha Test & Blend': 3,
        };
        this.app.service.setMaterialTransparencyMode(map[modeStr] ?? 3);
      });
    this.materialControllers['twoSided'] = this.guiMaterial
      .add(this.materialParams, 'twoSided')
      .name('Double Sided')
      .onChange((v: boolean) => {
        this.app.service.setMaterialTwoSided(v);
      });
    this.materialControllers['alphaCutOff'] = this.guiMaterial
      .add(this.materialParams, 'alphaCutOff', 0.0, 1.0, 0.05)
      .name('Alpha Cutoff')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat) beginMatPropEdit(mat);
        this.app.service.setMaterialAlphaCutOff(v);
      })
      .onFinishChange(() => commitMatPropEdit('Change Alpha Cutoff'));
    this.guiMaterial.add(this.materialParams, 'replaceTexture').name('Replace Texture...');
    this.guiMaterial.add(this.materialParams, 'removeAlbedoTexture').name('Remove Texture');
    this.guiMaterial.add(this.materialParams, 'newMaterial').name('New Material');

    const fUV = this.guiMaterial.addFolder('UV Mapping & Texture');
    this.guiMaterialUVFolder = fUV;
    type TexUVSnap = Array<{
      tex: Texture;
      uOffset: number;
      vOffset: number;
      uScale: number;
      vScale: number;
      wAng: number;
      wrapU: number;
      wrapV: number;
    }>;
    let pendingUVSnap: TexUVSnap | null = null;
    const captureCurrentMatUVSnap = (): TexUVSnap => {
      const mat = this.app.service.getSelectedMaterial();
      const list: Texture[] = [];
      const baseTex = this.app.service.getActiveMaterialTexture();
      if (baseTex) list.push(baseTex);
      if (mat) {
        const keys = [
          'albedoTexture',
          'diffuseTexture',
          'bumpTexture',
          'metallicTexture',
          'ambientTexture',
          'opacityTexture',
          'emissiveTexture',
          'specularTexture',
        ];
        for (const k of keys) {
          const t = (mat as any)[k];
          if (t instanceof Texture && !list.includes(t)) list.push(t);
        }
      }
      return list.map((tex) => ({
        tex,
        uOffset: tex.uOffset,
        vOffset: tex.vOffset,
        uScale: tex.uScale,
        vScale: tex.vScale,
        wAng: tex.wAng,
        wrapU: tex.wrapU,
        wrapV: tex.wrapV,
      }));
    };
    const applyTexUVSnap = (snap: TexUVSnap) => {
      for (const s of snap) {
        s.tex.uOffset = s.uOffset;
        s.tex.vOffset = s.vOffset;
        s.tex.uScale = s.uScale;
        s.tex.vScale = s.vScale;
        s.tex.wAng = s.wAng;
        s.tex.wrapU = s.wrapU;
        s.tex.wrapV = s.wrapV;
      }
    };
    const onUVChange = () => {
      if (!pendingUVSnap) pendingUVSnap = captureCurrentMatUVSnap();
      this.isDraggingGuiSlider = true;
      this.applyLiveUVTransform();
    };
    const onUVFinish = (label: string) => {
      this.isDraggingGuiSlider = false;
      const before = pendingUVSnap;
      pendingUVSnap = null;
      if (!before || before.length === 0) return;
      const after = captureCurrentMatUVSnap();
      this.app.service.recordAction({
        name: `Change Texture ${label}`,
        undo: () => applyTexUVSnap(before),
        redo: () => applyTexUVSnap(after),
      });
      this.app.service.events.onSceneModified?.();
    };

    this.uvControllers['uScale'] = fUV
      .add(this.uvParams, 'uScale', 0.1, 20, 0.05)
      .name('uScale')
      .onChange(onUVChange)
      .onFinishChange(() => onUVFinish('uScale'));
    this.uvControllers['vScale'] = fUV
      .add(this.uvParams, 'vScale', 0.1, 20, 0.05)
      .name('vScale')
      .onChange(onUVChange)
      .onFinishChange(() => onUVFinish('vScale'));
    this.uvControllers['uOffset'] = fUV
      .add(this.uvParams, 'uOffset', -5, 5, 0.05)
      .name('uOffset')
      .onChange(onUVChange)
      .onFinishChange(() => onUVFinish('uOffset'));
    this.uvControllers['vOffset'] = fUV
      .add(this.uvParams, 'vOffset', -5, 5, 0.05)
      .name('vOffset')
      .onChange(onUVChange)
      .onFinishChange(() => onUVFinish('vOffset'));
    this.uvControllers['rotation'] = fUV
      .add(this.uvParams, 'rotation', -180, 180, 1)
      .name('Rotation°')
      .onChange(onUVChange)
      .onFinishChange(() => onUVFinish('Rotation'));
    this.uvControllers['wrapMode'] = fUV
      .add(this.uvParams, 'wrapMode', ['Repeat', 'Clamp', 'Mirror'])
      .name('Wrap Mode')
      .onChange(() => {
        const before = captureCurrentMatUVSnap();
        this.applyLiveUVTransform();
        if (before.length > 0) {
          const after = captureCurrentMatUVSnap();
          this.app.service.recordAction({
            name: `Change Texture Wrap Mode (${this.uvParams.wrapMode})`,
            undo: () => applyTexUVSnap(before),
            redo: () => applyTexUVSnap(after),
          });
        }
      });
    fUV.add(this.uvParams, 'autoTriplanar').name('Auto-Triplanar / Box UV');
    fUV.add(this.uvParams, 'planarTop').name('Planar Top (XZ)');
    fUV.add(this.uvParams, 'planarFront').name('Planar Front (XY)');
    fUV.add(this.uvParams, 'planarSide').name('Planar Side (ZY)');
    fUV.add(this.uvParams, 'cylindrical').name('Cylindrical Wrap UV');
    fUV.add(this.uvParams, 'bakeToMesh').name('Bake UV Scale to Mesh');
    fUV.open();

    const fBump = this.guiMaterial.addFolder('Bump & Normal Map');
    this.guiMaterialBumpFolder = fBump;
    this.materialControllers['bumpInfo'] = fBump.add(this.materialParams, 'bumpInfo').name('Map').listen();
    this.materialControllers['bumpLevel'] = fBump
      .add(this.materialParams, 'bumpLevel', 0, 5, 0.05)
      .name('Intensity')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat) beginMatPropEdit(mat);
        this.app.service.setBumpLevel(v);
      })
      .onFinishChange(() => commitMatPropEdit('Change Bump Intensity'));
    this.materialControllers['invertNormalMapX'] = fBump
      .add(this.materialParams, 'invertNormalMapX')
      .name('Invert X')
      .onChange((v: boolean) => {
        this.app.service.setInvertNormalMapX(v);
      });
    this.materialControllers['invertNormalMapY'] = fBump
      .add(this.materialParams, 'invertNormalMapY')
      .name('Invert Y (DirectX)')
      .onChange((v: boolean) => {
        this.app.service.setInvertNormalMapY(v);
      });
    this.materialControllers['useParallax'] = fBump
      .add(this.materialParams, 'useParallax')
      .name('Parallax Mapping')
      .onChange((v: boolean) => {
        this.app.service.setUseParallax(v);
      });
    this.materialControllers['useParallaxOcclusion'] = fBump
      .add(this.materialParams, 'useParallaxOcclusion')
      .name('Parallax Occlusion')
      .onChange((v: boolean) => {
        this.app.service.setUseParallaxOcclusion(v);
      });
    this.materialControllers['parallaxScaleBias'] = fBump
      .add(this.materialParams, 'parallaxScaleBias', 0, 0.2, 0.005)
      .name('Parallax Depth')
      .onChange((v: number) => {
        const mat = this.app.service.getSelectedMaterial();
        if (mat) beginMatPropEdit(mat);
        this.app.service.setParallaxScaleBias(v);
      })
      .onFinishChange(() => commitMatPropEdit('Change Parallax Depth'));
    fBump.add(this.materialParams, 'loadBumpTexture').name('Load Normal Map...');
    fBump.add(this.materialParams, 'generateNormalFromDiffuse').name('Generate from Texture');
    fBump.add(this.materialParams, 'removeBumpTexture').name('Remove Normal Map');
    fBump.open();

    // 4. Primitive Creation GUI
    const containerCreate = document.getElementById('gui-create-container') || document.getElementById('gui-container-create');
    this.guiCreate = new dat.GUI({ autoPlace: false, width: 310 });
    containerCreate?.appendChild(this.guiCreate.domElement);

    this.guiCreate
      .add(this.createParams, 'shape', [
        'Box',
        'Sphere',
        'Cylinder',
        'Cone',
        'Capsule',
        'Torus',
        'TorusKnot',
        'Plane',
        'Disc',
        'Ground',
        'Polyhedron',
      ])
      .name('Shape')
      .onChange((val: string) => {
        this.app.updateCreateShapeVisibility(val);
      });

    this.createControllers['name'] = this.guiCreate.add(this.createParams, 'name').name('Name');

    const fDim = this.guiCreate.addFolder('Dimensions');
    this.createControllers['size'] = fDim.add(this.createParams, 'size', 0.1, 10, 0.1).name('Size');
    this.createControllers['width'] = fDim.add(this.createParams, 'width', 0.1, 10, 0.1).name('Width (X)');
    this.createControllers['height'] = fDim.add(this.createParams, 'height', 0.1, 10, 0.1).name('Height (Y)');
    this.createControllers['depth'] = fDim.add(this.createParams, 'depth', 0.1, 10, 0.1).name('Depth (Z)');
    this.createControllers['diameter'] = fDim.add(this.createParams, 'diameter', 0.1, 10, 0.1).name('Diameter');
    this.createControllers['thickness'] = fDim.add(this.createParams, 'thickness', 0.05, 2, 0.05).name('Thickness / Tube');
    this.createControllers['tessellation'] = fDim.add(this.createParams, 'tessellation', 3, 64, 1).name('Segments');
    this.createControllers['subdivisions'] = fDim.add(this.createParams, 'subdivisions', 1, 32, 1).name('Subdivisions');
    this.createControllers['polyType'] = fDim
      .add(this.createParams, 'polyType', [
        '0: Tetrahedron (4)',
        '1: Octahedron (8)',
        '2: Dodecahedron (12)',
        '3: Icosahedron (20)',
        '4: Rhombicuboctahedron (26)',
      ])
      .name('Polyhedron Type');
    fDim.open();

    const fCreateMat = this.guiCreate.addFolder('Initial Material');
    fCreateMat.addColor(this.createParams, 'color').name('Color');
    fCreateMat.add(this.createParams, 'roughness', 0, 1, 0.05).name('Roughness');
    fCreateMat.add(this.createParams, 'metallic', 0, 1, 0.05).name('Metallic');
    fCreateMat.open();

    const ctrlCreateNow = this.guiCreate.add(this.createParams, 'createNow').name('Spawn at Origin');
    const ctrlClickToPlace = this.guiCreate.add(this.createParams, 'clickToPlace').name('Pick & Place in 3D');

    this.createControllers['createNow'] = ctrlCreateNow;
    this.createControllers['clickToPlace'] = ctrlClickToPlace;

    const liCreateNow = ctrlCreateNow.domElement.closest('li') || (ctrlCreateNow as any).__li;
    const liClickToPlace = ctrlClickToPlace.domElement.closest('li') || (ctrlClickToPlace as any).__li;

    if (liCreateNow) {
      liCreateNow.classList.add('tool-btn', 'tool-btn-primary', 'btn-block');
      liCreateNow.setAttribute('title', 'Spawn current primitive at the world origin (0, 0, 0)');
    }
    if (liClickToPlace) {
      liClickToPlace.classList.add('tool-btn', 'tool-btn-primary', 'btn-block');
      liClickToPlace.setAttribute('title', 'Click directly in the 3D viewport to place the primitive on the grid or surface');
    }

    this.app.updateCreateShapeVisibility(this.createParams.shape);

    // 5. Constructive Solid Geometryg GUI
    const containerCSG = document.getElementById('gui-csg-container') || document.getElementById('gui-container-csg');
    this.guiCSG = new dat.GUI({ autoPlace: false, width: 310 });
    containerCSG?.appendChild(this.guiCSG.domElement);

    const fMeshes = this.guiCSG.addFolder('Target & Tool Meshes');
    this.csgControllers['targetMesh'] = fMeshes
      .add(this.csgParams, 'targetMesh', ['None'])
      .name('Target Mesh')
      .onChange((val) => {
        this.csgParams.targetMesh = val;
      });
    fMeshes.add(this.csgParams, 'useSelectedAsTarget').name('Set Target (Selected)');
    this.csgControllers['toolMesh'] = fMeshes
      .add(this.csgParams, 'toolMesh', ['None'])
      .name('Tool / Cutter')
      .onChange((val) => {
        this.csgParams.toolMesh = val;
      });
    fMeshes.add(this.csgParams, 'useSelectedAsTool').name('Set Tool (Selected)');
    fMeshes.add(this.csgParams, 'swapTargetAndTool').name('Swap Target & Tool');
    fMeshes.add(this.csgParams, 'keepToolMesh').name('Keep Tool Mesh');
    fMeshes.open();

    const fCutters = this.guiCSG.addFolder('Quick Sculpt Cutters');
    fCutters.add(this.csgParams, 'addCutterBox').name('Add Box Cutter');
    fCutters.add(this.csgParams, 'addCutterCylinder').name('Add Cylinder Cutter');
    fCutters.add(this.csgParams, 'addCutterSphere').name('Add Sphere Cutter');
    fCutters.open();

    const fOps = this.guiCSG.addFolder('Boolean Operations');
    fOps.add(this.csgParams, 'subtract').name('Subtract / Cut Out (A - B)');
    fOps.add(this.csgParams, 'union').name('Union / Fuse (A + B)');
    fOps.add(this.csgParams, 'intersect').name('Intersect (A ∩ B)');
    fOps.open();

    // 6. Facet & Vertex Editor GUI
    const containerFacet = document.getElementById('gui-facet-container') || document.getElementById('gui-container-facet');
    this.guiFacet = new dat.GUI({ autoPlace: false, width: 280 });
    containerFacet?.appendChild(this.guiFacet.domElement);
    this.guiFacet
      .add(this.facetParams, 'active')
      .name('Enable Face Pick')
      .onChange((v) => {
        if (v) {
          this.app.activateExclusive3DTool('facet_editor');
        } else {
          this.app.service.toggleFacetEditor(false);
        }
      });
    this.guiFacet.add(this.facetParams, 'extrudeDist', 0.05, 5, 0.05).name('Distance');
    this.guiFacet.add(this.facetParams, 'extrudeNow').name('Extrude Face');
    this.guiFacet.add(this.facetParams, 'deleteFacet').name('Delete Face');
    this.guiFacet.add(this.facetParams, 'flipNormal').name('Invert Normal');

    // 7. Animations GUI (Babylon Sandbox Style)
    const containerAnim = document.getElementById('gui-anim-container') || document.getElementById('gui-container-anim');
    this.guiAnim = new dat.GUI({ autoPlace: false, width: 420 });
    containerAnim?.appendChild(this.guiAnim.domElement);

    this.animControllers['clip'] = this.guiAnim
      .add(this.animParams, 'clip', ['None'])
      .name('Clip')
      .onChange((name: string) => {
        this.app.selectAnimationGroup(name);
      });

    const ctrlPlay = this.guiAnim.add(this.animParams, 'play').name('Play');
    const ctrlPause = this.guiAnim.add(this.animParams, 'pause').name('Pause');
    const ctrlStop = this.guiAnim.add(this.animParams, 'stop').name('Stop');

    // Group Play, Pause, Stop into a single horizontal row with Lucide icons
    const animBtnRow = document.createElement('div');
    animBtnRow.className = 'anim-btn-group';
    const liPlay = ctrlPlay.domElement.closest('li') || ctrlPlay.domElement;
    const liPause = ctrlPause.domElement.closest('li') || ctrlPause.domElement;
    const liStop = ctrlStop.domElement.closest('li') || ctrlStop.domElement;

    const setTransportIcon = (li: Element, icon: string, label: string) => {
      const propName = li.querySelector('.property-name');
      if (propName) {
        propName.innerHTML = `<i class="app-icon anim-player-icon" data-lucide="${icon}"></i><span>${label}</span>`;
      }
    };
    setTransportIcon(liPlay, 'play', 'Play');
    setTransportIcon(liPause, 'pause', 'Pause');
    setTransportIcon(liStop, 'square', 'Stop');

    if (liPlay.parentElement) {
      liPlay.parentElement.insertBefore(animBtnRow, liPlay);
      animBtnRow.appendChild(liPlay);
      animBtnRow.appendChild(liPause);
      animBtnRow.appendChild(liStop);
    }

    this.animControllers['loop'] = this.guiAnim
      .add(this.animParams, 'loop')
      .name('Loop')
      .onChange((v: boolean) => {
        this.app.service.setAnimationLoop(v);
      });

    this.animControllers['speed'] = this.guiAnim
      .add(this.animParams, 'speed', 0.1, 2.5, 0.1)
      .name('Speed')
      .onChange((v: number) => {
        this.app.service.setAnimationSpeed(v);
      });

    // Visual NLE-style Timeline Scrubber (replaces the plain dat.GUI number slider)
    this.animControllers['frame'] = this.createAnimTimelineWidget(containerAnim);

    this.setupColorPickerEnhancements();
  }

  private initMeshPropertiesUI(containerMesh: HTMLElement | null): void {
    if (!containerMesh) return;
    containerMesh.innerHTML = '';

    // 1. Identity Row (Name + Visibility toggle)
    const identityRow = document.createElement('div');
    identityRow.className = 'mesh-props-identity';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.id = 'meshPropNameInput';
    nameInput.className = 'tool-input mesh-props-name-input';
    nameInput.placeholder = 'No selection';
    nameInput.setAttribute('aria-label', 'Object Name');
    nameInput.autocomplete = 'off';
    nameInput.spellcheck = false;
    this.meshNameInput = nameInput;

    const visBtn = document.createElement('button');
    visBtn.type = 'button';
    visBtn.id = 'meshPropVisibleBtn';
    visBtn.className = 'tool-action-btn mesh-props-vis-btn';
    visBtn.title = 'Toggle Visibility';
    visBtn.setAttribute('aria-label', 'Toggle Visibility');
    visBtn.setAttribute('aria-pressed', 'true');
    visBtn.innerHTML = '<i class="app-icon" data-lucide="eye"></i>';
    this.meshVisibleBtn = visBtn;

    identityRow.appendChild(nameInput);
    identityRow.appendChild(visBtn);
    containerMesh.appendChild(identityRow);

    const commitRename = (newName: string) => {
      const node = this.getSingleSelectedNode();
      if (!node) return;
      const renamed = this.app.service.renameNode(node, newName);
      if (!renamed) {
        this.meshParams.name = node.name;
        nameInput.value = node.name;
      } else {
        this.meshParams.name = node.name;
        nameInput.value = node.name;
      }
    };

    nameInput.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        commitRename(nameInput.value);
        nameInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const node = this.getSingleSelectedNode();
        nameInput.value = node ? node.name : this.meshParams.name;
        nameInput.blur();
      }
    });

    nameInput.addEventListener('blur', () => {
      const node = this.getSingleSelectedNode();
      if (node && nameInput.value !== node.name) {
        commitRename(nameInput.value);
      }
    });

    const applyVisibility = (v: boolean) => {
      const node = this.getSingleSelectedNode();
      if (!node) return;
      if (node instanceof Mesh) {
        if (node.isVisible === v) return;
        const prev = node.isVisible;
        node.isVisible = v;
        this.meshParams.visible = v;
        this.updateVisibilityButtonUI(v, false);
        this.app.service.recordAction({
          name: `${v ? 'Show' : 'Hide'} "${node.name}"`,
          undo: () => {
            if (!node.isDisposed()) node.isVisible = prev;
          },
          redo: () => {
            if (!node.isDisposed()) node.isVisible = v;
          },
        });
        this.app.service.events.onSceneModified?.();
        return;
      }
      const descMeshes = this.app.service.collectNodeAndDescendants(node).meshes;
      if (descMeshes.length === 0) return;
      const beforeStates = descMeshes.map((m) => ({ mesh: m, visible: m.isVisible }));
      const anyChanged = beforeStates.some((s) => s.visible !== v);
      if (!anyChanged) return;
      for (const m of descMeshes) {
        m.isVisible = v;
      }
      this.meshParams.visible = v;
      this.updateVisibilityButtonUI(v, false);
      this.app.service.recordAction({
        name: `${v ? 'Show' : 'Hide'} "${node.name}"`,
        undo: () => {
          for (const s of beforeStates) {
            if (!s.mesh.isDisposed()) s.mesh.isVisible = s.visible;
          }
        },
        redo: () => {
          for (const s of beforeStates) {
            if (!s.mesh.isDisposed()) s.mesh.isVisible = v;
          }
        },
      });
      this.app.service.events.onSceneModified?.();
    };

    visBtn.addEventListener('click', () => {
      applyVisibility(!this.meshParams.visible);
    });

    // 2. Transform & Pivot Section using reusable Vector3Control components
    const transformSection = document.createElement('details');
    transformSection.className = 'mesh-props-section';
    transformSection.open = true;
    transformSection.innerHTML = `
      <summary class="mesh-props-section-summary">
        <span class="mesh-props-section-title"><i class="app-icon" data-lucide="move-3d"></i> Transform</span>
        <i class="app-icon mesh-props-chevron" data-lucide="chevron-down"></i>
      </summary>
    `;
    const transformBody = document.createElement('div');
    transformBody.className = 'mesh-props-section-body';
    transformSection.appendChild(transformBody);
    containerMesh.appendChild(transformSection);

    let pendingMeshTransform: {
      node: TransformNode;
      pos: Vector3;
      rot: Vector3;
      rotQuat: Quaternion | null;
      scale: Vector3;
      pivot: Vector3;
    } | null = null;

    const capturePendingMeshTransform = () => {
      const node = this.getSingleSelectedNode();
      if (!node) return;
      if (!pendingMeshTransform || pendingMeshTransform.node !== node) {
        pendingMeshTransform = {
          node,
          pos: node.position.clone(),
          rot: node.rotation.clone(),
          rotQuat: node.rotationQuaternion ? node.rotationQuaternion.clone() : null,
          scale: node.scaling.clone(),
          pivot: this.app.service.getNodePivotPoint(node),
        };
      }
      this.isDraggingGuiSlider = true;
    };

    const commitPendingMeshTransform = (label: string) => {
      this.isDraggingGuiSlider = false;
      const before = pendingMeshTransform;
      pendingMeshTransform = null;
      if (!before || before.node.isDisposed()) return;
      const node = before.node;
      const afterPos = node.position.clone();
      const afterRot = node.rotation.clone();
      const afterRotQuat = node.rotationQuaternion ? node.rotationQuaternion.clone() : null;
      const afterScale = node.scaling.clone();
      const afterPivot = this.app.service.getNodePivotPoint(node);

      const posChanged = Vector3.DistanceSquared(before.pos, afterPos) > 1e-10;
      const scaleChanged = Vector3.DistanceSquared(before.scale, afterScale) > 1e-10;
      const pivotChanged = Vector3.DistanceSquared(before.pivot, afterPivot) > 1e-10;
      const rotChanged =
        before.rotQuat && afterRotQuat
          ? !before.rotQuat.equalsWithEpsilon(afterRotQuat, 1e-5)
          : Vector3.DistanceSquared(before.rot, afterRot) > 1e-10 || Boolean(before.rotQuat) !== Boolean(afterRotQuat);

      if (posChanged || rotChanged || scaleChanged || pivotChanged) {
        this.app.service.recordAction({
          name: `${label} "${node.name}"`,
          undo: () => {
            if (node.isDisposed()) return;
            this.app.service.setNodePivotPoint(node, before.pivot, false);
            node.position.copyFrom(before.pos);
            node.rotation.copyFrom(before.rot);
            node.rotationQuaternion = before.rotQuat ? before.rotQuat.clone() : null;
            node.scaling.copyFrom(before.scale);
            node.computeWorldMatrix(true);
          },
          redo: () => {
            if (node.isDisposed()) return;
            this.app.service.setNodePivotPoint(node, afterPivot, false);
            node.position.copyFrom(afterPos);
            node.rotation.copyFrom(afterRot);
            node.rotationQuaternion = afterRotQuat ? afterRotQuat.clone() : null;
            node.scaling.copyFrom(afterScale);
            node.computeWorldMatrix(true);
          },
        });
        this.app.service.events.onSceneModified?.();
      }
    };

    const syncMeshParamsFromNode = (node: TransformNode) => {
      this.meshParams.posX = parseFloat(node.position.x.toFixed(3));
      this.meshParams.posY = parseFloat(node.position.y.toFixed(3));
      this.meshParams.posZ = parseFloat(node.position.z.toFixed(3));

      const rot = this.app.service.getMeshRotationDegrees(node);
      this.meshParams.rotX = parseFloat(rot.x.toFixed(1));
      this.meshParams.rotY = parseFloat(rot.y.toFixed(1));
      this.meshParams.rotZ = parseFloat(rot.z.toFixed(1));

      this.meshParams.scaleX = parseFloat(node.scaling.x.toFixed(3));
      this.meshParams.scaleY = parseFloat(node.scaling.y.toFixed(3));
      this.meshParams.scaleZ = parseFloat(node.scaling.z.toFixed(3));

      const pivot = this.app.service.getNodePivotPoint(node);
      this.meshParams.pivotX = parseFloat(pivot.x.toFixed(3));
      this.meshParams.pivotY = parseFloat(pivot.y.toFixed(3));
      this.meshParams.pivotZ = parseFloat(pivot.z.toFixed(3));
    };

    const posControl = new Vector3Control({
      id: 'meshPropPosition',
      label: 'Position',
      icon: 'move',
      step: 0.05,
      fineStep: 0.005,
      coarseStep: 0.5,
      precision: 3,
      defaultValue: { x: 0, y: 0, z: 0 },
      onChange: (v: Vec3Like) => {
        const node = this.getSingleSelectedNode();
        if (!node) return;
        capturePendingMeshTransform();
        node.position.set(v.x, v.y, v.z);
        node.computeWorldMatrix(true);
        this.app.service.markRenderDirty();
        syncMeshParamsFromNode(node);
      },
      onCommit: () => commitPendingMeshTransform('Move'),
      onDragStateChange: (dragging) => {
        this.isDraggingGuiSlider = dragging;
        if (!dragging) pendingMeshTransform = null;
      },
    });

    const rotControl = new Vector3Control({
      id: 'meshPropRotation',
      label: 'Rotation',
      icon: 'rotate-3d',
      unit: '°',
      step: 1,
      fineStep: 0.1,
      coarseStep: 15,
      precision: 1,
      defaultValue: { x: 0, y: 0, z: 0 },
      onChange: (v: Vec3Like, detail) => {
        const node = this.getSingleSelectedNode();
        if (!node) return;
        capturePendingMeshTransform();
        if (detail.axis) {
          this.app.service.setMeshRotationDegrees(node, detail.axis, v[detail.axis]);
        } else {
          const degToRad = Math.PI / 180;
          if (node.rotationQuaternion) {
            node.rotationQuaternion = Quaternion.FromEulerAngles(v.x * degToRad, v.y * degToRad, v.z * degToRad);
          } else {
            node.rotation.set(v.x * degToRad, v.y * degToRad, v.z * degToRad);
          }
        }
        node.computeWorldMatrix(true);
        this.app.service.markRenderDirty();
        syncMeshParamsFromNode(node);
      },
      onCommit: () => commitPendingMeshTransform('Rotate'),
      onDragStateChange: (dragging) => {
        this.isDraggingGuiSlider = dragging;
        if (!dragging) pendingMeshTransform = null;
      },
    });

    const scaleControl = new Vector3Control({
      id: 'meshPropScale',
      label: 'Scale',
      icon: 'maximize-2',
      step: 0.05,
      fineStep: 0.01,
      coarseStep: 0.5,
      min: 0.001,
      precision: 3,
      defaultValue: { x: 1, y: 1, z: 1 },
      value: { x: 1, y: 1, z: 1 },
      linkable: true,
      linked: false,
      linkMode: 'proportional',
      onChange: (v: Vec3Like) => {
        const node = this.getSingleSelectedNode();
        if (!node) return;
        capturePendingMeshTransform();
        node.scaling.set(v.x, v.y, v.z);
        node.computeWorldMatrix(true);
        this.app.service.markRenderDirty();
        syncMeshParamsFromNode(node);
      },
      onCommit: () => commitPendingMeshTransform('Scale'),
      onDragStateChange: (dragging) => {
        this.isDraggingGuiSlider = dragging;
        if (!dragging) pendingMeshTransform = null;
      },
    });

    const divider = document.createElement('div');
    divider.className = 'mesh-props-divider';

    const pivotControl = new Vector3Control({
      id: 'meshPropPivot',
      label: 'Pivot',
      icon: 'crosshair',
      step: 0.05,
      fineStep: 0.005,
      coarseStep: 0.5,
      precision: 3,
      defaultValue: { x: 0, y: 0, z: 0 },
      actions: [
        {
          id: 'bottom-center',
          icon: 'arrow-down-to-line',
          title: 'Set pivot to bottom-center of geometry',
          onClick: () => this.app.service.setSelectedPivotToBottomCenter(),
        },
        {
          id: 'center-pivot',
          icon: 'target',
          title: 'Center pivot to visual geometry center',
          onClick: () => this.app.service.centerSelectedPivot(),
        },
      ],
      onChange: (v: Vec3Like) => {
        const node = this.getSingleSelectedNode();
        if (!node) return;
        capturePendingMeshTransform();
        this.app.service.setNodePivotPoint(node, new Vector3(v.x, v.y, v.z), true);
        // If rotated or scaled, position compensates so the mesh stays visually stationary; sync Position display
        posControl.setValue(node.position);
        syncMeshParamsFromNode(node);
      },
      onCommit: () => commitPendingMeshTransform('Change Pivot'),
      onDragStateChange: (dragging) => {
        this.isDraggingGuiSlider = dragging;
        if (!dragging) pendingMeshTransform = null;
      },
    });

    transformBody.appendChild(posControl.element);
    transformBody.appendChild(rotControl.element);
    transformBody.appendChild(scaleControl.element);
    transformBody.appendChild(divider);
    transformBody.appendChild(pivotControl.element);

    this.meshVectorControls = {
      position: posControl,
      rotation: rotControl,
      scale: scaleControl,
      pivot: pivotControl,
    };

    // 3. Mesh Tools Section
    const toolsSection = document.createElement('details');
    toolsSection.className = 'mesh-props-section';
    toolsSection.open = true;
    toolsSection.innerHTML = `
      <summary class="mesh-props-section-summary">
        <span class="mesh-props-section-title"><i class="app-icon" data-lucide="wrench"></i> Mesh Tools</span>
        <i class="app-icon mesh-props-chevron" data-lucide="chevron-down"></i>
      </summary>
    `;
    const toolsBody = document.createElement('div');
    toolsBody.className = 'mesh-props-section-body';

    const toolsGrid = document.createElement('div');
    toolsGrid.className = 'mesh-props-tools-grid';

    const toolActions: Array<{
      id: string;
      label: string;
      icon: string;
      title: string;
      span2?: boolean;
      onClick: () => void;
    }> = [
      {
        id: 'btnMeshSnapToGround',
        label: 'Snap to Ground',
        icon: 'arrow-down-circle',
        title: 'Drop selected object onto the ground plane (Y = 0)',
        onClick: () => this.meshParams.snapToGround(),
      },
      {
        id: 'btnMeshCenterPivot',
        label: 'Center Pivot',
        icon: 'crosshair',
        title: 'Center origin and pivot to visual geometry center',
        onClick: () => this.meshParams.centerOrigin(),
      },
      {
        id: 'btnMeshBakeTransform',
        label: 'Bake Transform',
        icon: 'check-circle-2',
        title: 'Bake position, rotation, scale, and pivot into mesh vertices',
        onClick: () => this.meshParams.bakeTransform(),
      },
      {
        id: 'btnMeshSeparateParts',
        label: 'Separate Parts',
        icon: 'scissors',
        title: 'Split disconnected mesh parts into separate scene meshes',
        onClick: () => this.meshParams.separateLooseParts(),
      },
      {
        id: 'btnMeshMergeMeshes',
        label: 'Merge Meshes',
        icon: 'combine',
        title: 'Combine multiple selected meshes into a single mesh',
        span2: true,
        onClick: () => this.meshParams.mergeMeshes(),
      },
    ];

    for (const tool of toolActions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = tool.id;
      btn.className = `tool-btn tool-btn-secondary tool-btn-sm${tool.span2 ? ' tool-btn-span-2' : ''}`;
      btn.title = tool.title;
      btn.innerHTML = `<i class="app-icon" data-lucide="${tool.icon}"></i><span>${tool.label}</span>`;
      btn.addEventListener('click', tool.onClick);
      toolsGrid.appendChild(btn);
    }

    toolsBody.appendChild(toolsGrid);
    toolsSection.appendChild(toolsBody);
    containerMesh.appendChild(toolsSection);

    // 4. Backwards-compatible controller adapters for meshControllers callers & tests
    const makeAxisAdapter = (
      paramKey: 'posX' | 'posY' | 'posZ' | 'rotX' | 'rotY' | 'rotZ' | 'scaleX' | 'scaleY' | 'scaleZ' | 'pivotX' | 'pivotY' | 'pivotZ',
      control: Vector3Control,
      axis: 'x' | 'y' | 'z'
    ): dat.GUIController => {
      const adapter: any = {
        domElement: control.getInputElement(axis),
        getValue: () => this.meshParams[paramKey],
        setValue: (v: number) => {
          this.meshParams[paramKey] = v;
          control.setAxisValue(axis, v, { emit: true });
          return adapter;
        },
        updateDisplay: () => {
          control.setAxisValue(axis, this.meshParams[paramKey]);
          return adapter;
        },
      };
      return adapter as dat.GUIController;
    };

    const nameAdapter: any = {
      domElement: nameInput,
      __onFinishChange: commitRename,
      getValue: () => this.meshParams.name,
      setValue: (v: string) => {
        this.meshParams.name = v;
        nameInput.value = v;
        return nameAdapter;
      },
      updateDisplay: () => {
        if (document.activeElement !== nameInput) {
          nameInput.value = this.meshParams.name;
        }
        return nameAdapter;
      },
    };
    this.meshControllers['name'] = nameAdapter as dat.GUIController;

    const visAdapter: any = {
      domElement: visBtn,
      getValue: () => this.meshParams.visible,
      setValue: (v: boolean) => {
        applyVisibility(Boolean(v));
        return visAdapter;
      },
      updateDisplay: () => {
        this.updateVisibilityButtonUI(this.meshParams.visible, !this.getSingleSelectedNode());
        return visAdapter;
      },
    };
    this.meshControllers['visible'] = visAdapter as dat.GUIController;

    this.meshControllers['posX'] = makeAxisAdapter('posX', posControl, 'x');
    this.meshControllers['posY'] = makeAxisAdapter('posY', posControl, 'y');
    this.meshControllers['posZ'] = makeAxisAdapter('posZ', posControl, 'z');
    this.meshControllers['rotX'] = makeAxisAdapter('rotX', rotControl, 'x');
    this.meshControllers['rotY'] = makeAxisAdapter('rotY', rotControl, 'y');
    this.meshControllers['rotZ'] = makeAxisAdapter('rotZ', rotControl, 'z');
    this.meshControllers['scaleX'] = makeAxisAdapter('scaleX', scaleControl, 'x');
    this.meshControllers['scaleY'] = makeAxisAdapter('scaleY', scaleControl, 'y');
    this.meshControllers['scaleZ'] = makeAxisAdapter('scaleZ', scaleControl, 'z');
    this.meshControllers['pivotX'] = makeAxisAdapter('pivotX', pivotControl, 'x');
    this.meshControllers['pivotY'] = makeAxisAdapter('pivotY', pivotControl, 'y');
    this.meshControllers['pivotZ'] = makeAxisAdapter('pivotZ', pivotControl, 'z');

    this.app.refreshIcons?.();
    this.updateMeshGUI();
  }

  private updateVisibilityButtonUI(visible: boolean, disabled: boolean): void {
    if (!this.meshVisibleBtn) return;
    this.meshVisibleBtn.disabled = disabled;
    this.meshVisibleBtn.setAttribute('aria-pressed', String(visible));
    this.meshVisibleBtn.title = visible ? 'Visible — click to hide' : 'Hidden — click to show';
    this.meshVisibleBtn.setAttribute('aria-label', this.meshVisibleBtn.title);
    this.meshVisibleBtn.innerHTML = `<i class="app-icon" data-lucide="${visible ? 'eye' : 'eye-off'}"></i>`;
    this.app.refreshIcons?.();
  }

  /**
   * Builds a visual NLE/Blender-style Animation Player timeline (ruler with frame ticks,
   * active clip bar, keyframe markers, playhead needle, frame/timecode readout, and
   * frame-step buttons) backed by a native accessible `<input type="range">`, returning
   * a controller adapter compatible with existing `animControllers['frame']` callers.
   */
  private createAnimTimelineWidget(containerAnim: HTMLElement | null): dat.GUIController {
    let minFrame = 0;
    let maxFrame = 100;
    let cachedFps = 30;
    let lastRenderedRangeKey = '';
    let lastFrameText = '';
    let lastTimeText = '';
    let lastPaintMs = 0;

    const root = document.createElement('div');
    root.className = 'anim-player-timeline';
    root.innerHTML = `
      <div class="anim-tl-header">
        <div class="anim-tl-meta">
          <span class="anim-tl-frame-pill" data-tl-frame>F 0 / 100</span>
          <span class="anim-tl-time" data-tl-time>0.00s / 3.33s</span>
        </div>
        <div class="anim-tl-step-btns">
          <button type="button" class="anim-tl-step-btn" data-tl-step="start" title="Jump to Start" aria-label="Jump to Start"><i class="app-icon anim-player-icon" data-lucide="skip-back"></i></button>
          <button type="button" class="anim-tl-step-btn" data-tl-step="prev" title="Previous Frame" aria-label="Previous Frame"><i class="app-icon anim-player-icon" data-lucide="chevron-left"></i></button>
          <button type="button" class="anim-tl-step-btn" data-tl-step="next" title="Next Frame" aria-label="Next Frame"><i class="app-icon anim-player-icon" data-lucide="chevron-right"></i></button>
          <button type="button" class="anim-tl-step-btn" data-tl-step="end" title="Jump to End" aria-label="Jump to End"><i class="app-icon anim-player-icon" data-lucide="skip-forward"></i></button>
        </div>
      </div>
      <div class="anim-tl-stage">
        <div class="anim-tl-ruler" data-tl-ruler aria-hidden="true"></div>
        <div class="anim-tl-lane" aria-hidden="true">
          <div class="anim-tl-grid" data-tl-grid></div>
          <div class="anim-tl-clip-bar">
            <div class="anim-tl-progress-fill" data-tl-fill></div>
            <span class="anim-tl-clip-name" data-tl-clip-name>No animation</span>
          </div>
          <div class="anim-tl-keyframes" data-tl-keyframes></div>
        </div>
        <div class="anim-tl-playhead" data-tl-playhead aria-hidden="true">
          <div class="anim-tl-playhead-inner">
            <div class="anim-tl-playhead-cap"></div>
            <div class="anim-tl-playhead-line"></div>
          </div>
        </div>
        <input
          type="range"
          class="anim-tl-range"
          min="0"
          max="100"
          step="1"
          value="0"
          aria-label="Animation timeline scrubber"
        />
      </div>
    `;
    containerAnim?.appendChild(root);

    const dialogEl = root.closest('.floating-dialog') as HTMLElement | null;
    const stage = root.querySelector('.anim-tl-stage') as HTMLElement;
    const rulerEl = root.querySelector('[data-tl-ruler]') as HTMLElement;
    const gridEl = root.querySelector('[data-tl-grid]') as HTMLElement;
    const fillEl = root.querySelector('[data-tl-fill]') as HTMLElement;
    const playheadEl = root.querySelector('[data-tl-playhead]') as HTMLElement;
    const clipNameEl = root.querySelector('[data-tl-clip-name]') as HTMLElement;
    const keyframesEl = root.querySelector('[data-tl-keyframes]') as HTMLElement;
    const framePillEl = root.querySelector('[data-tl-frame]') as HTMLElement;
    const timeEl = root.querySelector('[data-tl-time]') as HTMLElement;
    const rangeInput = root.querySelector('.anim-tl-range') as HTMLInputElement;

    const pickNiceStep = (span: number): number => {
      if (span <= 0) return 10;
      const raw = span / 6;
      const steps = [1, 2, 5, 10, 15, 20, 25, 30, 50, 100, 200, 250, 500, 1000];
      for (const s of steps) {
        if (s >= raw) return s;
      }
      return Math.ceil(raw / 500) * 500;
    };

    const renderTicksAndMarkers = () => {
      const ag = this.app.service?.activeAnimationGroup;
      const clipLabel = ag?.name || (this.animParams.clip && this.animParams.clip !== 'None' ? this.animParams.clip : 'No animation');
      const key = `${minFrame}:${maxFrame}:${clipLabel}:${ag?.targetedAnimations?.length || 0}`;
      if (key === lastRenderedRangeKey) return;
      lastRenderedRangeKey = key;

      const fps = ag?.targetedAnimations?.[0]?.animation?.framePerSecond;
      cachedFps = typeof fps === 'number' && fps > 0 ? fps : 30;
      rangeInput.min = String(minFrame);
      rangeInput.max = String(maxFrame);
      clipNameEl.textContent = clipLabel;

      const span = Math.max(1, maxFrame - minFrame);
      const majorStep = pickNiceStep(span);
      const minorDivs = majorStep >= 10 ? 5 : majorStep >= 4 ? 2 : 1;
      const minorStep = majorStep / minorDivs;

      const rulerParts: string[] = [];
      const gridParts: string[] = [];

      const firstTick = Math.ceil(minFrame / minorStep) * minorStep;
      for (let t = firstTick; t <= maxFrame + 1e-4; t += minorStep) {
        const pct = ((t - minFrame) / span) * 100;
        if (pct < -0.5 || pct > 100.5) continue;
        const clampedPct = Math.max(0, Math.min(100, pct));
        const isMajor = Math.abs(Math.round(t / majorStep) * majorStep - t) < 1e-3;
        if (isMajor) {
          const label = Math.round(t);
          const edgeClass = clampedPct < 4 ? ' is-left' : clampedPct > 96 ? ' is-right' : '';
          rulerParts.push(
            `<span class="anim-tl-tick is-major${edgeClass}" style="left:${clampedPct.toFixed(2)}%"><i>${label}</i></span>`
          );
          gridParts.push(
            `<span class="anim-tl-gridline" style="left:${clampedPct.toFixed(2)}%"></span>`
          );
        } else {
          rulerParts.push(
            `<span class="anim-tl-tick is-minor" style="left:${clampedPct.toFixed(2)}%"></span>`
          );
        }
      }
      rulerEl.innerHTML = rulerParts.join('');
      gridEl.innerHTML = gridParts.join('');

      // Render subtle keyframe diamonds when the active clip has sparse authored keyframes
      const kfFrames = new Set<number>();
      if (ag?.targetedAnimations?.length) {
        for (const ta of ag.targetedAnimations) {
          const keys = ta.animation?.getKeys?.();
          if (!keys) continue;
          for (const k of keys) {
            if (typeof k.frame === 'number' && k.frame >= minFrame && k.frame <= maxFrame) {
              kfFrames.add(Math.round(k.frame * 10) / 10);
            }
          }
          if (kfFrames.size > 36) break;
        }
      }
      if (kfFrames.size > 0 && kfFrames.size <= 36) {
        keyframesEl.innerHTML = Array.from(kfFrames)
          .map((f) => {
            const pct = Math.max(0, Math.min(100, ((f - minFrame) / span) * 100));
            return `<span class="anim-tl-kf-dot" style="left:${pct.toFixed(2)}%"></span>`;
          })
          .join('');
      } else {
        keyframesEl.innerHTML = '';
      }
    };

    const syncDisplay = (force = false) => {
      if (!force && dialogEl && dialogEl.style.display === 'none') {
        return;
      }
      const now = performance.now();
      if (!force && now - lastPaintMs < 48) {
        return;
      }
      lastPaintMs = now;

      renderTicksAndMarkers();
      const span = Math.max(1e-5, maxFrame - minFrame);
      const cur = Math.max(minFrame, Math.min(maxFrame, Number(this.animParams.frame) || minFrame));
      const ratio = Math.max(0, Math.min(1, (cur - minFrame) / span));

      // Pure GPU-composited transforms (zero layout reflow during playback)
      fillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
      playheadEl.style.transform = `translate3d(${(ratio * 100).toFixed(3)}%, 0, 0)`;

      const curInt = Math.round(cur);
      const maxInt = Math.round(maxFrame);
      const frameText = `F ${curInt} / ${maxInt}`;
      if (frameText !== lastFrameText) {
        lastFrameText = frameText;
        framePillEl.textContent = frameText;
      }

      const curSec = Math.max(0, (cur - minFrame) / cachedFps);
      const totalSec = Math.max(0, (maxFrame - minFrame) / cachedFps);
      const timeText = `${curSec.toFixed(2)}s / ${totalSec.toFixed(2)}s`;
      if (timeText !== lastTimeText) {
        lastTimeText = timeText;
        timeEl.textContent = timeText;
      }

      if (force || document.activeElement === rangeInput) {
        rangeInput.value = String(cur);
        rangeInput.setAttribute('aria-valuetext', `Frame ${curInt} of ${maxInt}`);
      }
    };

    const seekTo = (frame: number) => {
      const clamped = Math.max(minFrame, Math.min(maxFrame, frame));
      this.animParams.frame = clamped;
      syncDisplay(true);
      this.app.service.setAnimFrame(clamped);
    };

    rangeInput.addEventListener('input', () => {
      seekTo(parseFloat(rangeInput.value));
    });
    rangeInput.addEventListener('focus', () => {
      stage.classList.add('is-focused');
      rangeInput.value = String(this.animParams.frame || minFrame);
    });
    rangeInput.addEventListener('blur', () => {
      stage.classList.remove('is-focused');
    });

    root.querySelectorAll<HTMLButtonElement>('[data-tl-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.tlStep;
        const cur = Number(this.animParams.frame) || minFrame;
        if (action === 'start') seekTo(minFrame);
        else if (action === 'end') seekTo(maxFrame);
        else if (action === 'prev') seekTo(cur - 1);
        else if (action === 'next') seekTo(cur + 1);
      });
    });

    syncDisplay(true);
    this.app.refreshIcons?.();

    const adapter: any = {
      domElement: root,
      min: (v: number) => {
        minFrame = Number.isFinite(v) ? v : 0;
        lastRenderedRangeKey = '';
        lastPaintMs = 0;
        return adapter;
      },
      max: (v: number) => {
        maxFrame = Number.isFinite(v) ? Math.max(minFrame + 1, v) : 100;
        lastRenderedRangeKey = '';
        lastPaintMs = 0;
        return adapter;
      },
      setValue: (v: number) => {
        this.animParams.frame = v;
        syncDisplay(true);
        return adapter;
      },
      updateDisplay: () => {
        syncDisplay(false);
        return adapter;
      },
    };
    return adapter as dat.GUIController;
  }

  private setupColorPickerEnhancements(): void {
    const scope = this.app.rootContainer || document;
    const colorRows = Array.from(scope.querySelectorAll('.dg .cr.color')) as HTMLElement[];

    const closeAllColorPickers = (exceptRow?: HTMLElement) => {
      for (const row of colorRows) {
        if (row === exceptRow) continue;
        row.classList.remove('color-picker-open');
        const sel = row.querySelector('.selector') as HTMLElement | null;
        if (sel) {
          sel.classList.remove('drag');
          sel.style.display = '';
        }
        const input = row.querySelector('input[type="text"]') as HTMLInputElement | null;
        if (input && document.activeElement === input) {
          input.blur();
        }
      }
      const allDialogs = Array.from(scope.querySelectorAll('.floating-dialog')) as HTMLElement[];
      for (const dlg of allDialogs) {
        if (exceptRow && dlg.contains(exceptRow)) continue;
        dlg.classList.remove('has-open-color-picker');
      }
    };

    // Enhance each dat.GUI ColorController instance
    const allGuis = [this.guiScene, this.guiMaterial, this.guiCreate].filter(Boolean);
    const collectColorControllers = (gui: dat.GUI): any[] => {
      const result: any[] = [];
      const controllers = (gui as any).__controllers || [];
      for (const ctrl of controllers) {
        if (ctrl && ctrl.__selector && ctrl.__saturation_field && ctrl.__hue_field) {
          result.push(ctrl);
        }
      }
      const folders = (gui as any).__folders || {};
      for (const folderName of Object.keys(folders)) {
        result.push(...collectColorControllers(folders[folderName]));
      }
      return result;
    };

    for (const gui of allGuis) {
      for (const ctrl of collectColorControllers(gui)) {
        let lastValidHue =
          typeof ctrl.__color?.__state?.h === 'number' && !Number.isNaN(ctrl.__color.__state.h) ? ctrl.__color.__state.h : 0;
        const origUpdateDisplay = ctrl.updateDisplay;

        ctrl.updateDisplay = function () {
          if (typeof this.__color?.__state?.h === 'number' && !Number.isNaN(this.__color.__state.h)) {
            lastValidHue = this.__color.__state.h;
          }
          const res = origUpdateDisplay.apply(this, arguments);
          try {
            if (this.__color?.__state) {
              if (Number.isNaN(this.__color.__state.h) || this.__color.__state.h === undefined) {
                this.__color.__state.h = lastValidHue;
              } else {
                lastValidHue = this.__color.__state.h;
              }
            }

            // Compute pure hue RGB for saturation gradient using standard CSS linear-gradient syntax
            const hNorm = (((lastValidHue % 360) + 360) % 360) / 60;
            const hi = Math.floor(hNorm) % 6;
            const f = hNorm - Math.floor(hNorm);
            const q = 1 - f;
            const t = f;
            const rgbArr = [
              [1, t, 0],
              [q, 1, 0],
              [0, 1, t],
              [0, q, 1],
              [t, 0, 1],
              [1, 0, q],
            ][hi] || [1, 0, 0];
            const hr = Math.round(rgbArr[0] * 255);
            const hg = Math.round(rgbArr[1] * 255);
            const hb = Math.round(rgbArr[2] * 255);
            const pureHueCss = `rgb(${hr}, ${hg}, ${hb})`;

            if (this.__saturation_field) {
              this.__saturation_field.style.backgroundImage = `linear-gradient(to right, #ffffff 0%, ${pureHueCss} 100%)`;
              const valField = this.__saturation_field.firstElementChild as HTMLElement | null;
              if (valField) {
                valField.style.backgroundImage = 'linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, #000000 100%)';
              }
            }
            if (this.__hue_field) {
              this.__hue_field.style.backgroundImage =
                'linear-gradient(to bottom, #ff0000 0%, #ff00ff 17%, #0000ff 34%, #00ffff 50%, #00ff00 67%, #ffff00 84%, #ff0000 100%)';
            }
          } catch {
            // Ignore style sync errors
          }
          return res;
        };

        ctrl.updateDisplay();
      }
    }

    // Attach robust open/close & z-index management to each .cr.color row
    for (const row of colorRows) {
      const dialog = row.closest('.floating-dialog') as HTMLElement | null;
      const selector = row.querySelector('.selector') as HTMLElement | null;
      const input = row.querySelector('input[type="text"]') as HTMLInputElement | null;
      let isDraggingPalette = false;

      const openPicker = () => {
        closeAllColorPickers(row);
        row.classList.add('color-picker-open');
        if (dialog) {
          this.app.bringDialogToFront(dialog);
          dialog.classList.add('has-open-color-picker');
        }
      };

      row.addEventListener('mouseenter', () => {
        openPicker();
      });

      row.addEventListener('pointerdown', () => {
        openPicker();
      });

      input?.addEventListener('focus', () => {
        openPicker();
      });

      selector?.addEventListener('pointerdown', () => {
        isDraggingPalette = true;
        openPicker();
        const onWindowPointerUp = () => {
          isDraggingPalette = false;
          selector.classList.remove('drag');
          if (!row.matches(':hover') && document.activeElement !== input) {
            row.classList.remove('color-picker-open');
            dialog?.classList.remove('has-open-color-picker');
          }
        };
        window.addEventListener('pointerup', onWindowPointerUp, { once: true });
        window.addEventListener('pointercancel', onWindowPointerUp, { once: true });
      });

      row.addEventListener('mouseleave', () => {
        if (!isDraggingPalette && document.activeElement !== input) {
          row.classList.remove('color-picker-open');
          dialog?.classList.remove('has-open-color-picker');
        }
      });
    }

    const rootTarget = this.app.rootContainer || document;
    rootTarget.addEventListener('pointerdown', (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const activeColorRow = target.closest('.cr.color') as HTMLElement | null;
      if (!activeColorRow) {
        closeAllColorPickers();
      }
    });

    this.app.addGlobalListener(window, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        closeAllColorPickers();
      }
    });
  }

  public updateSceneGUI(): void {
    for (const key in this.sceneControllers) {
      this.sceneControllers[key]?.updateDisplay();
    }
  }

  private getSingleSelectedNode(): TransformNode | null {
    const mesh = this.app.service.selectedMesh;
    if (mesh && !mesh.isDisposed()) return mesh;
    const active = this.app.service.selectedNodes.filter((n) => n && !n.isDisposed());
    if (active.length === 1) return active[0];
    return null;
  }

  public updateMeshGUI(): void {
    const node = this.getSingleSelectedNode();
    if (node) {
      this.meshParams.name = node.name;
      if (node instanceof Mesh) {
        this.meshParams.visible = node.isVisible;
      } else {
        const descMeshes = this.app.service.collectNodeAndDescendants(node).meshes;
        this.meshParams.visible = descMeshes.length === 0 ? true : descMeshes.some((m) => m.isVisible);
      }
      this.meshParams.posX = parseFloat(node.position.x.toFixed(3));
      this.meshParams.posY = parseFloat(node.position.y.toFixed(3));
      this.meshParams.posZ = parseFloat(node.position.z.toFixed(3));

      const rot = this.app.service.getMeshRotationDegrees(node);
      this.meshParams.rotX = parseFloat(rot.x.toFixed(1));
      this.meshParams.rotY = parseFloat(rot.y.toFixed(1));
      this.meshParams.rotZ = parseFloat(rot.z.toFixed(1));

      this.meshParams.scaleX = parseFloat(node.scaling.x.toFixed(3));
      this.meshParams.scaleY = parseFloat(node.scaling.y.toFixed(3));
      this.meshParams.scaleZ = parseFloat(node.scaling.z.toFixed(3));

      const pivot = this.app.service.getNodePivotPoint(node);
      this.meshParams.pivotX = parseFloat(pivot.x.toFixed(3));
      this.meshParams.pivotY = parseFloat(pivot.y.toFixed(3));
      this.meshParams.pivotZ = parseFloat(pivot.z.toFixed(3));

      if (this.meshNameInput) {
        this.meshNameInput.disabled = false;
        if (document.activeElement !== this.meshNameInput) {
          this.meshNameInput.value = node.name;
        }
      }
      this.updateVisibilityButtonUI(this.meshParams.visible, false);

      if (this.meshVectorControls) {
        this.meshVectorControls.position.setDisabled(false);
        this.meshVectorControls.rotation.setDisabled(false);
        this.meshVectorControls.scale.setDisabled(false);
        this.meshVectorControls.pivot.setDisabled(false);

        this.meshVectorControls.position.setValue({
          x: this.meshParams.posX,
          y: this.meshParams.posY,
          z: this.meshParams.posZ,
        });
        this.meshVectorControls.rotation.setValue({
          x: this.meshParams.rotX,
          y: this.meshParams.rotY,
          z: this.meshParams.rotZ,
        });
        this.meshVectorControls.scale.setValue({
          x: this.meshParams.scaleX,
          y: this.meshParams.scaleY,
          z: this.meshParams.scaleZ,
        });
        this.meshVectorControls.pivot.setValue({
          x: this.meshParams.pivotX,
          y: this.meshParams.pivotY,
          z: this.meshParams.pivotZ,
        });
      }
    } else {
      this.meshParams.name =
        this.app.service.selectedNodes.length > 0
          ? `(${this.app.service.selectedNodes.length} objects)`
          : 'No selection';
      this.meshParams.visible = true;
      this.meshParams.posX = 0;
      this.meshParams.posY = 0;
      this.meshParams.posZ = 0;
      this.meshParams.rotX = 0;
      this.meshParams.rotY = 0;
      this.meshParams.rotZ = 0;
      this.meshParams.scaleX = 1;
      this.meshParams.scaleY = 1;
      this.meshParams.scaleZ = 1;
      this.meshParams.pivotX = 0;
      this.meshParams.pivotY = 0;
      this.meshParams.pivotZ = 0;

      if (this.meshNameInput) {
        this.meshNameInput.disabled = true;
        this.meshNameInput.value = this.meshParams.name;
      }
      this.updateVisibilityButtonUI(true, true);

      if (this.meshVectorControls) {
        this.meshVectorControls.position.setValue({ x: 0, y: 0, z: 0 }, { forceActiveInput: true });
        this.meshVectorControls.rotation.setValue({ x: 0, y: 0, z: 0 }, { forceActiveInput: true });
        this.meshVectorControls.scale.setValue({ x: 1, y: 1, z: 1 }, { forceActiveInput: true });
        this.meshVectorControls.pivot.setValue({ x: 0, y: 0, z: 0 }, { forceActiveInput: true });

        this.meshVectorControls.position.setDisabled(true);
        this.meshVectorControls.rotation.setDisabled(true);
        this.meshVectorControls.scale.setDisabled(true);
        this.meshVectorControls.pivot.setDisabled(true);
      }
    }
  }

  public updateMaterialGUI(): void {
    const hasSelectedMesh = Boolean(this.app.service.selectedMesh && !this.app.service.selectedMesh.isDisposed?.());
    if (hasSelectedMesh && !this.hadSelectedMeshForMaterial) {
      this.guiMaterialBumpFolder?.open();
      this.guiMaterialUVFolder?.open();
    }
    this.hadSelectedMeshForMaterial = hasSelectedMesh;

    const mat = this.app.service.getSelectedMaterial();
    if (mat) {
      this.materialParams.materialName = mat.name;
      if (mat instanceof PBRMaterial) {
        this.materialParams.albedoColor = mat.albedoColor ? mat.albedoColor.toHexString() : '#ffffff';
        this.materialParams.roughness = mat.roughness !== undefined ? mat.roughness : 0.5;
        this.materialParams.metallic = mat.metallic !== undefined ? mat.metallic : 0.0;
        this.materialParams.alpha = mat.alpha !== undefined ? mat.alpha : 1.0;
        this.materialParams.wireframe = mat.wireframe || false;
      } else if (mat instanceof StandardMaterial) {
        this.materialParams.albedoColor = mat.diffuseColor ? mat.diffuseColor.toHexString() : '#ffffff';
        this.materialParams.alpha = mat.alpha !== undefined ? mat.alpha : 1.0;
        this.materialParams.wireframe = mat.wireframe || false;
      }

      const trans = this.app.service.getMaterialTransparencyInfo();
      this.materialParams.textureAlpha = trans.hasAlpha;
      const modeNames = ['Opaque', 'Alpha Test (Cutout)', 'Alpha Blend', 'Alpha Test & Blend'];
      this.materialParams.transparencyMode = modeNames[trans.mode] ?? 'Opaque';
      this.materialParams.twoSided = trans.twoSided;
      this.materialParams.alphaCutOff = trans.alphaCutOff;

      const bump = this.app.service.getMaterialBumpInfo();
      this.materialParams.bumpInfo = bump.hasBump ? bump.name : 'None';
      this.materialParams.bumpLevel = bump.level;
      this.materialParams.invertNormalMapX = bump.invertX;
      this.materialParams.invertNormalMapY = bump.invertY;
      this.materialParams.useParallax = bump.useParallax;
      this.materialParams.useParallaxOcclusion = bump.useParallaxOcclusion;
      this.materialParams.parallaxScaleBias = bump.parallaxScaleBias;

      const activeTexInfo = this.app.service.getActiveMaterialTexturesInfo();
      if (activeTexInfo.albedo) {
        this.materialParams.textureInfo = activeTexInfo.albedo.name;
      } else if (activeTexInfo.extra.length > 0) {
        this.materialParams.textureInfo = activeTexInfo.extra.map((t) => t.name).join(', ');
      } else {
        this.materialParams.textureInfo = 'None';
      }
    } else {
      this.materialParams.materialName = 'No material';
      this.materialParams.textureInfo = 'None';
      this.materialParams.bumpInfo = 'None';
      this.materialParams.bumpLevel = 1.0;
      this.materialParams.invertNormalMapX = false;
      this.materialParams.invertNormalMapY = false;
      this.materialParams.useParallax = false;
      this.materialParams.useParallaxOcclusion = false;
      this.materialParams.parallaxScaleBias = 0.05;
    }

    for (const key in this.materialControllers) {
      this.materialControllers[key]?.updateDisplay();
    }
    this.updateUVGUI();
    this.app.renderActiveMaterialTextures();
    this.app.renderEmbeddedTextures();
  }

  public updateUVGUI(): void {
    const tex = this.app.service.getActiveMaterialTexture();
    if (tex) {
      this.uvParams.uOffset = parseFloat((tex.uOffset || 0).toFixed(2));
      this.uvParams.vOffset = parseFloat((tex.vOffset || 0).toFixed(2));
      this.uvParams.uScale = parseFloat((tex.uScale !== undefined ? tex.uScale : 1).toFixed(2));
      this.uvParams.vScale = parseFloat((tex.vScale !== undefined ? tex.vScale : 1).toFixed(2));
      this.uvParams.rotation = Math.round(((tex.wAng || 0) * 180) / Math.PI);
      this.uvParams.wrapMode =
        tex.wrapU === Texture.CLAMP_ADDRESSMODE ? 'Clamp' : tex.wrapU === Texture.MIRROR_ADDRESSMODE ? 'Mirror' : 'Repeat';
    } else {
      this.uvParams.uOffset = 0;
      this.uvParams.vOffset = 0;
      this.uvParams.uScale = 1;
      this.uvParams.vScale = 1;
      this.uvParams.rotation = 0;
      this.uvParams.wrapMode = 'Repeat';
    }

    for (const key of Object.keys(this.uvControllers)) {
      this.uvControllers[key]?.updateDisplay();
    }
  }

  public applyLiveUVTransform(): void {
    const mat = this.app.service.getSelectedMaterial();
    const textures: Texture[] = [];
    const baseTex = this.app.service.getActiveMaterialTexture();
    if (baseTex) textures.push(baseTex);

    if (mat) {
      const candidateKeys = [
        'albedoTexture',
        'diffuseTexture',
        'bumpTexture',
        'metallicTexture',
        'ambientTexture',
        'opacityTexture',
        'emissiveTexture',
        'specularTexture',
      ];
      for (const k of candidateKeys) {
        const t = (mat as any)[k];
        if (t instanceof Texture && !textures.includes(t)) {
          textures.push(t);
        }
      }
    }
    if (textures.length === 0) return;

    const mode =
      this.uvParams.wrapMode === 'Clamp'
        ? Texture.CLAMP_ADDRESSMODE
        : this.uvParams.wrapMode === 'Mirror'
          ? Texture.MIRROR_ADDRESSMODE
          : Texture.WRAP_ADDRESSMODE;

    for (const tex of textures) {
      tex.uOffset = this.uvParams.uOffset;
      tex.vOffset = this.uvParams.vOffset;
      tex.uScale = this.uvParams.uScale;
      tex.vScale = this.uvParams.vScale;
      tex.wAng = (this.uvParams.rotation * Math.PI) / 180;
      tex.wrapU = mode;
      tex.wrapV = mode;
    }
    this.app.service.events.onSceneModified?.();
  }
}
