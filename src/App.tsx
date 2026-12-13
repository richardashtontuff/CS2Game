import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppMode,
  CameraPerspective,
  ModelAsset,
  LightingPreset,
  GameState,
  INITIAL_GAME_STATE,
} from './types';
import { Navbar } from './components/Navbar';
import { GuideModal } from './components/GuideModal';
import { ModelInspector } from './components/ModelInspector';
import { GameHUD } from './components/GameHUD';
import { ThreeCanvas } from './components/ThreeCanvas';
import {
  lightingPresets,
  createProceduralRobotModel,
  createSciFiFighterModel,
} from './utils/proceduralModels';
import { loadChunkedFbxFromUrls } from './utils/modelLoader';
import { resetGameState } from './game/gameStateTransitions';
import { soundManager } from './utils/audio';

/** The animation clips shipped in `public/models/animations`. */
const ANIMATION_CLIPS: ReadonlyArray<{ url: string; name: string }> = [
  { url: '/models/animations/idle.json', name: 'Idle' },
  { url: '/models/animations/rifle_idle.json', name: 'Rifle Idle' },
  { url: '/models/animations/rifle_aiming_idle.json', name: 'Rifle Aiming Idle' },
  { url: '/models/animations/idle_crouching_aiming.json', name: 'Idle Crouching Aiming' },
  { url: '/models/animations/run_forward.json', name: 'Run Forward' },
  { url: '/models/animations/run_backward.json', name: 'Run Backward' },
  { url: '/models/animations/crouched_run.json', name: 'Crouched Run' },
  { url: '/models/animations/strafe_left.json', name: 'Strafe Left' },
  { url: '/models/animations/strafe_right.json', name: 'Strafe Right' },
  { url: '/models/animations/strafe_run_left.json', name: 'Crouch Strafe Run Left' },
  { url: '/models/animations/strafe_run_right.json', name: 'Crouched Strafe Run Right' },
  { url: '/models/animations/gunplay.json', name: 'Gunplay' },
  { url: '/models/animations/reloading.json', name: 'Reloading' },
  { url: '/models/animations/reload_idle.json', name: 'Reload Idle' },
  { url: '/models/animations/jump.json', name: 'Jump' },
  { url: '/models/animations/climbing.json', name: 'Climbing' },
  { url: '/models/animations/rifle_put_away.json', name: 'Rifle Put Away' },
  { url: '/models/animations/rifle_pull_out.json', name: 'Rifle Pull Out' },
];

