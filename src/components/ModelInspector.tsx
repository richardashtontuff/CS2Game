import React from 'react';
import { ModelAsset, LightingPreset } from '../types';
import { Layers, Play, Pause, Sun, Palette, Box, ShieldCheck } from 'lucide-react';

interface ModelInspectorProps {
  currentModel: ModelAsset;
  availableModels: ModelAsset[];
  onSelectModel: (model: ModelAsset) => void;
  currentAnimationIndex: number;
  onSelectAnimation: (index: number) => void;
  isPlayingAnimation: boolean;
  onToggleAnimationPlay: () => void;
  lightingPresets: LightingPreset[];
  currentLighting: LightingPreset;
  onSelectLighting: (preset: LightingPreset) => void;
  overrideMaterial: boolean;
  onToggleOverrideMaterial: () => void;
  materialColor: string;
  onChangeColor: (color: string) => void;
  roughness: number;
  onChangeRoughness: (val: number) => void;
  metalness: number;
  onChangeMetalness: (val: number) => void;
  wireframe: boolean;
  onToggleWireframe: () => void;
}

export const ModelInspector: React.FC<ModelInspectorProps> = ({
  currentModel,
  availableModels,
  onSelectModel,
  currentAnimationIndex,
  onSelectAnimation,
  isPlayingAnimation,
  onToggleAnimationPlay,
  lightingPresets,
  currentLighting,
  onSelectLighting,
  overrideMaterial,
  onToggleOverrideMaterial,
  materialColor,
  onChangeColor,
  roughness,
  onChangeRoughness,
  metalness,
  onChangeMetalness,
  wireframe,
  onToggleWireframe,
}) => {
  return (
    <aside className="w-80 bg-slate-900 border-l border-slate-800 p-5 flex flex-col gap-6 text-slate-200 overflow-y-auto max-h-[calc(100vh-73px)]">
      {/* Model Selector Section */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <label className="text-xs font-semibold text-slate-400 tracking-wide flex items-center gap-2">
            <Box className="w-4 h-4 text-indigo-400" />
            <span>3D Asset Library</span>
          </label>
          <span className="text-xs text-indigo-300 font-mono">
            {currentModel.type.toUpperCase()}
          </span>
        </div>
        <div className="space-y-2">
          {availableModels.map((m) => (
            <button
              key={m.id}
              onClick={() => onSelectModel(m)}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-medium transition-all border ${
                currentModel.id === m.id
                  ? 'bg-indigo-600/20 border-indigo-500/50 text-white shadow-md'
                  : 'bg-slate-800/60 border-slate-700/60 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold">{m.name}</span>
                <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
                  {m.polygonCount > 0 ? `${m.polygonCount.toLocaleString()} tris` : 'Custom'}
                </span>
              </div>
              {m.sourceLabel && (
                <div className="text-[11px] text-cyan-400/90 mt-0.5 truncate">
                  {m.sourceLabel}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Statistics Card */}
      <div className="bg-slate-800/50 border border-slate-700/50 rounded-2xl p-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 mb-3">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>Model Diagnostics</span>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="bg-slate-900/70 p-2.5 rounded-xl border border-slate-800">
            <div className="text-slate-400 text-[10px]">Meshes</div>
            <div className="text-white font-bold text-sm mt-0.5 font-mono tabular-nums">{currentModel.meshCount}</div>
          </div>
          <div className="bg-slate-900/70 p-2.5 rounded-xl border border-slate-800">
            <div className="text-slate-400 text-[10px]">Bones</div>
            <div className="text-white font-bold text-sm mt-0.5 font-mono tabular-nums">{currentModel.boneCount ?? 0}</div>
          </div>
          <div className="bg-slate-900/70 p-2.5 rounded-xl border border-slate-800">
            <div className="text-slate-400 text-[10px]">Polys</div>
            <div className="text-white font-bold text-sm mt-0.5 font-mono tabular-nums">
              {currentModel.polygonCount > 999
                ? `${(currentModel.polygonCount / 1000).toFixed(1)}k`
                : currentModel.polygonCount}
            </div>
          </div>
        </div>
      </div>

      {/* Animation Player Section */}
      {currentModel.animations.length > 0 && (
        <div className="border-t border-slate-800 pt-5">
          <div className="flex items-center justify-between mb-3">
            <label className="text-xs font-semibold text-slate-400 tracking-wide flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" />
              <span>Animations ({currentModel.animations.length})</span>
            </label>
            <button
              onClick={onToggleAnimationPlay}
              className={`px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                isPlayingAnimation
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              }`}
              title={isPlayingAnimation ? 'Pause' : 'Play'}
            >
              {isPlayingAnimation ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlayingAnimation ? 'Pause' : 'Play'}</span>
            </button>
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {currentModel.animations.map((clip, index) => (
              <button
                key={clip.name || index}
                onClick={() => onSelectAnimation(index)}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition-colors flex items-center justify-between ${
                  currentAnimationIndex === index
                    ? 'bg-cyan-600/20 text-cyan-200 border border-cyan-500/40'
                    : 'bg-slate-800/40 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="truncate pr-2">{clip.name || `Animation ${index + 1}`}</span>
                <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
                  {clip.duration.toFixed(2)}s
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Material Tuning */}
      <div className="border-t border-slate-800 pt-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-400 tracking-wide">
            <Palette className="w-4 h-4 text-purple-400" />
            <span>Material Appearance</span>
          </div>
          <button
            onClick={onToggleOverrideMaterial}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
              overrideMaterial
                ? 'bg-indigo-600 text-white border-indigo-500'
                : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
            }`}
          >
            {overrideMaterial ? 'Custom PBR' : 'Original'}
          </button>
        </div>

        <div className="space-y-4">
          {overrideMaterial && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-300">Base Albedo</span>
                <input
                  type="color"
                  value={materialColor}
                  onChange={(e) => onChangeColor(e.target.value)}
                  className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span>Roughness</span>
                  <span className="font-mono tabular-nums text-slate-200">{roughness.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={roughness}
                  onChange={(e) => onChangeRoughness(parseFloat(e.target.value))}
                  className="w-full accent-indigo-500 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span>Metalness</span>
                  <span className="font-mono tabular-nums text-slate-200">{metalness.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={metalness}
                  onChange={(e) => onChangeMetalness(parseFloat(e.target.value))}
                  className="w-full accent-indigo-500 cursor-pointer"
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-300">Wireframe Mode</span>
            <button
              onClick={onToggleWireframe}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                wireframe
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
              }`}
            >
              {wireframe ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </div>

      {/* Lighting Presets */}
      <div className="border-t border-slate-800 pt-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-400 tracking-wide mb-3">
          <Sun className="w-4 h-4 text-amber-400" />
          <span>Lighting Rig</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {lightingPresets.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onSelectLighting(preset)}
              className={`px-3 py-2 rounded-xl text-xs font-medium text-left border transition-all ${
                currentLighting.id === preset.id
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200 shadow-md'
                  : 'bg-slate-800/40 border-slate-700/60 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="truncate font-semibold">{preset.name}</div>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
};
