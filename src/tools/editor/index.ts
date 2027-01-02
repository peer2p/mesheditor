import { ToolInterface } from '../ToolInterface';
import { AbstractEditorTool } from './AbstractEditorTool';
import { AIAgentEditorTool } from './AIAgentEditorTool';
import { AssetPackEditorTool } from './AssetPackEditorTool';
import { ModularKitExpanderEditorTool } from './ModularKitExpanderEditorTool';
import { ParametricGeneratorEditorTool } from './ParametricGeneratorEditorTool';
import { GameReadinessEditorTool } from './GameReadinessEditorTool';
import { AnimationPlayerEditorTool } from './AnimationPlayerEditorTool';
import { KeyframeAnimatorEditorTool } from './KeyframeAnimatorEditorTool';
import { CharacterAnimationEditorTool } from './CharacterAnimationEditorTool';
import { BakingEditorTool } from './BakingEditorTool';
import { CreatePrimitiveEditorTool } from './CreatePrimitiveEditorTool';
import { CSGEditorTool } from './CSGEditorTool';
import { FacetEditorTool } from './FacetEditorTool';
import { MaterialEditorTool } from './MaterialEditorTool';
import { MeshPropertiesEditorTool } from './MeshPropertiesEditorTool';
import { OutlinerEditorTool } from './OutlinerEditorTool';
import { PathExtrusionEditorTool } from './PathExtrusionEditorTool';
import { RiggingEditorTool } from './RiggingEditorTool';
import { SceneEnvironmentEditorTool } from './SceneEnvironmentEditorTool';
import { UVUnwrapEditorTool } from './UVUnwrapEditorTool';
import { VoxelPainterEditorTool } from './VoxelPainterEditorTool';
import { SculptEditorTool } from './SculptEditorTool';
import { AITextureEditorTool } from './AITextureEditorTool';
import { TextMeshEditorTool } from './TextMeshEditorTool';
import { DecalEditorTool } from './DecalEditorTool';
import { TexturePaintEditorTool } from './TexturePaintEditorTool';
import { HeightmapEditorTool } from './HeightmapEditorTool';
import { GaussianSplatEditorTool } from './GaussianSplatEditorTool';
import { MiniCadEditorTool } from './MiniCadEditorTool';
import { NodeGraphEditorTool } from './NodeGraphEditorTool';
import { PhotogrammetryEditorTool } from './PhotogrammetryEditorTool';
import { ShaderStudioEditorTool } from './ShaderStudioEditorTool';
import { TOOL_VIEWS, getToolViewTemplate } from './toolViews';

export {
  AbstractEditorTool,
  AIAgentEditorTool,
  AssetPackEditorTool,
  ModularKitExpanderEditorTool,
  ParametricGeneratorEditorTool,
  GameReadinessEditorTool,
  AnimationPlayerEditorTool,
  KeyframeAnimatorEditorTool,
  CharacterAnimationEditorTool,
  BakingEditorTool,
  CreatePrimitiveEditorTool,
  CSGEditorTool,
  FacetEditorTool,
  MaterialEditorTool,
  MeshPropertiesEditorTool,
  OutlinerEditorTool,
  PathExtrusionEditorTool,
  RiggingEditorTool,
  SceneEnvironmentEditorTool,
  UVUnwrapEditorTool,
  VoxelPainterEditorTool,
  SculptEditorTool,
  AITextureEditorTool,
  TextMeshEditorTool,
  DecalEditorTool,
  TexturePaintEditorTool,
  HeightmapEditorTool,
  GaussianSplatEditorTool,
  MiniCadEditorTool,
  NodeGraphEditorTool,
  PhotogrammetryEditorTool,
  ShaderStudioEditorTool,
  TOOL_VIEWS,
  getToolViewTemplate,
};

/**
 * Creates instances of all decentralized built-in editor tool classes.
 */
export function createBuiltinEditorTools(): ToolInterface[] {
  return [
    new OutlinerEditorTool(),
    new CreatePrimitiveEditorTool(),
    new MiniCadEditorTool(),
    new CSGEditorTool(),
    new FacetEditorTool(),
    new SculptEditorTool(),
    new VoxelPainterEditorTool(),
    new PathExtrusionEditorTool(),
    new AIAgentEditorTool(),
    new AssetPackEditorTool(),
    new ModularKitExpanderEditorTool(),
    new ParametricGeneratorEditorTool(),
    new MeshPropertiesEditorTool(),
    new GameReadinessEditorTool(),
    new MaterialEditorTool(),
    new UVUnwrapEditorTool(),
    new BakingEditorTool(),
    new SceneEnvironmentEditorTool(),
    new AnimationPlayerEditorTool(),
    new KeyframeAnimatorEditorTool(),
    new RiggingEditorTool(),
    new CharacterAnimationEditorTool(),
    new AITextureEditorTool(),
    new TextMeshEditorTool(),
    new DecalEditorTool(),
    new TexturePaintEditorTool(),
    new HeightmapEditorTool(),
    new GaussianSplatEditorTool(),
    new NodeGraphEditorTool(),
    new PhotogrammetryEditorTool(),
    new ShaderStudioEditorTool(),
  ];
}

/**
 * Backwards compatibility alias for `createBuiltinEditorTools`.
 */
export const getBuiltinEditorTools = createBuiltinEditorTools;