export default function App() {
  const [mode, setMode] = useState<AppMode>('game');
  const [cameraPerspective, setCameraPerspective] = useState<CameraPerspective>('fps');
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [availableModels, setAvailableModels] = useState<ModelAsset[]>(() => [
    createProceduralRobotModel(),
    createSciFiFighterModel(),
  ]);
  const [currentModel, setCurrentModel] = useState<ModelAsset>(() => availableModels[0]);
  const [initialLoadingProgress, setInitialLoadingProgress] = useState<number | null>(0);

  const [currentAnimationIndex, setCurrentAnimationIndex] = useState(0);
  const [isPlayingAnimation, setIsPlayingAnimation] = useState(true);

  const [overrideMaterial, setOverrideMaterial] = useState(false);
  const [materialColor, setMaterialColor] = useState('#4f46e5');
  const [roughness, setRoughness] = useState(0.25);
  const [metalness, setMetalness] = useState(0.75);
  const [wireframe, setWireframe] = useState(false);

  const [currentLighting, setCurrentLighting] = useState<LightingPreset>(lightingPresets[0]);

  const [gameResetNonce, setGameResetNonce] = useState(0);
  const [gameState, setGameState] = useState<GameState>(INITIAL_GAME_STATE);

  // The ThreeCanvas owns the real file input; the navbar button clicks it through this ref.
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load the rigged character and its clips once.
  useEffect(() => {
    let cancelled = false;
    loadChunkedFbxFromUrls(
      ['/models/Running_part0.bin', '/models/Running_part1.bin', '/models/Running_part2.bin'],
      'Running.fbx',
      {
        id: 'cs2game_running_fbx',
        sourceLabel: 'github.com/richardashtontuff/CS2Game',
        fileSize: '39.0 MB',
        baseClipName: 'Running',
        extraClips: ANIMATION_CLIPS,
        onProgress: (pct) => {
          if (!cancelled) setInitialLoadingProgress(pct);
        },
        onClipFailures: (failures) => {
          // A missing clip silently removes a locomotion state; name them in the console.
          const names = failures.map((f) => f.name).join(', ');
          console.error(`Failed to load ${failures.length} animation clip(s): ${names}`);
        },
      }
    )
      .then((asset) => {
        if (cancelled) return;
        setAvailableModels((prev) => [asset, ...prev.filter((m) => m.id !== asset.id)]);
        setCurrentModel(asset);
        setCurrentAnimationIndex(0);
        setIsPlayingAnimation(true);
        setInitialLoadingProgress(null);
      })
      .catch((err) => {
        console.error('Failed to load repo FBX:', err);
        if (!cancelled) setInitialLoadingProgress(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled(soundManager.toggleSound());
  }, []);

  const handleTogglePerspective = useCallback(() => {
    setCameraPerspective((prev) => (prev === 'fps' ? 'tps' : 'fps'));
  }, []);

  /**
   * Opens the file picker from any mode.
   *
   * `fileInputRef` is owned here and handed to `ThreeCanvas`, so the input survives a
   * mode switch; clicking on the next frame lets React mount it first when leaving the
   * guide page.
   */
  const handleTriggerUpload = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleModelLoaded = useCallback((newModel: ModelAsset) => {
    setAvailableModels((prev) => [newModel, ...prev]);
    setCurrentModel(newModel);
    setCurrentAnimationIndex(0);
    setIsPlayingAnimation(true);
    setOverrideMaterial(false);
  }, []);

  const handleRestartGame = useCallback(() => {
    setGameState(resetGameState());
    setGameResetNonce((n) => n + 1);
  }, []);

  /** Stable updater so ThreeCanvas never needs to resubscribe. */
  const handleUpdateGameState = useCallback((updater: (prev: GameState) => GameState) => {
    setGameState((prev) => {
      const next = updater(prev);
      return next === prev ? prev : next;
    });
  }, []);

  const handleSelectModel = useCallback((m: ModelAsset) => {
    setCurrentModel(m);
    setCurrentAnimationIndex(0);
    setOverrideMaterial(false);
  }, []);

  const handleSelectAnimation = useCallback((index: number) => {
    setCurrentAnimationIndex(index);
  }, []);

  const handleJumpToStudioUpload = useCallback(() => {
    setMode('studio');
    handleTriggerUpload();
  }, [handleTriggerUpload]);

  const handleCloseGuide = useCallback(() => setMode('game'), []);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-950 font-sans select-none">
      <Navbar
        currentMode={mode}
        setMode={setMode}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onTriggerUpload={handleTriggerUpload}
      />

      <div className="flex-1 relative flex overflow-hidden">
        {mode === 'guide' ? (
          <div className="flex-1 overflow-y-auto bg-slate-950 p-6">
            <GuideModal onClose={handleCloseGuide} onJumpToStudio={handleJumpToStudioUpload} />
          </div>
        ) : (
          <>
            <ThreeCanvas
              mode={mode}
              cameraPerspective={cameraPerspective}
              onTogglePerspective={handleTogglePerspective}
              currentModel={currentModel}
              onModelLoaded={handleModelLoaded}
              currentAnimationIndex={currentAnimationIndex}
              isPlayingAnimation={isPlayingAnimation}
              currentLighting={currentLighting}
              overrideMaterial={overrideMaterial}
              materialColor={materialColor}
              roughness={roughness}
              metalness={metalness}
              wireframe={wireframe}
              onUpdateGameState={handleUpdateGameState}
              gameState={gameState}
              gameResetNonce={gameResetNonce}
              initialLoadingProgress={initialLoadingProgress}
              fileInputRef={fileInputRef}
            />

            {mode === 'studio' && (
              <ModelInspector
                currentModel={currentModel}
                availableModels={availableModels}
                onSelectModel={handleSelectModel}
                currentAnimationIndex={currentAnimationIndex}
                onSelectAnimation={handleSelectAnimation}
                isPlayingAnimation={isPlayingAnimation}
                onToggleAnimationPlay={() => setIsPlayingAnimation((p) => !p)}
                lightingPresets={lightingPresets}
                currentLighting={currentLighting}
                onSelectLighting={setCurrentLighting}
                overrideMaterial={overrideMaterial}
                onToggleOverrideMaterial={() => setOverrideMaterial((p) => !p)}
                materialColor={materialColor}
                onChangeColor={setMaterialColor}
                roughness={roughness}
                onChangeRoughness={setRoughness}
                metalness={metalness}
                onChangeMetalness={setMetalness}
                wireframe={wireframe}
                onToggleWireframe={() => setWireframe((p) => !p)}
              />
            )}

            {mode === 'game' && (
              <GameHUD
                gameState={gameState}
                cameraPerspective={cameraPerspective}
                onTogglePerspective={handleTogglePerspective}
                onRestartGame={handleRestartGame}
                characterName={currentModel.name}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
